import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { confirmTwoFactor, createTeamMember, disableTwoFactor, resetTwoFactor, resolveSession, signIn, startTwoFactor, verifyTwoFactor } from '../../../../features/team/server/team.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const PASSWORD = 'a long enough password'

describe.skipIf(!TEST_DATABASE_URL)('two-factor', () => {
  let test: TestDatabase
  let auth: TeamAuth
  /** The rate limits' counters (the password checks on the account steps count on them). */
  let ports: ReturnType<typeof memoryCoordination>

  beforeEach(async () => {
    test = await createTestDatabase()
    ports = memoryCoordination()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    get rebuild(): never {
      throw new Error('unused')
    },
    hooks: noopHooks,
    counters: ports.counters
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (user: TeamMember) => context({ id: user.id, role: user.role, name: user.name })

  it('is set up with the password and a first code, then asked for at every sign-in', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const first = await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())
    const cookie = cookiesOf(first.headers)

    await expect(startTwoFactor(as(ann), auth, { password: 'wrong password' }, cookie)).rejects.toMatchObject({ code: 'VALIDATION' })
    const setup = await startTwoFactor(as(ann), auth, { password: PASSWORD }, cookie)
    expect(setup.totpURI).toMatch(/^otpauth:\/\/totp\/SHADE/)
    expect(setup.backupCodes.length).toBeGreaterThanOrEqual(8)

    await expect(confirmTwoFactor(as(ann), auth, { code: '000000' }, cookie)).rejects.toMatchObject({ code: 'VALIDATION' })
    const confirmed = await confirmTwoFactor(as(ann), auth, { code: totp(setup.totpURI) }, cookie)
    expect(confirmed.value.twoFactorEnabled).toBe(true)
    // Confirming re-issues the session, but that is not a sign-in: still one `team.login`.
    expect((await listAudit(as(ann), { action: 'team.login' })).items).toHaveLength(1)

    // Signing in now stops after the password, with no session yet.
    const step = await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())
    expect(step.value).toEqual({ twoFactorRequired: true })
    const pending = cookiesOf(step.headers)
    expect((await resolveSession(context(null), auth, pending)).value).toBeNull()

    await expect(verifyTwoFactor(context(null), auth, { code: '123456' }, pending)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const done = await verifyTwoFactor(context(null), auth, { code: totp(setup.totpURI, Date.now() + 30_000) }, pending)
    expect(done.value.id).toBe(ann.id)
    expect((await resolveSession(context(null), auth, cookiesOf(done.headers))).value).toMatchObject({ id: ann.id })
    // Signing in with the code is a sign-in.
    expect((await listAudit(as(ann), { action: 'team.login' })).items[0]).toMatchObject({ meta: { method: 'two-factor' } })
    expect((await listAudit(as(ann), { action: 'team.login' })).items).toHaveLength(2)

    // A backup code works once.
    const again = cookiesOf((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).headers)
    await verifyTwoFactor(context(null), auth, { code: setup.backupCodes[0]!, backup: true }, again)
    const thrice = cookiesOf((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).headers)
    await expect(verifyTwoFactor(context(null), auth, { code: setup.backupCodes[0]!, backup: true }, thrice)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    const audit = await listAudit(as(ann), { action: 'team.security' })
    expect(audit.items.map(item => item.summary)).toContain('Turned on two-factor')
  })

  it('can be turned off with the password, or reset by an admin', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const ed = await createTeamMember(system(), { email: 'ed@example.com', name: 'Ed', role: 'editor', password: PASSWORD })
    const enable = async (email: string, user: TeamMember) => {
      const cookie = cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)
      const setup = await startTwoFactor(as(user), auth, { password: PASSWORD }, cookie)
      // Confirming starts a fresh session; keep using its cookie, like the browser does.
      const confirmed = await confirmTwoFactor(as(user), auth, { code: totp(setup.totpURI) }, cookie)
      return confirmed.headers.getSetCookie().length ? cookiesOf(confirmed.headers) : cookie
    }

    const annCookie = await enable('ann@example.com', ann)
    await expect(disableTwoFactor(as(ann), auth, { password: 'wrong password' }, annCookie)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await disableTwoFactor(as(ann), auth, { password: PASSWORD }, annCookie)).twoFactorEnabled).toBe(false)
    expect((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).value.twoFactorRequired).toBe(false)

    await enable('ed@example.com', ed)
    await expect(resetTwoFactor(as(ed), ann.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await resetTwoFactor(as(ann), ed.id)).twoFactorEnabled).toBe(false)
    expect((await signIn(context(null), auth, { email: 'ed@example.com', password: PASSWORD }, new Headers())).value.twoFactorRequired).toBe(false)
  })
})
