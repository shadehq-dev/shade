import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { missingMigrations, readJournal } from '../../src/bootstrap/migrations.ts'

const MIGRATIONS = fileURLToPath(new URL('../../../../shade/kernel/db/migrations', import.meta.url))

describe('readJournal', () => {
  it('lists the migrations the image carries, in order, from drizzle\'s journal', async () => {
    const journal = await readJournal(MIGRATIONS)
    expect(journal[0]?.tag).toBe('0000_baseline')
    expect(journal.map(entry => entry.when)).toEqual([...journal.map(entry => entry.when)].sort((a, b) => a - b))
  })
})

describe.skipIf(!TEST_DATABASE_URL)('missingMigrations', () => {
  let test: TestDatabase
  let folder: string

  beforeEach(async () => {
    test = await createTestDatabase()
    folder = mkdtempSync(join(tmpdir(), 'shade-journal-'))
    mkdirSync(join(folder, 'meta'))
    cpSync(join(MIGRATIONS, 'meta', '_journal.json'), join(folder, 'meta', '_journal.json'))
  })
  afterEach(async () => {
    rmSync(folder, { recursive: true, force: true })
    await test.drop()
  })

  it('is empty when the database holds every migration of the image', async () => {
    expect(await missingMigrations(test.db, MIGRATIONS)).toEqual([])
  })

  it('names the migrations of the image the database has not applied, and is fine with a newer database', async () => {
    const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number, version: string, when: number, tag: string, breakpoints: boolean }[] }
    const last = journal.entries.at(-1)!
    journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1000, tag: '9999_not_applied_yet' })
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
    expect(await missingMigrations(test.db, folder)).toEqual(['9999_not_applied_yet'])
    // An older image on a newer database: the database holds more than the image carries.
    journal.entries.splice(0, 2)
    journal.entries.pop()
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
    expect(await missingMigrations(test.db, folder)).toEqual([])
  })

  it('misses all of them on a database that never migrated', async () => {
    await test.db.$client.unsafe('drop table drizzle.__drizzle_migrations')
    expect(await missingMigrations(test.db, MIGRATIONS)).toHaveLength((await readJournal(MIGRATIONS)).length)
  })
})
