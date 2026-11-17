import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'
import { runMigrations } from '../../../kernel/db/migrate.ts'
import { pluginMigrationsTable, readJournal } from '../../../kernel/upgrades/index.ts'

const CORE = fileURLToPath(new URL('../../../kernel/db/migrations', import.meta.url))
const PLUGIN = fileURLToPath(new URL('../../testing/fixtures/plugins/loader-test/migrations', import.meta.url))

/* A database migrated by a history that was squashed since is refused, never converted (decision 0002 point 6). */
describe.skipIf(!TEST_DATABASE_URL)('runMigrations on an earlier history', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('runs again on a database that holds this history, and from the start on a new one', async () => {
    await expect(runMigrations(test.db, CORE)).resolves.toBeUndefined()
    await expect(runMigrations(test.db, PLUGIN, { migrationsTable: pluginMigrationsTable('loader-test') })).resolves.toBeUndefined()
  })

  it('fails with a reset message when core\'s history lacks the baseline', async () => {
    const [baseline] = await readJournal(CORE)
    await test.db.$client.unsafe(`delete from drizzle.__drizzle_migrations where created_at = ${baseline!.when}`)
    await test.db.$client.unsafe(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('0071_team_role_grants', 1763300000000)`)
    await expect(runMigrations(test.db, CORE)).rejects.toThrow(/earlier migration history.*Reset it/s)
  })

  it('fails the same way for a plugin\'s history', async () => {
    const table = pluginMigrationsTable('loader-test')
    await test.db.$client.unsafe(`create table drizzle.${table} (id serial primary key, hash text not null, created_at bigint)`)
    await test.db.$client.unsafe(`insert into drizzle.${table} (hash, created_at) values ('old', 1)`)
    await expect(runMigrations(test.db, PLUGIN, { migrationsTable: table })).rejects.toThrow(/earlier migration history/)
  })
})
