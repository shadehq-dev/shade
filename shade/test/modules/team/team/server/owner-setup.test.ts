import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { advisoryLock } from '../../../../../kernel/db/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { teamMembers } from '../../../../../modules/team/team/server/identity.sql.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { auditLog } from '../../../../../modules/audit/audit/server/audit.sql.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { createTeamAuth, type TeamAuth } from '../../../../../modules/team/team/server/auth-loader.ts'
import { createOwner, issueOwnerSetupCode, OWNER_CODE_MS, ownerSetupOpen, TEAM_CREATION_LOCK } from '../../../../../modules/team/team/server/owner-setup.ts'
import { createTeamMember, signIn } from '../../../../../modules/team/team/server/team.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * The owner's account on a fresh instance's first visit (decision 0009 point 2): a one-time code from the startup log,
 * kept only as a hash for an hour; the owner made under a lock, once; afterwards the step is gone.
 */

const PASSWORD = 'a long enough password'
const owner = (code: string, email = 'owner@example.org') => ({ code, email, name: 'Olga', password: PASSWORD })

describe('the owner\'s account on the first visit', () => {
  let test: TestDatabase
  let ports: ReturnType<typeof memoryCoordination>
  let clock: ReturnType<typeof manualClock>
  let auth: TeamAuth
  const vault = createVault('v'.repeat(32))

  const context = (): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: null,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://dash.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    cache: ports.cache,
    counters: ports.counters,
    vault
  })
  const issue = async () => (await issueOwnerSetupCode({ db: test.db, cache: ports.cache }))!
  const admins = async () => (await test.owner.select({ id: teamMembers.id }).from(teamMembers)).length

  beforeEach(async () => {
    test = await createTestDatabase()
    clock = manualClock(Date.now())
    ports = memoryCoordination(clock)
    auth = await createTeamAuth({ db: test.db, secret: 'test-secret-'.repeat(4), baseURL: 'http://localhost:3000' })
  })
  afterEach(async () => {
    await test.drop()
  })

  it('makes the owner an admin with the password, who then signs in, and audits it without the code', async () => {
    const code = await issue()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/)
    // Typed in small letters, without the dashes: still the code.
    const made = await createOwner(context(), owner(code.replaceAll('-', '').toLowerCase()), { ip: '203.0.113.7' })
    const [row] = await test.owner.select().from(teamMembers)
    expect(row).toMatchObject({ id: made.id, email: 'owner@example.org', role: 'admin', active: true })
    const signedIn = await signIn(context(), auth, { email: 'owner@example.org', password: PASSWORD }, new Headers())
    expect(signedIn.value).toMatchObject({ twoFactorRequired: false, teamMember: { id: made.id, role: 'admin' } })
    const entries = await test.owner.select().from(auditLog)
    expect(entries).toContainEqual(expect.objectContaining({ action: 'team.manage', targetId: made.id, meta: expect.objectContaining({ ownerSetup: true }) }))
    expect(await ownerSetupOpen(test)).toBe(false)
  })

  it('is refused once a team member exists, with a code that is still good, and prints no code then', async () => {
    const code = await issue()
    await createTeamMember({ ...context(), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' } }, { email: 'ann@example.org', name: 'Ann', role: 'admin', password: PASSWORD })
    await expect(createOwner(context(), owner(code))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await issueOwnerSetupCode({ db: test.db, cache: ports.cache })).toBeNull()
    expect(await admins()).toBe(1)
  })

  it('refuses a wrong code and an expired one, each audited as a failed sign-in without the code', async () => {
    const code = await issue()
    await expect(createOwner(context(), owner('AAAA-BBBB-CCCC'), { ip: '203.0.113.7' })).rejects.toMatchObject({ code: 'UNAUTHORIZED', key: 'team.errors.ownerCodeWrong' })
    await clock.advance(OWNER_CODE_MS + 1)
    await expect(createOwner(context(), owner(code))).rejects.toMatchObject({ code: 'UNAUTHORIZED', key: 'team.errors.ownerCodeWrong' })
    expect(await admins()).toBe(0)
    const failed = (await test.owner.select().from(auditLog)).filter(entry => entry.action === 'team.login-failed')
    expect(failed).toHaveLength(2)
    expect(failed[0]!.meta).toMatchObject({ method: 'owner-code', ipHash: vault.hash('203.0.113.7') })
    expect(JSON.stringify(failed)).not.toContain(code.replaceAll('-', ''))
  })

  it('makes one owner when two submit at once, each with a good code', async () => {
    const [first, second] = [await issue(), await issue()]
    const results = await Promise.allSettled([
      createOwner(context(), owner(first, 'olga@example.org')),
      createOwner(context(), owner(second, 'piet@example.org'))
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({ code: 'NOT_FOUND' }) })
    expect(await admins()).toBe(1)
  })

  it('makes create-admin wait while the owner is being made, so it never adds a second first admin unseen', async () => {
    const system = { ...context(), actor: { id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'CLI' } }
    let settled = false
    let creating: Promise<unknown> = Promise.resolve()
    // Holding the lock as the owner's transaction does: the console's team member waits for it.
    await test.db.transaction(async (tx) => {
      await advisoryLock(tx, TEAM_CREATION_LOCK)
      creating = createTeamMember(system, { email: 'ann@example.org', name: 'Ann', role: 'admin', password: PASSWORD }).finally(() => {
        settled = true
      })
      await new Promise(resolve => setTimeout(resolve, 300))
      expect(settled).toBe(false)
    })
    await creating
    // Made after the lock was let go, so the owner's step sees it and is gone.
    await expect(createOwner(context(), owner(await issue().then(code => code ?? 'AAAA-BBBB-CCCC')))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await admins()).toBe(1)
  })

  it('leaves an earlier code to its hour when a restart prints a new one: each admin container prints its own', async () => {
    const earlier = await issue()
    await issue()
    await clock.advance(OWNER_CODE_MS / 2)
    await expect(createOwner(context(), owner(earlier))).resolves.toMatchObject({ email: 'owner@example.org' })
  })

  it('refuses with UNAVAILABLE, not a crash, when the cache is not there', async () => {
    const code = await issue()
    await expect(createOwner({ ...context(), cache: undefined }, owner(code))).rejects.toMatchObject({ code: 'UNAVAILABLE', key: 'team.errors.ownerNeedsCache' })
    expect(await admins()).toBe(0)
  })

  it('keeps the code nowhere but its hash in the cache: not in any table, not as a cache key', async () => {
    const code = await issue()
    await expect(createOwner(context(), owner('AAAA-BBBB-CCCC'))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await createOwner(context(), owner(code))
    const plain = code.replaceAll('-', '')
    const tables = await test.owner.execute<{ name: string }>(sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)
    for (const { name } of tables) {
      const rows = await test.owner.execute<{ row: string }>(sql`select t::text as row from ${sql.identifier(name)} t`)
      for (const { row } of rows) {
        expect(row, name).not.toContain(plain)
        expect(row, name).not.toContain(code)
      }
    }
    // Used: its hash is taken from the cache, so the same code cannot be used again.
    expect(await ports.cache.get(`owner-setup:${createHash('sha256').update(plain).digest('hex')}`)).toBeNull()
  })
})
