import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { dataMigrationsTable } from '@shadestack/core/tables'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unmetContracts } from '../../src/bootstrap/plugin-loading.ts'

describe.skipIf(!TEST_DATABASE_URL)('the plugins left out at start for a data migration not done (decision 0049 point 9.2)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const ledger = { name: 'ledger', version: '2.0.0', contractAfter: { prices: 2 } }
  const migrated = async (plugin: string) => {
    await test.db.execute(sql.raw(`create table drizzle.__drizzle_migrations_${plugin} (id serial primary key, hash text not null, created_at bigint)`))
    await test.db.execute(sql.raw(`insert into drizzle.__drizzle_migrations_${plugin} (hash, created_at) values ('a', 1700000000000)`))
  }

  it('names a plugin whose own data migration is not done at the version it needs', async () => {
    await migrated('ledger')
    await test.db.insert(dataMigrationsTable).values({ id: 'ledger:prices', version: 1, state: 'done', finishedAt: new Date() })
    expect(await unmetContracts(test.db, [ledger, { name: 'plain', version: '1.0.0' }])).toEqual([
      { plugin: ledger, problem: 'its data migration prices must be done at version 2 or later first (version 1 is done)' }
    ])
  })

  it('keeps a plugin whose marks are met, and a first install', async () => {
    expect(await unmetContracts(test.db, [ledger])).toEqual([])
    await migrated('ledger')
    await test.db.insert(dataMigrationsTable).values({ id: 'ledger:prices', version: 2, state: 'done', finishedAt: new Date() })
    expect(await unmetContracts(test.db, [ledger])).toEqual([])
  })
})
