import { randomBytes } from 'node:crypto'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { emptyDatabase, isDatabaseEmpty, noopHooks, runBackup, SYSTEM_ACTOR_ID, log, trace, type ServiceContext } from '@shadestack/core/services'
import { auditLog, pluginFileData, teamMembers } from '@shadestack/core/tables'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { instanceName, runRestore, type RestoreDeps } from '../../src/console/restore.ts'
import { chunks, fakeTarget, rowsDump, rowsSink, stampedMigrations } from '../../../../shade/test/testing/backups.ts'

const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379', SHADE_API_URL: 'https://admin.example.org' }

describe.skipIf(!TEST_DATABASE_URL)('the restore command (decision 0035 point 6)', () => {
  let live: TestDatabase
  let other: TestDatabase
  const key = randomBytes(32)
  const config = loadConfig(BASE)
  const system = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.run' } as const
  const context = (): ServiceContext => ({ db: live.db, log, trace, actor: system, via: 'cli', files: undefined as never, rebuild: { request: () => {}, flush: async () => {} }, hooks: noopHooks })
  beforeEach(async () => {
    live = await createTestDatabase()
    other = await createTestDatabase()
    await live.db.insert(teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' })
    await live.db.insert(pluginFileData).values({ plugin: 'shop', key: 'a.pdf', contentType: 'application/pdf', size: 3, body: new Uint8Array([1, 2, 3]) })
  })
  afterEach(async () => {
    await live.drop()
    await other.drop()
  })

  async function backedUp() {
    const bucket = fakeTarget()
    const manifest = await runBackup(context(), {
      db: live.db, target: bucket.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => rowsDump(live.db), mediaDriver: 'local', media: () => chunks('tar bytes'), migrations: stampedMigrations, now: () => new Date('2026-11-11T03:00:00Z')
    })
    return { ...bucket, manifest }
  }

  /** The command's dependencies: restoring into `database`, and what it printed and asked. */
  function deps(bucket: Awaited<ReturnType<typeof backedUp>>, database: TestDatabase, answers: string[] = []) {
    const out: string[] = []
    const asked: string[] = []
    const media: Buffer[] = []
    const real: RestoreDeps = {
      config: { ...config, STORAGE_DRIVER: 'local' },
      source: { target: bucket.target, key },
      open: () => database.db,
      migrations: stampedMigrations,
      close: async () => {},
      restoreDatabase: rowsSink(database.db),
      extractMedia: async (stream) => {
        for await (const part of stream) media.push(Buffer.from(part))
      },
      ask: async (question) => {
        asked.push(question)
        return answers.shift() ?? ''
      },
      out: line => void out.push(line)
    }
    return { real, out, asked, media }
  }

  it('lists the backups and checks one, saying plainly what is wrong with one that was changed', async () => {
    const bucket = await backedUp()
    const run = deps(bucket, other)
    expect(await runRestore(['list'], run.real)).toBe(0)
    expect(run.out[0]).toMatch(/^backup-20261111T030000Z {2}2026-11-11T03:00:00.000Z {2}SHADE 0\.1\.0 {2}schedule .*database\+media$/)
    expect(await runRestore(['check', bucket.manifest.id], run.real)).toBe(0)
    expect(run.out.at(-1)).toBe('backup-20261111T030000Z checks out: 2 parts, every hash, size and encrypted frame matched.')

    const part = `${bucket.manifest.id}/database.dump.enc`
    const changed = Buffer.from(bucket.objects.get(part)!)
    changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
    bucket.objects.set(part, changed)
    expect(await runRestore(['check', bucket.manifest.id], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('does not check out: Part database.dump.enc of backup-20261111T030000Z does not match its manifest')
    expect(await runRestore(['frobnicate'], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('usage: restore')
    expect(await runRestore(['list', '--replace'], run.real)).toBe(1)
  })

  it('restores into an empty database, the media into the volume, and says the migrations and rows match', async () => {
    const bucket = await backedUp()
    await emptyDatabase(other.db)
    const run = deps(bucket, other)
    expect(await runRestore(['restore', bucket.manifest.id], run.real)).toBe(0)
    expect(run.out).toEqual(expect.arrayContaining([expect.stringMatching(/^Restored backup-20261111T030000Z: \d+ tables, the migrations and the sample of private files match the backup\.$/), 'Start the API now: it applies any newer migrations.']))
    expect(run.out.some(line => line.startsWith('Erasures of personal data made after this backup'))).toBe(true)
    expect(Buffer.concat(run.media).toString()).toBe('tar bytes')
    expect(run.asked).toEqual([])
    const rows = await other.db.select().from(teamMembers)
    expect(rows.map(row => row.email)).toEqual(['anna@example.org'])
  })

  it('refuses a database that is not empty, and with --replace asks for the instance\'s name before it empties anything', async () => {
    const bucket = await backedUp()
    const refused = deps(bucket, other)
    expect(await runRestore(['restore', bucket.manifest.id], refused.real)).toBe(1)
    expect(refused.out).toEqual(['The database is not empty. Nothing was changed.', 'Restore into an empty database, or add --replace to empty this one first (it asks for the instance\'s name).'])
    expect(await isDatabaseEmpty(other.db)).toBe(false)

    expect(instanceName(config)).toBe('admin.example.org')
    const wrong = deps(bucket, other, ['admin'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], wrong.real)).toBe(1)
    expect(wrong.asked[0]).toContain('Type admin.example.org to go on')
    expect(wrong.out.at(-1)).toBe('That is not the instance\'s name. Nothing was changed.')
    expect(wrong.media).toEqual([])
    expect(await isDatabaseEmpty(other.db)).toBe(false)
  })

  it('with --replace and the name typed back, empties the database, restores, and lists the erasures made after the backup', async () => {
    const bucket = await backedUp()
    // The database being replaced has moved on since the backup: a new member, and an erasure made after it.
    await other.db.insert(teamMembers).values({ email: 'late@example.org', name: 'Late', role: 'editor' })
    await other.db.insert(auditLog).values({ action: 'privacy.erase', targetType: 'person', summary: 'Deleted the personal data of a person on their request', actorName: 'Bob', via: 'admin', createdAt: new Date('2026-11-12T09:00:00Z') })
    const run = deps(bucket, other, ['admin.example.org'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], run.real)).toBe(0)
    expect((await other.db.select().from(teamMembers)).map(row => row.email)).toEqual(['anna@example.org'])
    expect(run.out).toEqual(expect.arrayContaining([
      '1 erasure was made after this backup and are not in it. Do it again before the instance is used:',
      '  - 2026-11-12T09:00:00.000Z by Bob: Deleted the personal data of a person on their request'
    ]))
  })

  it('does not touch the database when the backup does not check out, even with --replace and the right name', async () => {
    const bucket = await backedUp()
    const part = `${bucket.manifest.id}/database.dump.enc`
    bucket.objects.set(part, bucket.objects.get(part)!.subarray(0, 40))
    const run = deps(bucket, other, ['admin.example.org'])
    expect(await runRestore(['restore', bucket.manifest.id, '--replace'], run.real)).toBe(1)
    expect(run.out.at(-1)).toContain('so nothing was changed')
    expect(run.asked).toEqual([])
    expect(await isDatabaseEmpty(other.db)).toBe(false)
    expect((await other.db.execute(sql`select count(*)::int as count from team_members`))[0]!.count).toBe(0)
  })

  it('says so, with exit code 2, when what came back differs from the manifest', async () => {
    const bucket = await backedUp()
    await emptyDatabase(other.db)
    const run = deps(bucket, other)
    run.real.restoreDatabase = rowsSink(other.db, (dump) => {
      dump.team_members = []
    })
    expect(await runRestore(['restore', bucket.manifest.id], run.real)).toBe(2)
    expect(run.out).toContain('  - The table team_members has 0 rows, the backup 1')
  })
})
