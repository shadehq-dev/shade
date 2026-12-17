import { createHash } from 'node:crypto'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../../kernel/db/index.ts'
import { log } from '../../../../kernel/log.ts'
import { metrics } from '../../../../kernel/metrics.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { scrub } from '../../../../kernel/scrub.ts'
import { SHADE_VERSION } from '../../../../kernel/version.ts'
import { sampleFileHashes } from './file-hashes.ts'
import { mediaStorageKeys } from '../../../media/media/server/index.ts'
import { BACKUP_FORMAT, type BackupKeep, type BackupManifest, type BackupReason } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'
import { encryptStream } from './crypto.ts'
import { backupIdAt, backupsToKeep, backupTime } from './keep.ts'
import { withDb } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * One backup (decision 0007 points 9.1 to 9.4): the database as a `pg_dump` in custom format, the local media volume's
 * uploads as a tar when there is one, and a manifest, each encrypted as a stream and sent to the target as it is made,
 * so the worker's memory never holds a dump. The manifest goes last: a backup folder without one is unfinished, and
 * nothing restores from it. Then the backups past retention go, only after this good one exists.
 *
 * The dump, the row counts and the migrations all come from one snapshot: a transaction in `repeatable read` exports
 * it (`pg_export_snapshot`) and `pg_dump --snapshot` joins it, so a restore's row counts can be compared with the
 * manifest's exactly while the instance keeps working. The transaction stays open until the parts are uploaded; it
 * takes one connection of the pool and changes nothing.
 */

/** Where backups go: the S3 client's `S3Objects` (`media/server/files/s3-objects.ts`) fits; tests pass their own. */
export interface BackupTarget {
  put: (key: string, body: AsyncIterable<Uint8Array>, options?: { contentType?: string, signal?: AbortSignal }) => Promise<{ bytes: number }>
  get: (key: string) => Promise<Uint8Array | null>
  /** An object as a stream (a part is too large to hold), null when it is not there. */
  getStream: (key: string, options?: { signal?: AbortSignal }) => Promise<AsyncIterable<Uint8Array> | null>
  delete: (key: string) => Promise<void>
  list: (prefix: string, options?: { signal?: AbortSignal }) => Promise<{ key: string, size: number, lastModified: Date }[]>
}

export interface BackupOptions {
  /** The API's own pool, for the run's records: the run's transaction (the scheduler's) stays idle. */
  db: Database
  /**
   * The pool the snapshot is read through, which `pg_dump` joins and the manifest's rows are counted in: the backup
   * role's on the worker (decision 0007 point 9), which reads every row and writes none, or the owner's for the backup
   * before migrations. Never the running role's: row-level security would hide other modules' rows from the count.
   */
  reader: Database
  target: BackupTarget
  /** `SHADE_BACKUP_KEY`, 32 bytes. */
  key: Uint8Array
  keep: BackupKeep
  /** The dump's bytes, from `pg_dump` joined to `snapshot`. It throws when the dump fails, so nothing is stored as good. */
  dump: (snapshot: string) => AsyncIterable<Uint8Array>
  /** The local media volume as a tar; left out when media are in S3 (the bucket is the client's). */
  media?: () => AsyncIterable<Uint8Array>
  mediaDriver: 'local' | 's3'
  /** The migrations applied, read inside the snapshot. */
  migrations: (tx: DbOrTx) => Promise<BackupManifest['migrations']>
  reason?: BackupReason
  /** A note after the time in the backup's name: `from-0038` for a backup before migrations (the last migration it holds), `manual` for one an admin asked for. */
  note?: string
  /**
   * Whether to keep a record in `backup_runs` and the audit log (default true). A backup before the migrations of a new
   * image runs on a database that may not have those tables yet, so it keeps none: it is logged and counted.
   */
  record?: boolean
  now?: () => Date
  /** Aborts the run (a lost lease, a stopping worker). */
  signal?: AbortSignal
}

const runsTotal = metrics.counter({
  name: 'shade_backup_runs_total',
  help: 'Backups started on this worker by outcome: ok or failed.',
  labels: { outcome: ['ok', 'failed'] }
})
const durationSeconds = metrics.gauge({
  name: 'shade_backup_last_duration_seconds',
  help: 'How long the last backup on this worker took.'
})
const lastBytes = metrics.gauge({
  name: 'shade_backup_last_bytes',
  help: 'The bytes the last good backup on this worker takes in the target.'
})
const lastSuccess = metrics.gauge({
  name: 'shade_backup_last_success_timestamp_seconds',
  help: 'When the last good backup on this worker finished (Unix time); 0 before the first.'
})

const ERROR_CHARS = 500
/** A run still `running` after this long was cut off (the worker stopped). */
const RUNNING_STALE_MS = 24 * 3_600_000
/** Runs older than this are forgotten. */
const RUNS_KEPT_MS = 400 * 86_400_000
const PREFIX = 'backup-'
/** How many private files the manifest carries the hashes of. */
const FILE_SAMPLE = 25

/** The tables of the public schema and their rows, read in the snapshot. */
export async function countTables(tx: DbOrTx): Promise<Record<string, number>> {
  const names = await tx.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`)
  const tables: Record<string, number> = {}
  for (const { tablename } of names) {
    const [row] = await tx.execute<{ count: string }>(sql`select count(*)::text as count from ${sql.identifier(tablename)}`)
    tables[tablename] = Number(row!.count)
  }
  return tables
}

/** Runs one backup and retention; returns its manifest. A failed run is recorded, logged and thrown. Needs `settings.update` (the system runs it). */
export async function runBackup(ctx: ServiceContext, options: BackupOptions): Promise<BackupManifest> {
  assertCan(ctx.actor, 'settings.update')
  const { target, key, signal } = options
  const handle = db(options)
  const now = options.now ?? (() => new Date())
  const startedAt = now()
  const id = backupIdAt(startedAt, options.note)
  const record = options.record !== false
  const reason = options.reason ?? 'schedule'

  // Runs cut off earlier are failed now, so the health line is not stuck on "running".
  if (record) await handle.update(backupRuns).set({ outcome: 'failed', error: 'The run was cut off before it ended', finishedAt: startedAt })
    .where(and(eq(backupRuns.outcome, 'running'), lt(backupRuns.startedAt, new Date(startedAt.getTime() - RUNNING_STALE_MS))))
  const [run] = record ? await handle.insert(backupRuns).values({ kind: 'backup', backupId: id, startedAt }).returning({ id: backupRuns.id }) : []

  try {
    const manifest = await options.reader.transaction(async (tx) => {
      const [snapshot] = await tx.execute<{ snapshot: string }>(sql`select pg_export_snapshot() as snapshot`)
      const [version] = await tx.execute<{ server_version: string }>(sql`show server_version`)
      const tables = await countTables(tx)
      const files = record ? await sampleFileHashes(withDb(ctx, tx), FILE_SAMPLE) : []
      const migrations = await options.migrations(tx)

      const parts: BackupManifest['parts'] = []
      const store = async (name: BackupManifest['parts'][number]['name'], object: string, source: AsyncIterable<Uint8Array>) => {
        const hash = createHash('sha256')
        let bytes = 0
        async function* sealed() {
          for await (const chunk of encryptStream(source, key)) {
            hash.update(chunk)
            bytes += chunk.length
            yield chunk
          }
        }
        await target.put(`${id}/${object}`, sealed(), { contentType: 'application/octet-stream', ...(signal ? { signal } : {}) })
        parts.push({ name, object, bytes, sha256: hash.digest('hex') })
      }
      await store('database', 'database.dump.enc', options.dump(snapshot!.snapshot))
      if (options.media) await store('media', 'media.tar.enc', options.media())
      // With S3 media the bucket is the client's and is not copied, but the keys the database points at are recorded (read in the
      // snapshot, so they match the dump), for a restore to say which of them the bucket lacks now.
      let mediaKeys = 0
      async function* keyLines() {
        for await (const key of mediaStorageKeys(withDb(ctx, tx))) {
          mediaKeys++
          yield Buffer.from(`${key}
`)
        }
      }
      if (options.mediaDriver === 's3') await store('mediaKeys', 'media-keys.txt.enc', keyLines())

      const made: BackupManifest = {
        format: BACKUP_FORMAT,
        id,
        reason,
        createdAt: startedAt.toISOString(),
        shadeVersion: SHADE_VERSION,
        postgresVersion: version!.server_version,
        migrations,
        files,
        tables,
        parts,
        media: { driver: options.mediaDriver, ...(options.mediaDriver === 's3' ? { keys: mediaKeys } : {}) }
      }
      // Encrypted like the parts: a reader of the bucket learns sizes and times, not table names or counts.
      async function* text() {
        yield Buffer.from(JSON.stringify(made))
      }
      await target.put(`${id}/manifest.json.enc`, encryptStream(text(), key), { contentType: 'application/octet-stream', ...(signal ? { signal } : {}) })
      return made
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })

    const finishedAt = now()
    const bytes = manifest.parts.reduce((total, part) => total + part.bytes, 0)
    if (record) await handle.transaction(async (tx) => {
      await tx.update(backupRuns).set({ outcome: 'ok', bytes, finishedAt }).where(eq(backupRuns.id, run!.id))
      await recordAudit(withDb(ctx, tx), ctx, { action: 'backups.run', targetType: 'backup', targetId: id, summary: `Took backup ${id}`, meta: { reason, bytes, parts: manifest.parts.map(part => part.name) } })
    })
    runsTotal.inc({ outcome: 'ok' })
    durationSeconds.set(undefined, (finishedAt.getTime() - startedAt.getTime()) / 1000)
    lastBytes.set(undefined, bytes)
    lastSuccess.set(undefined, finishedAt.getTime() / 1000)
    log.info(`backup ${id} stored: ${bytes} bytes`)

    // Only now, with a newer good backup in place, the older ones go. A failure here does not undo the backup.
    await applyRetention(options).catch((error: unknown) => log.error('could not apply the retention of backups', { error }))
    if (record) await handle.delete(backupRuns).where(lt(backupRuns.startedAt, new Date(finishedAt.getTime() - RUNS_KEPT_MS)))
    return manifest
  } catch (error) {
    runsTotal.inc({ outcome: 'failed' })
    const message = scrub(error instanceof Error ? error.message : 'The backup failed', ERROR_CHARS)
    if (record) await handle.update(backupRuns).set({ outcome: 'failed', error: message, finishedAt: now() }).where(eq(backupRuns.id, run!.id))
      .catch((cause: unknown) => log.error('could not record the failed backup', { error: cause }))
    log.error(`backup ${id} failed: ${message}`)
    throw error
  }
}

/**
 * Deletes the backups past retention (decision 0007 point 9.4), and the unfinished folders (no manifest) a day old or
 * older. A backup's manifest goes first, so one cut short by a failure is unfinished and the next run clears it.
 * Returns the ids deleted.
 */
export async function applyRetention(options: Pick<BackupOptions, 'target' | 'keep' | 'now' | 'signal'>): Promise<string[]> {
  const { target, keep, signal } = options
  const now = (options.now ?? (() => new Date()))()
  const folders = new Map<string, { keys: string[], finished: boolean }>()
  for (const object of await target.list(PREFIX, signal ? { signal } : {})) {
    const id = object.key.split('/')[0]!
    if (backupTime(id) === null) continue
    const folder = folders.get(id) ?? { keys: [], finished: false }
    folder.keys.push(object.key)
    if (object.key === `${id}/manifest.json.enc`) folder.finished = true
    folders.set(id, folder)
  }
  const good = [...folders].filter(([, folder]) => folder.finished).map(([id]) => ({ id, at: backupTime(id)! }))
  const kept = backupsToKeep(good, keep)
  const gone: string[] = []
  for (const [id, folder] of folders) {
    const unfinishedAndOld = !folder.finished && now.getTime() - backupTime(id)!.getTime() >= 24 * 3_600_000
    if (kept.has(id) || (!folder.finished && !unfinishedAndOld)) continue
    for (const objectKey of [...folder.keys.filter(name => name.endsWith('/manifest.json.enc')), ...folder.keys.filter(name => !name.endsWith('/manifest.json.enc'))]) await target.delete(objectKey)
    gone.push(id)
  }
  return gone
}
