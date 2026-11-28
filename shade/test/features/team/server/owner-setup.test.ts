import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { teamMembers } from '../../../../kernel/identity/identity.sql.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { auditLog } from '../../../../features/audit/server/audit.sql.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { createTeamAuth, type TeamAuth } from '../../../../features/team/server/auth-loader.ts'
import { createOwner, issueOwnerSetupCode, OWNER_CODE_MS, ownerSetupOpen } from '../../../../features/team/server/owner-setup.ts'
import { createTeamMember, signIn } from '../../../../features/team/server/team.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'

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

  const context = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: null,
    via: 'admin',
    files: createLocalFiles({ root: tmpdir(), publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    cache: ports.cache,
    counters: ports.counters,
    vault
  })
  const issue = async () => (await issueOwnerSetupCode({ db: test.db, cache: ports.cache }))!
  const admins = async () => (await test.db.select({ id: teamMembers.id }).from(teamMembers)).length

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
    const [row] = await test.db.select().from(teamMembers)
    expect(row).toMatchObject({ id: made.id, email: 'owner@example.org', role: 'admin', active: true })
    const signedIn = await signIn(context(), auth, { email: 'owner@example.org', password: PASSWORD }, new Headers())
    expect(signedIn.value).toMatchObject({ twoFactorRequired: false, teamMember: { id: made.id, role: 'admin' } })
    const entries = await test.db.select().from(auditLog)
    expect(entries).toContainEqual(expect.objectContaining({ action: 'team.manage', targetId: made.id, meta: expect.objectContaining({ ownerSetup: true }) }))
    expect(await ownerSetupOpen(test.db)).toBe(false)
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
    const failed = (await test.db.select().from(auditLog)).filter(entry => entry.action === 'team.login-failed')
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

  it('keeps the code nowhere but its hash in the cache: not in any table, not as a cache key', async () => {
    const code = await issue()
    await createOwner(context(), owner('AAAA-BBBB-CCCC')).catch(() => null)
    await createOwner(context(), owner(code))
    const plain = code.replaceAll('-', '')
    const tables = await test.db.execute<{ name: string }>(sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)
    for (const { name } of tables) {
      const rows = await test.db.execute<{ row: string }>(sql`select t::text as row from ${sql.identifier(name)} t`)
      for (const { row } of rows) {
        expect(row, name).not.toContain(plain)
        expect(row, name).not.toContain(code)
      }
    }
    // Used: its hash is taken from the cache, so the same code cannot be used again.
    expect(await ports.cache.get(`owner-setup:${createHash('sha256').update(plain).digest('hex')}`)).toBeNull()
  })
})
