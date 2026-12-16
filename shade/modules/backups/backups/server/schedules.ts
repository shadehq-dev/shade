import { and, desc, eq } from 'drizzle-orm'
import { withDb, type ServiceContext } from '../../../../kernel/context.ts'
import type { Database } from '../../../../kernel/db/index.ts'
import type { BackgroundSchedule } from '../../../../kernel/modules/loader.ts'
import { nextRun, parseCron } from '../../../../kernel/schedules/cron.ts'
import type { BackupSettings } from '../shared/backups.ts'
import { backupRuns } from './backup-runs.sql.ts'
import { runBackup, type BackupOptions } from './backup.ts'
import { provideManualBackup } from './manual.ts'
import { runRehearsal, type RehearsalOptions } from './rehearsal.ts'
import { readBackupSettings } from './settings.ts'
import { backupStaleAfterMs, checkBackups } from './status.ts'
import { db } from './data.ts'

/** How often the check looks for a backup that did not come. */
export const BACKUPS_CHECK_EVERY_MS = 10 * 60_000
/** How often the worker looks whether a backup is due (the cron is the admin's to change, so it is read at each look). */
export const BACKUPS_DUE_EVERY_MS = 5 * 60_000
/** How often it looks whether a rehearsal is due, and how long between two. */
const REHEARSAL_DUE_EVERY_MS = 60 * 60_000
export const REHEARSAL_EVERY_MS = 7 * 86_400_000

/** How long after a failed backup the next try comes: the cron's next time may be a day or a week away. */
export const BACKUP_RETRY_AFTER_MS = 60 * 60_000

/** When the last run of a kind started, or null. */
async function lastStart(db: Database, kind: 'backup' | 'rehearsal'): Promise<Date | null> {
  const [row] = await db.select({ at: backupRuns.startedAt }).from(backupRuns).where(eq(backupRuns.kind, kind)).orderBy(desc(backupRuns.startedAt)).limit(1)
  return row?.at ?? null
}

/** Whether the cron has a due time after `reference` that is now past. Several missed run once (the latest). */
export function isBackupDue(cron: string, timeZone: string, reference: Date, now: Date): boolean {
  return nextRun(parseCron(cron), timeZone, reference).getTime() <= now.getTime()
}

export interface BackupScheduleOptions {
  db: Database
  /** Where backups start from; an admin's saved settings replace them. */
  defaults: BackupSettings
  /** The time zone the cron is read in: the site's, or the one the operator set. */
  timeZone: () => Promise<string>
  backup: Omit<BackupOptions, 'db' | 'signal' | 'keep'>
  /** Without it, no rehearsal runs (the operator gave no scratch database). */
  rehearsal?: Omit<RehearsalOptions, 'db' | 'signal'>
  startedAt?: Date
}

/**
 * What backups add to the worker (decision 0007 points 9.1, 9.7 and 9.8), built only where there is a target:
 * - `backups.run`: every 5 minutes it looks whether the cron's time came since the last backup began (or since the worker
 *   started) and takes one then, as the system, with the retention saved by an admin. One look at a time across workers
 *   (the scheduler's lease). Why a look and not a cron schedule: an admin changes the cron in the admin, and the worker
 *   reads it again at each look.
 * - `backups.rehearse` (with a scratch database): every hour it looks whether a week passed since the last rehearsal and
 *   rehearses then.
 * - `backups.check`: raises the alert.
 * It also gives the queue's `backups.manual` job the means to take a backup (`provideManualBackup`).
 * All work on the API's own pool, not the scheduler's transaction.
 */
export function backupSchedules(options: BackupScheduleOptions): BackgroundSchedule[] {
  const startedAt = options.startedAt ?? new Date()
  const schedules: BackgroundSchedule[] = [
    {
      name: 'backups.run',
      intervalMs: BACKUPS_DUE_EVERY_MS,
      run: async (ctx: ServiceContext, signal: AbortSignal): Promise<void> => {
        const settings = await readBackupSettings(options, options.defaults)
        const now = new Date()
        let reference = await lastStart(db(options), 'backup') ?? startedAt
        // A failed backup is tried again an hour later (not before, and not at the next cron time): the time to count from is the last good one.
        const [latest] = await db(options).select({ outcome: backupRuns.outcome }).from(backupRuns).where(eq(backupRuns.kind, 'backup')).orderBy(desc(backupRuns.startedAt)).limit(1)
        if (latest?.outcome === 'failed') {
          if (now.getTime() - reference.getTime() < BACKUP_RETRY_AFTER_MS) return
          const [good] = await db(options).select({ at: backupRuns.startedAt }).from(backupRuns).where(and(eq(backupRuns.kind, 'backup'), eq(backupRuns.outcome, 'ok'))).orderBy(desc(backupRuns.startedAt)).limit(1)
          reference = good?.at ?? startedAt
        }
        if (!isBackupDue(settings.cron, await options.timeZone(), reference, now)) return
        await runBackup(ctx, { ...options.backup, keep: settings.keep, db: db(options), signal })
      }
    },
    {
      name: 'backups.check',
      intervalMs: BACKUPS_CHECK_EVERY_MS,
      run: async (ctx: ServiceContext): Promise<void> => {
        const settings = await readBackupSettings(options, options.defaults)
        await checkBackups(withDb(ctx, db(options)), startedAt, new Date(), backupStaleAfterMs(settings.cron))
      }
    }
  ]
  // The admin's "Back up now" (`manual.ts`): a queued job on this worker takes the backup the same way, with the retention saved at that moment.
  provideManualBackup(async (ctx, signal) => runBackup(ctx, { ...options.backup, keep: (await readBackupSettings(options, options.defaults)).keep, db: db(options), signal, reason: 'manual', note: 'manual' }))
  const rehearsal = options.rehearsal
  if (rehearsal) {
    schedules.push({
      name: 'backups.rehearse',
      intervalMs: REHEARSAL_DUE_EVERY_MS,
      run: async (ctx: ServiceContext, signal: AbortSignal): Promise<void> => {
        const last = await lastStart(db(options), 'rehearsal')
        if (last && Date.now() - last.getTime() < REHEARSAL_EVERY_MS) return
        await runRehearsal(ctx, { ...rehearsal, db: db(options), signal })
      }
    })
  }
  return schedules
}
