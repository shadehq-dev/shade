import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runningRoleProblems } from '@shadestack/core/db'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { databaseRoleCheck, readDatabaseState, rowSecurityCheck } from '../../src/console/doctor.ts'

/* The doctor's migrations and last-upgrade checks on a real database: core's pending migrations and the newest upgrade row, read only. */
describe('the doctor\'s database state, on the database', () => {
  const CORE_MIGRATIONS = fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url))
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(() => test.drop())

  it('finds nothing pending on a migrated database, and the newest upgrade row', async () => {
    expect(await readDatabaseState(test.db, CORE_MIGRATIONS)).toEqual({ roleProblems: [], noRowSecurity: [], narrowViews: [], pendingCore: [], lastUpgrade: null, keptCopy: { known: false, confirmed: false, confirmedAt: null } })
    await test.owner.execute(sql`insert into upgrade_history (shade_from, shade_to, ran_by, ran_at) values
      (null, '0.0.9', 'admin@web-1', '2026-11-01T08:00:00Z'), ('0.0.9', '0.1.0', 'admin@web-2', '2026-11-20T09:30:00Z')`)
    expect(await readDatabaseState(test.db, CORE_MIGRATIONS)).toEqual({
      roleProblems: [],
      noRowSecurity: [],
      narrowViews: [],
      pendingCore: [],
      lastUpgrade: { shadeTo: '0.1.0', ranAt: new Date('2026-11-20T09:30:00Z'), ranBy: 'admin@web-2' },
      keptCopy: { known: false, confirmed: false, confirmedAt: null }
    })
  })

  it('names core\'s migrations the database has not applied', async () => {
    const [newest] = await test.db.execute<{ created_at: string }>(sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`)
    await test.owner.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${newest!.created_at}`)
    const { pendingCore } = await readDatabaseState(test.db, CORE_MIGRATIONS)
    expect(pendingCore).toHaveLength(1)
  })

  it('fails the database-role check for a role that may act as a table\'s owner, as the start refuses it (decision 0007 point 9)', async () => {
    const owning = `shade_test_role_${randomBytes(4).toString('hex')}`
    const member = `shade_test_role_${randomBytes(4).toString('hex')}`
    await test.owner.execute(sql.raw(`create role ${owning} nologin; create role ${member} nologin; create table owned_here (id int); alter table owned_here owner to ${owning}; grant ${owning} to ${member}`))
    try {
      // The state readDatabaseState reads, as the member (its own pool cannot switch roles).
      const roleProblems = await test.owner.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${member}`))
        return runningRoleProblems(tx)
      })
      const state = { ...await readDatabaseState(test.db, CORE_MIGRATIONS), roleProblems }
      expect(databaseRoleCheck(state)).toMatchObject({ name: 'database-role', status: 'failed', message: expect.stringContaining(`"${member}" owns a table, or is a member of their owner (public.owned_here)`) })
    } finally {
      await test.owner.execute(sql.raw(`drop table owned_here; drop role ${member}; drop role ${owning}`))
    }
  })

  it('fails the row-security check for a table with row-level security off, as the start refuses it (decision 0019 point 8.2)', async () => {
    expect(rowSecurityCheck(await readDatabaseState(test.db, CORE_MIGRATIONS))).toMatchObject({ name: 'row-security', status: 'ok' })
    await test.owner.execute(sql`alter table module_switches disable row level security`)
    const state = await readDatabaseState(test.db, CORE_MIGRATIONS)
    expect(state.noRowSecurity).toEqual(['module_switches'])
    expect(rowSecurityCheck(state)).toMatchObject({ name: 'row-security', status: 'failed', message: expect.stringContaining('Row-level security is off on a table (module_switches)') })
  })

  it('fails the row-security check for a narrow view of accounts that shows more, lost its barrier or can be written', async () => {
    expect((await readDatabaseState(test.db, CORE_MIGRATIONS)).narrowViews).toEqual([])
    await test.owner.execute(sql.raw(`drop view accounts_for_packages; create view accounts_for_packages as select id, email, name from accounts; grant update on accounts_for_packages to shade_app`))
    const state = await readDatabaseState(test.db, CORE_MIGRATIONS)
    expect(state.narrowViews).toEqual([
      'accounts_for_packages has no security_barrier',
      'accounts_for_packages shows id, email, name instead of id, email',
      'accounts_for_packages can be written by shade_app'
    ])
    expect(rowSecurityCheck(state)).toMatchObject({ name: 'row-security', status: 'failed', message: expect.stringContaining('accounts_for_packages has no security_barrier') })
    await test.owner.execute(sql`drop view organisation_members_for_packages`)
    expect((await readDatabaseState(test.db, CORE_MIGRATIONS)).narrowViews).toContain('organisation_members_for_packages is missing')
  })

  it('says why when the upgrade history cannot be read, without the query drizzle sent', async () => {
    await test.owner.execute(sql`alter table upgrade_history rename to upgrade_history_elsewhere`)
    await expect(readDatabaseState(test.db, CORE_MIGRATIONS)).rejects.toThrow('Cannot read the migrations or the upgrade history: relation "upgrade_history" does not exist')
  })
})
