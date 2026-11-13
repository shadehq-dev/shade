import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { sql } from 'drizzle-orm'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appliedMigrations } from '../../src/bootstrap/backups.ts'
import { readJournal } from '../../src/bootstrap/migrations.ts'

const MIGRATIONS = resolve(import.meta.dirname, '../../../../shade/kernel/db/migrations')

describe.skipIf(!TEST_DATABASE_URL)('the migrations a backup records (decision 0003 point 9)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('are core\'s tags from the image\'s journal and each plugin\'s history, as applied', async () => {
    const journal = await readJournal(MIGRATIONS)
    expect((await appliedMigrations(test.db, MIGRATIONS)).core).toEqual(journal.map(entry => entry.tag))
    await test.db.execute(sql`create table drizzle.__drizzle_migrations_shop (id serial primary key, hash text not null, created_at bigint)`)
    await test.db.execute(sql`insert into drizzle.__drizzle_migrations_shop (hash, created_at) values ('a', 1700000000000), ('b', 1700000001000)`)
    expect((await appliedMigrations(test.db, MIGRATIONS)).plugins).toEqual({ shop: [1_700_000_000_000, 1_700_000_001_000] })
    // A migration the image carries and the database has not applied is not listed.
    await test.db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${journal.at(-1)!.when}`)
    expect((await appliedMigrations(test.db, MIGRATIONS)).core).toEqual(journal.slice(0, -1).map(entry => entry.tag))
  })
})
