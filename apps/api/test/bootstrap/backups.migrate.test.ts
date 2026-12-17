import { randomBytes } from 'node:crypto'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { SYSTEM_ACTOR_ID, log, registerServicePortsFor, trace, type BackupTarget, type ServiceContext } from '@shadestack/core/services'
import { auditLog, backupRuns } from '@shadestack/core/testing'
import { sql } from 'drizzle-orm'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pendingMigrations, readJournal, type PendingMigrations } from '@shadestack/core/upgrades'
import { backupOptionsFor, upgradeBackupFor } from '../../src/bootstrap/backups.ts'
import { loadConfig } from '../../src/config.ts'
import { chunks, fakeTarget } from '../../../../shade/test/testing/backups.ts'

const CORE = resolve(import.meta.dirname, '../../../../shade/kernel/db/migrations')
/** Core's journal with one more migration after its last, which no test database holds: an image one ahead. */
const MIGRATIONS = mkdtempSync(join(tmpdir(), 'shade-journal-'))
mkdirSync(join(MIGRATIONS, 'meta'))
const coreJournal = JSON.parse(readFileSync(join(CORE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number, when: number, tag: string }[] }
const coreLast = coreJournal.entries.at(-1)!
coreJournal.entries.push({ ...coreLast, idx: coreLast.idx + 1, when: coreLast.when + 1000, tag: '9999_next' })
writeFileSync(join(MIGRATIONS, 'meta', '_journal.json'), JSON.stringify(coreJournal))
afterAll(() => rmSync(MIGRATIONS, { recursive: true, force: true }))
const ENV = {
  DATABASE_URL: 'postgres://shade_app:shade_app@localhost:5432/shade',
  DATABASE_OWNER_URL: 'postgres://shade:shade@localhost:5432/shade',
  DATABASE_BACKUP_URL: 'postgres://shade_backup:shade_backup@localhost:5432/shade',
  APP_SECRET: 'x'.repeat(32),
  REDIS_URL: 'redis://:secret@redis:6379',
  MIGRATIONS_DIR: MIGRATIONS,
  SHADE_BACKUP_URL: 's3://voorbeeld-backups',
  SHADE_BACKUP_KEY: randomBytes(32).toString('base64'),
  SHADE_BACKUP_S3_ACCESS_KEY_ID: 'id',
  SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret'
}

describe('the backup before migrations, core\'s and the plugins\' (decisions 0004 point 6, 0007 point 9.5)', () => {
  let test: TestDatabase
  const system = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.migrate' } as const
  const context = (): ServiceContext => registerServicePortsFor({ db: test.db, log, trace, actor: system, via: 'cli' }, { rebuild: { request: () => {}, flush: async () => {} } })
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The engine's settings with a bucket in memory and a stand-in dump. */
  function options(config = loadConfig(ENV), over: Partial<NonNullable<ReturnType<typeof backupOptionsFor>>> = {}) {
    const bucket = fakeTarget()
    return { bucket, options: { ...backupOptionsFor(config, config.DATABASE_OWNER_URL)!, target: bucket.target, dump: () => chunks('dump'), ...over } }
  }
  /** What start-up asks the port with before core's migrations. */
  const corePending = () => pendingMigrations(test.db, { core: MIGRATIONS })
  /** Asks a port made for this database, as start-up does. */
  const backupBefore = async (config: ReturnType<typeof loadConfig>, pending: PendingMigrations, engine?: NonNullable<ReturnType<typeof backupOptionsFor>>) =>
    (engine ? upgradeBackupFor(config, test.db, context(), engine) : upgradeBackupFor(config, test.db, context())).before(pending)
  /** A module's history holding one migration, so the module is not a new install. */
  const moduleRan = async (table: string) => {
    await test.owner.execute(sql.raw(`create table drizzle.${table} (id serial primary key, hash text not null, created_at bigint)`))
    await test.owner.execute(sql.raw(`insert into drizzle.${table} (hash, created_at) values ('a', 1700000000000)`))
  }
  /** The database one migration behind the image: it holds core's migrations, not the image's next one. */
  const oneBehind = () => readJournal(MIGRATIONS)

  it('takes a backup named after the last migration the database holds, and keeps no record in tables that may not be there yet', async () => {
    const journal = await oneBehind()
    const { bucket, options: engine } = options()
    await backupBefore(loadConfig(ENV), await corePending(), engine)
    const stamp = journal.at(-2)!.tag.split('_')[0]
    const folders = [...new Set([...bucket.objects.keys()].map(name => name.split('/')[0]))]
    expect(folders).toHaveLength(1)
    expect(folders[0]).toMatch(new RegExp(`^backup-\\d{8}T\\d{6}Z-from-${stamp}$`))
    expect(bucket.objects.has(`${folders[0]}/manifest.json.enc`)).toBe(true)
    expect(await test.owner.select().from(backupRuns)).toEqual([])
    expect(await test.owner.select().from(auditLog).where(sql`action = 'backups.run'`)).toEqual([])
  })

  it('takes none when nothing is pending, when the database is new, or when the operator switched it off', async () => {
    const config = loadConfig(ENV)
    const idle = options(config)
    await backupBefore(config, await pendingMigrations(test.db, { core: CORE }), idle.options)
    expect(idle.bucket.objects.size).toBe(0)

    const off = options(loadConfig({ ...ENV, SHADE_BACKUP_BEFORE_MIGRATE: 'false' }))
    await backupBefore(loadConfig({ ...ENV, SHADE_BACKUP_BEFORE_MIGRATE: 'false' }), await corePending(), off.options)
    expect(off.bucket.objects.size).toBe(0)

    // A database that never migrated has nothing in it to keep.
    await test.owner.execute(sql`delete from drizzle.__drizzle_migrations`)
    const fresh = options(config)
    await backupBefore(config, await corePending(), fresh.options)
    expect(fresh.bucket.objects.size).toBe(0)
  })

  it('does nothing without a backup target', async () => {
    await oneBehind()
    const { SHADE_BACKUP_URL: _target, SHADE_BACKUP_KEY: _key, ...rest } = ENV
    await expect(backupBefore(loadConfig(rest), await corePending())).resolves.toBeUndefined()
  })

  it('throws, so the container stops and the migrations do not run, when the backup fails', async () => {
    await oneBehind()
    const failing: BackupTarget = { ...fakeTarget().target, put: async () => {
      throw new Error('S3 put of "x" failed: 403 AccessDenied')
    } }
    const { options: engine } = options(loadConfig(ENV), { target: failing })
    await expect(backupBefore(loadConfig(ENV), await corePending(), engine)).rejects.toThrow(
      'The backup before the migrations failed, so they were not applied: S3 put of "x" failed: 403 AccessDenied. Fix the backup target, or set SHADE_BACKUP_BEFORE_MIGRATE=false to migrate without one.'
    )
  })

  it('takes one before plugins\' migrations when core has none pending, named for them', async () => {
    await moduleRan('__drizzle_migrations_shop')
    const { bucket, options: engine } = options()
    await backupBefore(loadConfig(ENV), { core: [], modules: { shop: ['0001_x'] } }, engine)
    const folders = [...new Set([...bucket.objects.keys()].map(name => name.split('/')[0]))]
    expect(folders).toHaveLength(1)
    expect(folders[0]).toMatch(/^backup-\d{8}T\d{6}Z-modules$/)
  })

  it('takes none for plugins none of whose migrations ran yet: new installs have nothing to keep', async () => {
    const { bucket, options: engine } = options()
    await backupBefore(loadConfig(ENV), { core: [], modules: { shop: ['0000_shop'] } }, engine)
    expect(bucket.objects.size).toBe(0)
  })

  it('takes one per start: the backup before core\'s migrations already holds what the plugins\' would change', async () => {
    await oneBehind()
    await moduleRan('__drizzle_migrations_shop')
    const { bucket, options: engine } = options()
    const port = upgradeBackupFor(loadConfig(ENV), test.db, context(), engine)
    expect(port.taken()).toBeNull()
    await port.before(await corePending())
    await port.before({ core: [], modules: { shop: ['0001_x'] } })
    const folders = new Set([...bucket.objects.keys()].map(name => name.split('/')[0]))
    expect(folders.size).toBe(1)
    // The history row names it.
    expect(port.taken()).toBe([...folders][0])
  })
})
