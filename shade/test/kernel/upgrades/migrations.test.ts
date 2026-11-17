import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing.ts'
import { runMigrations } from '../../../kernel/db/migrate.ts'
import { appliedStamps, countPending, firstPending, pendingMigrations, pluginHasMigrated, pluginMigrationsTable, readJournal } from '../../../kernel/upgrades/index.ts'

const CORE = fileURLToPath(new URL('../../../kernel/db/migrations', import.meta.url))
const PLUGIN = fileURLToPath(new URL('../../testing/fixtures/plugins/loader-test/migrations', import.meta.url))

describe('readJournal', () => {
  it('lists the migrations a folder carries, in order, from drizzle\'s journal', async () => {
    const journal = await readJournal(CORE)
    expect(journal[0]?.tag).toBe('0000_baseline')
    expect(journal.map(entry => entry.when)).toEqual([...journal.map(entry => entry.when)].sort((a, b) => a - b))
  })
})

describe('the counts of pending migrations', () => {
  it('count core\'s and every plugin\'s, and name the first, core\'s before a plugin\'s', () => {
    expect(countPending({ core: [], plugins: {} })).toBe(0)
    expect(firstPending({ core: [], plugins: {} })).toBeUndefined()
    expect(countPending({ core: ['0064_a'], plugins: { shop: ['0001_b', '0002_c'] } })).toBe(3)
    expect(firstPending({ core: ['0064_a'], plugins: { shop: ['0001_b'] } })).toBe('0064_a')
    expect(firstPending({ core: [], plugins: { shop: ['0001_b'] } })).toBe('shop: 0001_b')
  })

  it('name a plugin\'s history table after it, dashes as underscores', () => {
    expect(pluginMigrationsTable('event-tickets')).toBe('__drizzle_migrations_event_tickets')
  })
})

describe('appliedStamps', () => {
  it('reads only a history table of the drizzle schema', async () => {
    await expect(appliedStamps({} as never, 'users; drop table users')).rejects.toThrow('Not a migrations history table')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('pendingMigrations', () => {
  let test: TestDatabase
  let folder: string

  beforeEach(async () => {
    test = await createTestDatabase()
    folder = mkdtempSync(join(tmpdir(), 'shade-journal-'))
    mkdirSync(join(folder, 'meta'))
    cpSync(join(CORE, 'meta', '_journal.json'), join(folder, 'meta', '_journal.json'))
  })
  afterEach(async () => {
    rmSync(folder, { recursive: true, force: true })
    await test.drop()
  })

  it('is empty when the database holds every migration of core and the plugins', async () => {
    await runMigrations(test.db, PLUGIN, { migrationsTable: pluginMigrationsTable('loader-test') })
    expect(await pendingMigrations(test.db, { core: CORE, plugins: [{ name: 'loader-test', folder: PLUGIN }] })).toEqual({ core: [], plugins: {} })
  })

  it('names core\'s migrations the database has not applied, and is fine with a newer database', async () => {
    const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number, when: number, tag: string }[] }
    const last = journal.entries.at(-1)!
    journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1000, tag: '9999_not_applied_yet' })
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
    expect((await pendingMigrations(test.db, { core: folder })).core).toEqual(['9999_not_applied_yet'])
    // An older image on a newer database: the database holds more than the image carries.
    journal.entries.pop()
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
    await test.db.$client.unsafe(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('newer', ${last.when + 1000})`)
    expect((await pendingMigrations(test.db, { core: folder })).core).toEqual([])
  })

  it('names a plugin\'s migrations its own history lacks, all of them before its first migration', async () => {
    const tags = (await readJournal(PLUGIN)).map(entry => entry.tag)
    const sources = { plugins: [{ name: 'loader-test', folder: PLUGIN }] }
    expect(await pendingMigrations(test.db, sources)).toEqual({ core: [], plugins: { 'loader-test': tags } })
    await runMigrations(test.db, PLUGIN, { migrationsTable: pluginMigrationsTable('loader-test') })
    expect(await pendingMigrations(test.db, sources)).toEqual({ core: [], plugins: {} })
    // Each plugin has its own history: another plugin's name finds none of them applied.
    expect((await pendingMigrations(test.db, { plugins: [{ name: 'other', folder: PLUGIN }] })).plugins).toEqual({ other: tags })
  })

  it('says whether any of a plugin\'s migrations ran, inside a transaction too (a first install has none)', async () => {
    expect(await pluginHasMigrated(test.db, 'loader-test')).toBe(false)
    // The history table is looked up first: a transaction is never broken by a table that is not there.
    expect(await test.db.transaction(async tx => [await pluginHasMigrated(tx, 'loader-test'), await pluginHasMigrated(tx, 'loader-test')])).toEqual([false, false])
    await runMigrations(test.db, PLUGIN, { migrationsTable: pluginMigrationsTable('loader-test') })
    expect(await pluginHasMigrated(test.db, 'loader-test')).toBe(true)
  })

  it('misses all of core\'s on a database that never migrated', async () => {
    await test.db.$client.unsafe('drop table drizzle.__drizzle_migrations')
    expect((await pendingMigrations(test.db, { core: CORE })).core).toHaveLength((await readJournal(CORE)).length)
  })
})
