import { eq, sql } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Database } from '../../../../kernel/db/index.ts'
import { log } from '../../../../kernel/log.ts'
import { metrics } from '../../../../kernel/metrics.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { scrub } from '../../../../kernel/scrub.ts'
import type { BackupManifest } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'
import { emptyDatabase, isDatabaseEmpty, listBackups, restoreBackup, verifyRestored, type RestoreSource, type RestoredChecks, type RestoreSinks } from './restore.ts'
import { withDb } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The restore rehearsal (decision 0007 point 9.7): the latest good backup restored into a scratch database the operator
 * provides, and checked: the manifest's hashes (every part is read through before anything is restored), the migrations it
 * lists, each table's rows and a sample of private files read back with the hash they were stored with. Then the scratch
 * database is emptied again. Nothing in it is served, and nothing ever touches the live database but the record of the run.
 */

const rehearsalsTotal = metrics.counter({
  name: 'shade_backup_rehearsals_total',
  help: 'Restore rehearsals started on this worker by outcome: ok or failed.',
  labels: { outcome: ['ok', 'failed'] }
})
const lastRehearsal = metrics.gauge({
  name: 'shade_backup_last_rehearsal_success_timestamp_seconds',
  help: 'When the last good restore rehearsal on this worker finished (Unix time); 0 before the first.'
})

const ERROR_CHARS = 500

/**
 * The mark a rehearsal leaves in the scratch database before it restores: an empty schema (no table, so the restored
 * copy is compared as it is). Found by a later rehearsal in a database that is not empty, it says the copy is a
 * rehearsal's own, left by one that was cut off (the worker killed while it restored): that one empties it first
 * rather than refusing every week, and the copy of the instance's data never stays there (review F3).
 */
const MARK = 'shade_rehearsal'

async function marked(scratch: Database): Promise<boolean> {
  return (await scratch.execute(sql`select 1 from pg_namespace where nspname = ${MARK}`)).length > 0
}

export interface RehearsalOptions {
  /** The API's own pool: the record of the run. */
  db: Database
  /** The scratch database's connection. It must be a database of its own, empty. */
  scratch: Database
  source: RestoreSource
  /** Restores the database part into the scratch database (`pg_restore`, in the API). */
  restoreDatabase: RestoreSinks['database']
  migrations: RestoredChecks['migrations']
  now?: () => Date
  signal?: AbortSignal
}

/**
 * Rehearses the restore of the newest backup that opens. Returns what it checked, or null when the target holds no
 * backup yet (nothing to rehearse, nothing recorded). A failure is recorded, logged and thrown. Needs `settings.update`
 * (the system runs it).
 */
export async function runRehearsal(ctx: ServiceContext, options: RehearsalOptions): Promise<{ backupId: string, tables: number } | null> {
  assertCan(ctx.actor, 'settings.update')
  const { scratch, source, signal } = options
  const handle = db(options)
  const now = options.now ?? (() => new Date())
  const newest = (await listBackups(source, signal)).find(backup => backup.manifest)
  if (!newest?.manifest) return null
  const manifest: BackupManifest = newest.manifest

  const [run] = await handle.insert(backupRuns).values({ kind: 'rehearsal', backupId: manifest.id, startedAt: now() }).returning({ id: backupRuns.id })
  // Never emptied unless it was empty when the rehearsal began: what is in it is not ours.
  let owned = false
  try {
    if (!await isDatabaseEmpty(withDb(ctx, scratch))) {
      if (!await marked(scratch)) throw new Error('The scratch database for restore rehearsals is not empty: it must be a database of its own, and SHADE empties it only after it filled it')
      log.warn('the scratch database still held what a rehearsal cut off midway restored: emptied before this one')
      await emptyDatabase(withDb(ctx, scratch))
    }
    owned = true
    await scratch.execute(sql`create schema if not exists ${sql.identifier(MARK)}`)
    await restoreBackup(source, manifest.id, { database: options.restoreDatabase }, signal)
    const { problems, tables } = await verifyRestored(withDb(ctx, scratch), manifest, { migrations: options.migrations })
    if (problems.length) throw new Error(`The restored database does not match the backup: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? `; and ${problems.length - 5} more` : ''}`)
    await handle.transaction(async (tx) => {
      await tx.update(backupRuns).set({ outcome: 'ok', tables, finishedAt: now() }).where(eq(backupRuns.id, run!.id))
      await recordAudit(withDb(ctx, tx), ctx, { action: 'backups.rehearse', targetType: 'backup', targetId: manifest.id, summary: `Restored backup ${manifest.id} into the scratch database and checked it`, meta: { tables, files: manifest.files.length } })
    })
    rehearsalsTotal.inc({ outcome: 'ok' })
    lastRehearsal.set(undefined, now().getTime() / 1000)
    log.info(`restore rehearsal of ${manifest.id} passed: ${tables} tables`)
    return { backupId: manifest.id, tables }
  } catch (error) {
    rehearsalsTotal.inc({ outcome: 'failed' })
    const message = scrub(error instanceof Error ? error.message : 'The rehearsal failed', ERROR_CHARS)
    await handle.update(backupRuns).set({ outcome: 'failed', error: message, finishedAt: now() }).where(eq(backupRuns.id, run!.id))
      .catch((cause: unknown) => log.error('could not record the failed rehearsal', { error: cause }))
    log.error(`restore rehearsal of ${manifest.id} failed: ${message}`)
    throw error
  } finally {
    if (owned) await emptyDatabase(withDb(ctx, scratch)).catch((cause: unknown) => log.error('could not empty the scratch database after the rehearsal', { error: cause }))
  }
}
