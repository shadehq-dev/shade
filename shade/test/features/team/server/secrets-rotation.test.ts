import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { createTeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { secretConfig } from '../../../../features/team/server/auth.ts'
import { countOldTwoFactorSecrets, resealTwoFactorSecrets } from '../../../../features/team/server/secrets-rotation.ts'
import { authTwoFactors } from '../../../../features/team/server/team.sql.ts'
import { confirmTwoFactor, createTeamMember, signIn, startTwoFactor, verifyTwoFactor } from '../../../../features/team/server/team.ts'
import { cookiesOf, totp } from '../../../testing/team-auth.ts'

const PASSWORD = 'a long enough password'
const OLD = 'the-secret-before-'.repeat(3)
const NEW = 'the-secret-after-'.repeat(3)

// Rotating APP_SECRET (decision 0003 point 12): two-factor secrets are Better Auth's, encrypted with APP_SECRET.
describe.skipIf(!TEST_DATABASE_URL)('two-factor secrets while APP_SECRET is rotated', () => {
  let test: TestDatabase
  let ports: ReturnType<typeof memoryCoordination>

  beforeEach(async () => {
    test = await createTestDatabase()
    ports = memoryCoordination()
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

  /** Ann with two-factor set up under `secret`: her authenticator link. */
  async function withTwoFactor(secret: string): Promise<{ ann: TeamMember, uri: string }> {
    const auth = await createTeamAuth({ db: test.db, secret, baseURL: 'http://localhost:3000' })
    const ann = await createTeamMember(system(), { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PASSWORD })
    const cookie = cookiesOf((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).headers)
    const setup = await startTwoFactor(as(ann), auth, { password: PASSWORD }, cookie)
    await confirmTwoFactor(as(ann), auth, { code: totp(setup.totpURI) }, cookie)
    return { ann, uri: setup.totpURI }
  }

  /** Signs Ann in with her password and a code, through a team auth with these secrets. */
  async function signsIn(secret: string, previousSecrets: string[], uri: string, at: number): Promise<string> {
    const auth = await createTeamAuth({ db: test.db, secret, previousSecrets, baseURL: 'http://localhost:3000' })
    const pending = cookiesOf((await signIn(context(null), auth, { email: 'ann@example.com', password: PASSWORD }, new Headers())).headers)
    return (await verifyTwoFactor(context(null), auth, { code: totp(uri, at) }, pending)).value.id
  }

  it('keeps asking for and accepting the code with the old secret in APP_SECRET_PREVIOUS, until it is sealed again', async () => {
    const { ann, uri } = await withTwoFactor(OLD)
    expect(await signsIn(NEW, [OLD], uri, Date.now() + 30_000)).toBe(ann.id)
    // Without the old secret, the code can't be checked.
    await expect(signsIn(NEW, [], uri, Date.now())).rejects.toThrow('not found in keys')

    const keys = { current: NEW, previous: [OLD] }
    expect(await countOldTwoFactorSecrets(test.db, keys)).toBe(1)
    expect(await resealTwoFactorSecrets(test.db, keys, 10)).toEqual({ resealed: 1, unreadable: 0, skipped: 0 })
    expect(await countOldTwoFactorSecrets(test.db, keys)).toBe(0)
    // Idempotent: nothing left to seal.
    expect(await resealTwoFactorSecrets(test.db, keys, 10)).toEqual({ resealed: 0, unreadable: 0, skipped: 0 })
    // Now the new secret alone is enough.
    expect(await signsIn(NEW, [], uri, Date.now() - 30_000)).toBe(ann.id)
  })

  it('seals again, in batches, secrets stored before versions (bare) with any key, and leaves what no key opens', async () => {
    const members = await Promise.all(['bob', 'cas', 'dee'].map(name =>
      createTeamMember(system(), { email: `${name}@example.com`, name, role: 'editor', password: PASSWORD })))
    const [bob, cas, dee] = members as [TeamMember, TeamMember, TeamMember]
    await test.db.insert(authTwoFactors).values([
      { userId: bob.id, secret: await symmetricEncrypt({ key: OLD, data: 'bob-totp' }), backupCodes: await symmetricEncrypt({ key: OLD, data: '["a"]' }) },
      { userId: cas.id, secret: await symmetricEncrypt({ key: NEW, data: 'cas-totp' }), backupCodes: await symmetricEncrypt({ key: NEW, data: '["b"]' }) },
      { userId: dee.id, secret: await symmetricEncrypt({ key: 'a-secret-nobody-has-any-more-'.repeat(2), data: 'dee-totp' }), backupCodes: 'x' }
    ])
    const keys = { current: NEW, previous: [OLD] }
    expect(await countOldTwoFactorSecrets(test.db, keys)).toBe(3)
    expect(await resealTwoFactorSecrets(test.db, keys, 1)).toEqual({ resealed: 2, unreadable: 1, skipped: 0 })
    const config = secretConfig({ current: NEW, previous: [] })
    const read = async (id: string) => {
      const [row] = await test.db.select().from(authTwoFactors).where(eq(authTwoFactors.userId, id))
      return { secret: await symmetricDecrypt({ key: config, data: row!.secret }), codes: await symmetricDecrypt({ key: config, data: row!.backupCodes }) }
    }
    expect(await read(bob.id)).toEqual({ secret: 'bob-totp', codes: '["a"]' })
    expect(await read(cas.id)).toEqual({ secret: 'cas-totp', codes: '["b"]' })
    expect(await countOldTwoFactorSecrets(test.db, keys)).toBe(1)
  })
})
