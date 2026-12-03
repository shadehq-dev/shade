import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { readDatabaseState } from '../../src/console/doctor.ts'

/* The doctor's migrations and last-upgrade checks on a real database: core's pending migrations and the newest upgrade row, read only. */
describe('the doctor\'s database state, on the database', () => {
  const CORE_MIGRATIONS = fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url))
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(() => test.drop())

  it('finds nothing pending on a migrated database, and the newest upgrade row', async () => {
    expect(await readDatabaseState(test.db, CORE_MIGRATIONS)).toEqual({ roleProblems: [], pendingCore: [], lastUpgrade: null, keptCopy: { known: false, confirmed: false, confirmedAt: null } })
    await test.db.execute(sql`insert into upgrade_history (shade_from, shade_to, ran_by, ran_at) values
      (null, '0.0.9', 'admin@web-1', '2026-11-01T08:00:00Z'), ('0.0.9', '0.1.0', 'admin@web-2', '2026-11-20T09:30:00Z')`)
    expect(await readDatabaseState(test.db, CORE_MIGRATIONS)).toEqual({
      roleProblems: [],
      pendingCore: [],
      lastUpgrade: { shadeTo: '0.1.0', ranAt: new Date('2026-11-20T09:30:00Z'), ranBy: 'admin@web-2' },
      keptCopy: { known: false, confirmed: false, confirmedAt: null }
    })
  })

  it('names core\'s migrations the database has not applied', async () => {
    const [newest] = await test.db.execute<{ created_at: string }>(sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`)
    await test.db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${newest!.created_at}`)
    const { pendingCore } = await readDatabaseState(test.db, CORE_MIGRATIONS)
    expect(pendingCore).toHaveLength(1)
  })

  it('says why when the upgrade history cannot be read, without the query drizzle sent', async () => {
    await test.owner.execute(sql`alter table upgrade_history rename to upgrade_history_elsewhere`)
    await expect(readDatabaseState(test.db, CORE_MIGRATIONS)).rejects.toThrow('Cannot read the migrations or the upgrade history: relation "upgrade_history" does not exist')
  })
})
