import { asTestContext } from '../../../../../test/testing/context.ts'
import { randomBytes } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { runBackup } from '../../../../../modules/backups/backups/server/backup.ts'
import { runRehearsal } from '../../../../../modules/backups/backups/server/rehearsal.ts'
import { checkBackup, emptyDatabase, erasuresSince, isDatabaseEmpty, listBackups, readManifest, restoreBackup, verifyRestored } from '../../../../../modules/backups/backups/server/restore.ts'
import { checkBackups } from '../../../../../modules/backups/backups/server/status.ts'
import '../../../../../modules/backups/backups/server/alerts.ts'
// The files module registers the hashes backups compares (RS9f); import its front door so the registration runs.
import '../../../../../modules/files/files/server/index.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { chunks, fakeTarget, rowsDump, rowsSink, stampedMigrations } from '../../../../testing/backups.ts'

describe('restoring backups and the weekly rehearsal (decision 0007 points 9.6 and 9.7)', () => {
  let live: TestDatabase
  let scratch: TestDatabase
  const key = randomBytes(32)
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.rehearse' }
  const context = (actor: Actor | null = system): ServiceContext => asTestContext({
    db: live.db, log, trace, actor, via: 'cli'
  })
  beforeEach(async () => {
    live = await createTestDatabase()
    scratch = await createTestDatabase()
    // The scratch database starts empty, as the operator's is.
    await emptyDatabase({ db: scratch.owner })
    await live.owner.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' })
    await live.owner.insert(tables.moduleFileData).values({ module: 'shop', key: 'invoices/1.pdf', contentType: 'application/pdf', size: 5, body: new Uint8Array([37, 80, 68, 70, 45]) })
  })
  afterEach(async () => {
    await live.drop()
    await scratch.drop()
  })

  /** A backup of the live database into a bucket in memory, the dump being its rows as JSON. */
  async function backedUp(at = '2026-11-11T03:00:00Z') {
    const bucket = fakeTarget()
    const manifest = await runBackup(context(), {
      db: live.db,
      reader: live.owner,
      target: bucket.target,
      key,
      keep: { daily: 7, weekly: 4, monthly: 6 },
      dump: () => rowsDump(live.owner),
      mediaDriver: 'local',
      media: () => chunks('tar bytes'),
      migrations: stampedMigrations,
      now: () => new Date(at)
    })
    return { ...bucket, manifest, source: { target: bucket.target, key } }
  }
  const rehearse = (source: { target: ReturnType<typeof fakeTarget>['target'], key: Uint8Array }, sink = rowsSink(scratch.owner)) => runRehearsal(context(), { db: live.db, scratch: scratch.owner, source, restoreDatabase: sink, migrations: stampedMigrations })

  it('lists the backups newest first, opens their manifests, and says which cannot be opened', async () => {
    const first = await backedUp('2026-11-10T03:00:00Z')
    await runBackup(context(), { db: live.db, reader: live.owner, target: first.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => chunks('x'), mediaDriver: 's3', migrations: stampedMigrations, now: () => new Date('2026-11-11T03:00:00Z') })
    // An unfinished folder (no manifest) is not a backup.
    first.objects.set('backup-20261111T040000Z/database.dump.enc', new Uint8Array([1]))
    const listed = await listBackups(first.source)
    expect(listed.map(backup => backup.id)).toEqual(['backup-20261111T030000Z', 'backup-20261110T030000Z'])
    expect(listed[0]!.manifest).toMatchObject({ media: { driver: 's3' }, reason: 'schedule' })
    expect(listed[1]!.manifest!.files).toEqual([{ plugin: 'shop', key: 'invoices/1.pdf', size: 5, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }])
    // Another key opens none of them.
    const wrong = await listBackups({ target: first.target, key: randomBytes(32) })
    expect(wrong.map(backup => backup.manifest)).toEqual([null, null])
    expect(wrong[0]!.problem).toContain('cannot be opened')
    await expect(readManifest(first.source, 'backup-20260101T000000Z')).rejects.toThrow('no manifest')
    await expect(readManifest(first.source, '../etc')).rejects.toThrow('not the name of a backup')
  })

  it('checks a backup through, and refuses one whose part was changed, cut or taken away', async () => {
    const { objects, manifest, source } = await backedUp()
    expect((await checkBackup(source, manifest.id)).id).toBe(manifest.id)

    const database = `${manifest.id}/database.dump.enc`
    const original = objects.get(database)!
    const changed = Buffer.from(original)
    changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
    objects.set(database, changed)
    await expect(checkBackup(source, manifest.id)).rejects.toThrow(/does not match its manifest/)
    objects.set(database, original.subarray(0, original.length - 20))
    await expect(checkBackup(source, manifest.id)).rejects.toThrow(/does not match its manifest/)
    objects.delete(database)
    await expect(checkBackup(source, manifest.id)).rejects.toThrow('is missing its part database.dump.enc')
    objects.set(database, original)
    expect((await checkBackup(source, manifest.id)).id).toBe(manifest.id)
  })

  it('restores the parts into their sinks and compares what came back with the manifest', async () => {
    const { manifest, source } = await backedUp()
    const seen: string[] = []
    const media: Buffer[] = []
    await restoreBackup(source, manifest.id, {
      database: rowsSink(scratch.owner),
      media: async (stream) => {
        seen.push('media')
        for await (const part of stream) media.push(Buffer.from(part))
      }
    })
    expect(Buffer.concat(media).toString()).toBe('tar bytes')
    expect(seen).toEqual(['media'])
    const { problems, tables: compared } = await verifyRestored({ db: scratch.owner }, manifest, { migrations: stampedMigrations })
    expect(problems).toEqual([])
    expect(compared).toBeGreaterThan(30)
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(false)
    await emptyDatabase({ db: scratch.owner })
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(true)
  })

  it('finds what differs: a row missing, a table nobody listed, a private file changed, another migration', async () => {
    const { manifest, source } = await backedUp()
    await restoreBackup(source, manifest.id, { database: rowsSink(scratch.owner, (dump) => {
      dump.team_members = []
      dump.module_files![0]!.body = '\\x00'
    }) })
    await scratch.owner.execute(sql`create table stray (id int)`)
    await scratch.owner.execute(sql`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`)
    const { problems } = await verifyRestored({ db: scratch.owner }, manifest, { migrations: stampedMigrations })
    expect(problems).toEqual(expect.arrayContaining([
      'The table team_members has 0 rows, the backup 1',
      'The table stray is in the restored database and not in the manifest',
      'The private file shop/invoices/1.pdf came back changed'
    ]))
    expect(problems.some(problem => problem.startsWith('The migrations differ'))).toBe(true)
  })

  it('rehearses the latest backup into the scratch database, records it, and empties the scratch database again', async () => {
    await backedUp('2026-11-10T03:00:00Z')
    const { source, manifest } = await backedUp('2026-11-11T03:00:00Z')
    const result = await rehearse(source)
    expect(result).toMatchObject({ backupId: manifest.id })
    expect(result!.tables).toBeGreaterThan(30)
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(true)
    const [run] = await live.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))
    expect(run).toMatchObject({ outcome: 'ok', backupId: manifest.id, tables: result!.tables })
    const [entry] = await live.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'backups.rehearse'))
    expect(entry).toMatchObject({ targetId: manifest.id })
  })

  it('does nothing and records nothing when there is no backup yet', async () => {
    expect(await rehearse({ target: fakeTarget().target, key })).toBeNull()
    expect(await live.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))).toEqual([])
  })

  it('fails, before restoring anything, for a backup that was changed', async () => {
    const { source, objects, manifest } = await backedUp()
    const part = `${manifest.id}/database.dump.enc`
    const changed = Buffer.from(objects.get(part)!)
    changed[changed.length - 30] = changed[changed.length - 30]! ^ 1
    objects.set(part, changed)
    let restored = false
    await expect(rehearse(source, async () => {
      restored = true
    })).rejects.toThrow(/does not match its manifest/)
    expect(restored).toBe(false)
    const [run] = await live.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))
    expect(run).toMatchObject({ outcome: 'failed' })
    expect(run!.error).toContain('does not match its manifest')
  })

  it('fails when what was restored does not match, and still empties what it filled', async () => {
    const { source } = await backedUp()
    await expect(rehearse(source, rowsSink(scratch.owner, (dump) => {
      dump.team_members = []
    }))).rejects.toThrow('The restored database does not match the backup: The table team_members has 0 rows, the backup 1')
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(true)
    const [run] = await live.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))
    expect(run!.outcome).toBe('failed')
  })

  it('empties what a rehearsal cut off midway left in the scratch database, then rehearses (review F3)', async () => {
    const { source, manifest } = await backedUp()
    // A rehearsal killed while it restored: its mark and a full copy are still in the scratch database.
    await scratch.owner.execute(sql`create schema shade_rehearsal`)
    await restoreBackup(source, manifest.id, { database: rowsSink(scratch.owner) })
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(false)
    // The next rehearsal knows the copy is a rehearsal's own: it empties it and goes on.
    expect(await rehearse(source)).toMatchObject({ backupId: manifest.id })
    expect(await isDatabaseEmpty({ db: scratch.owner })).toBe(true)
    const marks = await scratch.owner.execute(sql`select 1 from pg_namespace where nspname = 'shade_rehearsal'`)
    expect(marks).toHaveLength(0)
  })

  it('refuses a scratch database that holds something, and leaves it as it is', async () => {
    const { source } = await backedUp()
    await scratch.owner.execute(sql`create table somebody_elses_table (id int)`)
    let restored = false
    await expect(rehearse(source, async () => {
      restored = true
    })).rejects.toThrow('is not empty')
    expect(restored).toBe(false)
    const rows = await scratch.owner.execute(sql`select to_regclass('public.somebody_elses_table') as found`)
    expect(rows[0]!.found).toBe('somebody_elses_table')
  })

  it('raises the backups alert once for a rehearsal that just failed, not for one that failed days ago', async () => {
    const { source } = await backedUp()
    await expect(rehearse(source, rowsSink(scratch.owner, (dump) => {
      dump.team_members = []
    }))).rejects.toThrow()
    const [run] = await live.owner.select().from(tables.backupRuns).where(eq(tables.backupRuns.kind, 'rehearsal'))
    const finished = run!.finishedAt!
    const since = new Date(finished.getTime() - 3_600_000)
    // A good backup at this moment (just taken), so only the rehearsal is wrong.
    await live.owner.update(tables.backupRuns).set({ finishedAt: finished }).where(eq(tables.backupRuns.kind, 'backup'))
    expect(await checkBackups(context(), since, new Date(finished.getTime() + 5 * 60_000))).toBe(true)
    const [alert] = await live.owner.select().from(tables.securityAlerts).where(eq(tables.securityAlerts.rule, 'backups'))
    expect(alert!.items[0]).toContain('The restore rehearsal of backup-20261111T030000Z failed')
    await live.owner.delete(tables.securityAlerts)
    expect(await checkBackups(context(), since, new Date(finished.getTime() + 25 * 60_000))).toBe(false)
  })

  it('lists the erasures made after a moment, for an admin to do again', async () => {
    await live.owner.insert(tables.auditLog).values([
      { action: 'privacy.erase', targetType: 'person', summary: 'Deleted the personal data of a person on their request', actorName: 'Anna', via: 'admin', createdAt: new Date('2026-11-10T12:00:00Z') },
      { action: 'privacy.erase', targetType: 'person', summary: 'Deleted the personal data of a person on their request', actorName: 'Bob', via: 'admin', createdAt: new Date('2026-11-11T12:00:00Z') },
      { action: 'team.login', targetType: 'team_member', summary: 'Signed in', via: 'admin', createdAt: new Date('2026-11-11T13:00:00Z') }
    ])
    const found = await erasuresSince(live, new Date('2026-11-11T03:00:00Z'))
    expect(found).toEqual([{ at: new Date('2026-11-11T12:00:00Z'), summary: 'Deleted the personal data of a person on their request', by: 'Bob' }])
  })
})
