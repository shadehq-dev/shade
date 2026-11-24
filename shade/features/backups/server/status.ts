import { and, desc, eq, isNotNull, ne } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { raiseAlert } from '../../errors/server/index.ts'
// The backups rule it raises, registered wherever it can be raised.
import './alerts.ts'
import { BACKUP_STALE_HOURS, type BackupRunView, type BackupStatus } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'

/*
 * How backups are doing (decision 0003 point 9.8): what the admin shows beside the background work's status, and the
 * `backups` alert. Both read `backup_runs`.
 */

type Kind = 'backup' | 'rehearsal'

async function lastRun(db: DbOrTx, kind: Kind, onlyGood: boolean): Promise<BackupRunView | null> {
  const [row] = await db.select().from(backupRuns)
    .where(and(eq(backupRuns.kind, kind), onlyGood ? eq(backupRuns.outcome, 'ok') : and(ne(backupRuns.outcome, 'running'), isNotNull(backupRuns.finishedAt))))
    .orderBy(desc(backupRuns.finishedAt)).limit(1)
  return row
    ? { at: row.finishedAt!.toISOString(), outcome: row.outcome === 'ok' ? 'ok' : 'failed', backupId: row.backupId, bytes: row.bytes, error: row.error }
    : null
}

/** When the last backup and rehearsal ended and how, and the last good of each. Needs `errors.read` (admins). `enabled`: the instance has a target. */
export async function getBackupStatus(ctx: ServiceContext, enabled: boolean): Promise<BackupStatus> {
  assertCan(ctx.actor, 'errors.read')
  return readBackupStatus(ctx.db, enabled)
}

/** `getBackupStatus` without its check, for a caller that checked already (the System status page, decision 0019 point 11.8). */
export async function readBackupStatus(db: DbOrTx, enabled: boolean): Promise<BackupStatus> {
  const [lastBackup, lastGoodBackup, lastRehearsal, lastGoodRehearsal] = await Promise.all([
    lastRun(db, 'backup', false), lastRun(db, 'backup', true), lastRun(db, 'rehearsal', false), lastRun(db, 'rehearsal', true)
  ])
  return { enabled, lastBackup, lastGoodBackupAt: lastGoodBackup?.at ?? null, lastRehearsal, lastGoodRehearsalAt: lastGoodRehearsal?.at ?? null }
}

/** A failed rehearsal raises the alert once: only while it is this recent (two checks), so the week until the next one is not a week of emails. */
const REHEARSAL_FAILURE_WINDOW_MS = 20 * 60_000

/**
 * Raises the `backups` alert (decision 0003 point 9.8) when no good backup is younger than 26 hours, or when a restore
 * rehearsal has just failed. With no backup yet, the clock starts at the first attempt, or at `since` (when the worker
 * started) when there was none: a schedule that never runs is caught too. Throttled, audited and emailed as every alert.
 * Needs `errors.read` (the system). Returns whether a new alert was raised.
 */
export async function checkBackups(ctx: ServiceContext, since: Date, now = new Date()): Promise<boolean> {
  const items: string[] = []
  const good = await lastRun(ctx.db, 'backup', true)
  const [first] = await ctx.db.select({ at: backupRuns.startedAt }).from(backupRuns).where(eq(backupRuns.kind, 'backup')).orderBy(backupRuns.startedAt).limit(1)
  const reference = good ? new Date(good.at) : first ? new Date(Math.min(first.at.getTime(), since.getTime())) : since
  if (now.getTime() - reference.getTime() > BACKUP_STALE_HOURS * 3_600_000) {
    const last = await lastRun(ctx.db, 'backup', false)
    items.push(good ? `No backup succeeded in the last ${BACKUP_STALE_HOURS} hours.` : `No backup has succeeded yet, ${BACKUP_STALE_HOURS} hours after backups were switched on.`)
    if (last?.outcome === 'failed' && last.error) items.push(`The last attempt failed: ${last.error}`)
  }
  const rehearsal = await lastRun(ctx.db, 'rehearsal', false)
  if (rehearsal?.outcome === 'failed' && now.getTime() - new Date(rehearsal.at).getTime() <= REHEARSAL_FAILURE_WINDOW_MS) {
    items.push(`The restore rehearsal of ${rehearsal.backupId ?? 'the latest backup'} failed${rehearsal.error ? `: ${rehearsal.error}` : '.'}`)
  }
  if (!items.length) return false
  return raiseAlert(ctx, 'backups', { count: items.length, items, actorIds: [] }, now)
}
