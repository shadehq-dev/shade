import { withDb, type ServiceContext } from '../../../kernel/context.ts'
import type { Database } from '../../../kernel/db/index.ts'
import type { BackgroundSchedule } from '../../../kernel/plugins/loader.ts'
import { runBackup, type BackupOptions } from './backup.ts'
import { checkBackups } from './status.ts'

/** How often the check looks for a backup that did not come. */
export const BACKUPS_CHECK_EVERY_MS = 10 * 60_000

/**
 * The two schedules backups add to the worker (decision 0035 points 1 and 8), built only where there is a target:
 * `backups.run` at the cron (the site's time zone unless one is given), one run per due time across workers; and
 * `backups.check`, which raises the alert. Both work on the API's own pool, not the scheduler's transaction.
 */
export function backupSchedules(options: { db: Database, cron: string, timeZone?: string, backup: Omit<BackupOptions, 'db' | 'signal'>, startedAt?: Date }): BackgroundSchedule[] {
  const startedAt = options.startedAt ?? new Date()
  return [
    {
      name: 'backups.run',
      cron: options.cron,
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      run: async (ctx: ServiceContext, signal: AbortSignal): Promise<void> => {
        await runBackup(ctx, { ...options.backup, db: options.db, signal })
      }
    },
    {
      name: 'backups.check',
      intervalMs: BACKUPS_CHECK_EVERY_MS,
      run: async (ctx: ServiceContext): Promise<void> => {
        await checkBackups(withDb(ctx, options.db), startedAt)
      }
    }
  ]
}
