import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import * as tables from '../../../../exports/tables.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { allowPasskeyAddition, assertPasskeyAdditionAllowed, createTeamMember, signIn } from '../../../../features/team/server/team.ts'
import { cookiesOf } from '../../../testing/team-auth.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const PASSWORD = 'a long enough password'

/*
 * Adding a passkey (review F2): a passkey signs in without the password or a code, so a session alone, a stolen cookie,
 * must not be enough to add one. The password first, as for turning two-factor on, gives this session five minutes.
 */
describe.skipIf(!TEST_DATABASE_URL)('adding a passkey', () => {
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
  const signInAs = async (email: string) => cookiesOf((await signIn(context(null), auth, { email, password: PASSWORD }, new Headers())).headers)

  it('needs the password first, for this session only and for five minutes', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const cookie = await signInAs('ann@example.com')
    // A session alone: refused.
    await expect(assertPasskeyAdditionAllowed(test.db, auth, cookie)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(allowPasskeyAddition(as(ann), auth, { password: 'wrong password' }, cookie)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(assertPasskeyAdditionAllowed(test.db, auth, cookie)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    expect(await allowPasskeyAddition(as(ann), auth, { password: PASSWORD }, cookie)).toEqual({ ok: true })
    await expect(assertPasskeyAdditionAllowed(test.db, auth, cookie)).resolves.toBeUndefined()
    // Another session of the same member (another browser, or a stolen cookie) is not let in by it.
    const other = await signInAs('ann@example.com')
    await expect(assertPasskeyAdditionAllowed(test.db, auth, other)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Five minutes later it is gone.
    await test.db.update(tables.authVerifications).set({ expiresAt: new Date(Date.now() - 1000) })
    await expect(assertPasskeyAdditionAllowed(test.db, auth, cookie)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('is for a person who is signed in, never without a session', async () => {
    const ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    await expect(allowPasskeyAddition(as(ann), auth, { password: PASSWORD }, new Headers())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(allowPasskeyAddition(context(null), auth, { password: PASSWORD }, new Headers())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
