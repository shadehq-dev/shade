import { asTestContext } from '../../../../../test/testing/context.ts'
import { createHash, randomBytes } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { applyRetention, runBackup, type BackupOptions, type BackupTarget } from '../../../../../modules/backups/backups/server/backup.ts'
import { decryptStream } from '../../../../../modules/backups/backups/server/crypto.ts'
import { backupIdAt } from '../../../../../modules/backups/backups/server/keep.ts'
import { checkBackups, getBackupStatus } from '../../../../../modules/backups/backups/server/status.ts'
import '../../../../../modules/backups/backups/server/alerts.ts'
import { BackupManifest } from '../../../../../modules/backups/backups/shared/backups.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { captureLog } from '../../../../testing/log.ts'
import { chunks, fakeTarget } from '../../../../testing/backups.ts'

describe('backups (decision 0007 point 9)', () => {
  let test: TestDatabase
  const key = randomBytes(32)
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'backups.run' }
  const context = (actor: Actor | null = system): ServiceContext => asTestContext({
    db: test.db, log, trace, actor, via: 'cli'
  })
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  function options(target: BackupTarget, over: Partial<BackupOptions> = {}): BackupOptions {
    return {
      db: test.db,
      reader: test.owner,
      target,
      key,
      keep: { daily: 7, weekly: 4, monthly: 6 },
      dump: () => chunks('PGDMP', ' the whole database'),
      mediaDriver: 'local',
      migrations: async () => ({ core: ['0000_baseline'], modules: { shop: [1_700_000_000_000] } }),
      ...over
    }
  }
  const readEncrypted = async (bytes: Uint8Array) => {
    const parts: Buffer[] = []
    for await (const part of decryptStream((async function* () {
      yield bytes
    })(), key)) parts.push(part)
    return Buffer.concat(parts)
  }

  it('stores the dump and the media tar encrypted, then a manifest that says what is in them', async () => {
    const { objects, target } = fakeTarget()
    await test.owner.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin' })
    const now = new Date('2026-11-11T03:00:00Z')
    const manifest = await runBackup(context(), options(target, { now: () => now, media: () => chunks('tar ', 'of uploads') }))

    expect([...objects.keys()]).toEqual(['backup-20261111T030000Z/database.dump.enc', 'backup-20261111T030000Z/media.tar.enc', 'backup-20261111T030000Z/manifest.json.enc'])
    // Nothing in the bucket is readable without the key.
    for (const body of objects.values()) expect(Buffer.from(body).includes('PGDMP')).toBe(false)
    expect(Buffer.from(objects.get('backup-20261111T030000Z/manifest.json.enc')!).includes('team_members')).toBe(false)

    const stored = BackupManifest.parse(JSON.parse((await readEncrypted(objects.get('backup-20261111T030000Z/manifest.json.enc')!)).toString()))
    expect(stored).toEqual(manifest)
    expect(manifest).toMatchObject({ id: 'backup-20261111T030000Z', reason: 'schedule', createdAt: now.toISOString(), media: { driver: 'local' }, migrations: { core: ['0000_baseline'], modules: { shop: [1_700_000_000_000] } } })
    expect(manifest.tables.team_members).toBe(1)
    expect(manifest.postgresVersion).toMatch(/^\d+/)
    // Each part's hash is of the bytes as stored, and the parts decrypt to what the dump and the tar said.
    for (const part of manifest.parts) {
      const body = objects.get(`${manifest.id}/${part.object}`)!
      expect(part).toMatchObject({ bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') })
    }
    expect((await readEncrypted(objects.get(`${manifest.id}/database.dump.enc`)!)).toString()).toBe('PGDMP the whole database')
    expect((await readEncrypted(objects.get(`${manifest.id}/media.tar.enc`)!)).toString()).toBe('tar of uploads')

    const [run] = await test.owner.select().from(tables.backupRuns)
    expect(run).toMatchObject({ kind: 'backup', outcome: 'ok', backupId: manifest.id, bytes: manifest.parts.reduce((total, part) => total + part.bytes, 0) })
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'backups.run'))
    expect(entry).toMatchObject({ targetId: manifest.id, summary: `Took backup ${manifest.id}` })
  })

  it('takes the dump and the row counts from one snapshot: rows written while it runs are in neither', async () => {
    const { target } = fakeTarget()
    let seenByDump = -1
    const manifest = await runBackup(context(), options(target, {
      dump: (snapshot) => {
        expect(snapshot).toMatch(/^[0-9A-F-]+$/)
        return (async function* () {
          // Another connection writes after the snapshot was exported, as the instance does while a dump runs...
          await test.owner.insert(tables.teamMembers).values({ email: 'late@example.org', name: 'Late', role: 'editor' })
          // ...and what joins the snapshot (as `pg_dump --snapshot` does) does not see it.
          seenByDump = await test.db.transaction(async (tx) => {
            await tx.execute(sql.raw(`set transaction snapshot '${snapshot}'`))
            const [row] = await tx.execute<{ count: string }>(sql`select count(*)::text as count from team_members`)
            return Number(row!.count)
          }, { isolationLevel: 'repeatable read' })
          yield Buffer.from('dump')
        })()
      }
    }))
    expect(manifest.tables.team_members).toBe(0)
    expect(seenByDump).toBe(0)
    expect((await test.owner.select().from(tables.teamMembers))).toHaveLength(1)
  })

  it('stores nothing as good when the dump fails, records why without secrets, and says so in the status and the alert', async () => {
    const { objects, target } = fakeTarget()
    const logged = captureLog()
    const failing = options(target, {
      dump: () => (async function* () {
        yield Buffer.from('half a dump')
        throw new Error('pg_dump failed (exit 1): connection to postgres://shade:hunter2@db.example.org:5432/shade lost')
      })(),
      now: () => new Date('2026-11-11T03:00:00Z')
    })
    await expect(runBackup(context(), failing)).rejects.toThrow('pg_dump failed')
    // The unfinished folder has no manifest, so nothing restores from it.
    expect([...objects.keys()].some(name => name.endsWith('manifest.json.enc'))).toBe(false)
    const [run] = await test.owner.select().from(tables.backupRuns)
    expect(run).toMatchObject({ outcome: 'failed' })
    expect(run!.error).toContain('pg_dump failed')
    expect(run!.error).not.toContain('hunter2')
    logged.restore()
    expect(logged.lines.some(line => String(line.msg ?? line.message).includes('backup-20261111T030000Z failed'))).toBe(true)

    const status = await getBackupStatus(context(), true)
    expect(status).toMatchObject({ enabled: true, lastGoodBackupAt: null, lastBackup: { outcome: 'failed', backupId: 'backup-20261111T030000Z' }, lastRehearsal: null })
    await expect(getBackupStatus(context({ id: 'x', role: 'editor', name: 'Ed' }), true)).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // The alert: not before 26 hours since the first attempt (or since the worker started), then once.
    const since = new Date('2026-11-11T02:00:00Z')
    expect(await checkBackups(context(), since, new Date('2026-11-12T04:00:00Z'))).toBe(false)
    expect(await checkBackups(context(), since, new Date('2026-11-12T05:30:00Z'))).toBe(true)
    const [alert] = await test.owner.select().from(tables.securityAlerts).where(eq(tables.securityAlerts.rule, 'backups'))
    expect(alert!.items[0]).toBe('No backup has succeeded yet, 26 hours after backups were switched on.')
    expect(alert!.items[1]).toContain('The last attempt failed: pg_dump failed')
    // Throttled: the next check within the hour only counts.
    expect(await checkBackups(context(), since, new Date('2026-11-12T06:00:00Z'))).toBe(false)
  })

  it('raises no alert while a good backup is younger than 26 hours, and one when the last good one is older', async () => {
    const { target } = fakeTarget()
    const since = new Date('2026-11-01T00:00:00Z')
    const first = await runBackup(context(), options(target, { now: () => new Date('2026-11-11T03:00:00Z') }))
    await test.owner.update(tables.backupRuns).set({ finishedAt: new Date('2026-11-11T03:05:00Z') })
    expect(first.id).toBe('backup-20261111T030000Z')
    expect(await checkBackups(context(), since, new Date('2026-11-12T05:00:00Z'))).toBe(false)
    expect(await checkBackups(context(), since, new Date('2026-11-12T05:10:00Z'))).toBe(true)
    const [alert] = await test.owner.select().from(tables.securityAlerts).where(eq(tables.securityAlerts.rule, 'backups'))
    expect(alert!.items).toEqual(['No backup succeeded in the last 26 hours.'])
    expect((await getBackupStatus(context(), true)).lastGoodBackupAt).toBe('2026-11-11T03:05:00.000Z')
  })

  it('refuses without the right to change settings, and marks a run cut off a day ago as failed', async () => {
    const { target } = fakeTarget()
    await expect(runBackup(context({ id: 'x', role: 'editor', name: 'Ed' }), options(target))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await test.owner.insert(tables.backupRuns).values({ kind: 'backup', startedAt: new Date('2026-11-09T03:00:00Z'), backupId: 'backup-20261109T030000Z' })
    await runBackup(context(), options(target, { now: () => new Date('2026-11-11T03:00:00Z') }))
    const runs = await test.owner.select().from(tables.backupRuns).orderBy(tables.backupRuns.startedAt)
    expect(runs.map(run => run.outcome)).toEqual(['failed', 'ok'])
    expect(runs[0]!.error).toBe('The run was cut off before it ended')
  })

  it('deletes the backups past retention only after a good one is stored, and clears unfinished folders a day old', async () => {
    const { objects, target } = fakeTarget()
    const keep = { daily: 2, weekly: 0, monthly: 0 }
    // Four days of backups, an unfinished folder from three days ago and one from an hour ago.
    for (const days of [3, 2, 1]) await runBackup(context(), options(target, { keep: { daily: 7, weekly: 4, monthly: 6 }, now: () => new Date(Date.UTC(2026, 10, 11 - days, 3)) }))
    objects.set('backup-20261108T040000Z/database.dump.enc', new Uint8Array([1]))
    objects.set('backup-20261111T020000Z/database.dump.enc', new Uint8Array([1]))
    objects.set('not-a-backup/file', new Uint8Array([1]))
    await runBackup(context(), options(target, { keep, now: () => new Date('2026-11-11T03:00:00Z') }))
    const folders = [...new Set([...objects.keys()].map(name => name.split('/')[0]))].sort()
    // The newest two days stay (11 and 10 Nov); the unfinished folder of an hour ago is left (a run may be writing it);
    // what is not a backup is never touched.
    expect(folders).toEqual(['backup-20261110T030000Z', 'backup-20261111T020000Z', 'backup-20261111T030000Z', 'not-a-backup'])
    // Run again with a failing dump: nothing is deleted, whatever the retention says.
    const before = objects.size
    await expect(runBackup(context(), options(target, { keep: { daily: 1, weekly: 0, monthly: 0 }, dump: () => (async function* () {
      yield Buffer.from('half')
      throw new Error('no dump')
    })(), now: () => new Date('2026-11-12T03:00:00Z') }))).rejects.toThrow('no dump')
    expect(objects.size).toBe(before)
  })

  it('applies retention on its own: the manifest of a backup goes first', async () => {
    const { objects, target } = fakeTarget()
    for (const days of [2, 1]) {
      const id = backupIdAt(new Date(Date.UTC(2026, 10, 11 - days, 3)))
      for (const name of ['database.dump.enc', 'manifest.json.enc']) objects.set(`${id}/${name}`, new Uint8Array([1]))
    }
    const deleted: string[] = []
    const logging: BackupTarget = { ...target, delete: async (name) => {
      deleted.push(name)
      await target.delete(name)
    } }
    expect(await applyRetention({ target: logging, keep: { daily: 1, weekly: 0, monthly: 0 }, now: () => new Date('2026-11-11T03:00:00Z') })).toEqual(['backup-20261109T030000Z'])
    expect(deleted).toEqual(['backup-20261109T030000Z/manifest.json.enc', 'backup-20261109T030000Z/database.dump.enc'])
  })

  it('with S3 media records the keys the media table points at as a part of its own, encrypted and hashed, and none with local media', async () => {
    await test.owner.insert(tables.media).values([
      { filename: 'a.png', storageKey: 'media/2026/11/a.png', mime: 'image/png', size: 1, width: 1, height: 1, variants: [{ width: 1, height: 1, format: 'webp', storageKey: 'media/2026/11/a-1.webp', size: 1 }] },
      { filename: 'b.png', storageKey: 'media/2026/11/b.png', mime: 'image/png', size: 1, width: 1, height: 1 }
    ])
    const { objects, target } = fakeTarget()
    const manifest = await runBackup(context(), options(target, { mediaDriver: 's3', now: () => new Date('2026-11-11T03:00:00Z') }))
    expect(manifest.parts.map(part => part.name)).toEqual(['database', 'mediaKeys'])
    expect(manifest.media).toEqual({ driver: 's3', keys: 3 })
    const part = manifest.parts[1]!
    const body = objects.get(`${manifest.id}/${part.object}`)!
    expect(part.sha256).toBe(createHash('sha256').update(body).digest('hex'))
    expect(Buffer.from(body).includes('media/2026')).toBe(false)
    expect((await readEncrypted(body)).toString()).toBe('media/2026/11/a.png\nmedia/2026/11/a-1.webp\nmedia/2026/11/b.png\n')

    const local = await runBackup(context(), options(fakeTarget().target, { now: () => new Date('2026-11-12T03:00:00Z') }))
    expect(local.parts.map(item => item.name)).toEqual(['database'])
    expect(local.media).toEqual({ driver: 'local' })
  })
})
