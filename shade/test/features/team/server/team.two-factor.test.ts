import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing'
import { noopHooks } from '../../../../kernel/hooks'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit'
import type { TeamMember } from '../../../../features/team/shared/auth'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader'
import { confirmTwoFactor, createTeamMember, disableTwoFactor, resetTwoFactor, resolveSession, signIn, startTwoFactor, verifyTwoFactor } from '../../../../features/team/server/team'

const PASSWORD = 'a long enough password'

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for the base32 secret of an `otpauth://` link, like an authenticator app. */
function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret')!.replace(/=+$/, '').toUpperCase()
  let bits = ''
  for (const char of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(byte => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0xf
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

const cookiesOf = (response: Headers) => new Headers({ cookie: response.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') })

describe.skipIf(!TEST_DATABASE_URL)('two-factor', () => {
  let test: TestDatabase
  let auth: TeamAuth

  beforeEach(async () => {
    test = await createTestDatabase()
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    get rebuild(): never {
      throw new Error('unused')
    },
    hooks: noopHooks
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
