import { and, eq, gt } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { conflict, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { SCHEDULE_LEASE_TTL_MS } from '../../../../kernel/schedules/scheduler.ts'
import { recordError } from '../../../errors/errors/server/index.ts'
import { announceJobs, defineQueue, enqueue, jobUnfinished } from '../../../../kernel/queue/queue.ts'
import { backupRuns } from './backup-runs.sql.ts'
import type { BackupEnvironment } from './settings.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * "Back up now" (decision 0007 point 9, step 3). The admin container has no worker and no backup engine running, so the button
 * writes a job; the worker's queue runs it, as the system, with reason `manual`. It takes the lease `backups.run` takes (the
 * scheduler's `schedule:backups.run`), so a manual backup and a scheduled one never run at once, on any worker.
 *
 * A queue's try is cut off after 55 seconds and a backup takes longer, so the job only starts the backup, holding the lease
 * until it ends, and finishes. The backup then records itself in `backup_runs` like any other, and a failure goes to the error
 * log. The job's retries are for a lease that is taken (a scheduled run is going): it tries again a little later.
 */

/** One manual backup waits at a time: the job's key. */
const JOB_KEY = 'manual'
/** A run still `running` after this long was cut off (as `runBackup` counts it). */
const RUNNING_STALE_MS = 24 * 3_600_000

/** Takes a backup as `reason: manual` on this worker (`backupSchedules` gives it the engine's settings). */
type ManualBackupRunner = (ctx: ServiceContext, signal: AbortSignal) => Promise<unknown>

let runner: ManualBackupRunner | null = null

/** Gives the queue's job the means to take a backup: the worker, where there is a target, sets it when it builds its schedules. */
export function provideManualBackup(run: ManualBackupRunner | null): void {
  runner = run
}

const failure = async (ctx: ServiceContext, error: unknown): Promise<void> => {
  await recordError(ctx, { source: 'job', scope: 'backups', error: new Error(`The backup asked for in the admin failed: ${error instanceof Error ? error.message : String(error)}`) }).catch(() => null)
}

const manualQueue = defineQueue<Record<string, never>>({
  name: 'backups.manual',
  concurrency: 1,
  // A scheduled backup may hold the lease for a while: the waits go 30 s, 1, 2, 4 and 8 minutes.
  retries: 5,
  backoffMs: 30_000,
  timeoutMs: 55_000,
  handle: async (ctx) => {
    if (!runner) throw new Error('This worker has no backup target (SHADE_BACKUP_URL)')
    if (!ctx.leases) throw new Error('The backup needs Redis for its lease')
    const stop = new AbortController()
    const lease = await ctx.leases.hold('schedule:backups.run', SCHEDULE_LEASE_TTL_MS, `manual-backup-${crypto.randomUUID()}`, stop.signal)
    if (!lease) throw new Error('A backup is running; this one waits for it')
    const signal = AbortSignal.any([lease.lost, stop.signal])
    // Not awaited: it outlives the job's try. `runBackup` has recorded and logged its failure; the error log gets it here.
    void runner(ctx, signal).catch(error => failure(ctx, error)).finally(() => stop.abort())
  },
  giveUp: (ctx, _data, error) => failure(ctx, error)
})

/** Whether a backup is running, or one is asked for and not started yet: the button waits for neither. */
export async function isBackupBusy(ctx: DataContext): Promise<boolean> {
  const handle = db(ctx)
  const [running] = await handle.select({ id: backupRuns.id }).from(backupRuns)
    .where(and(eq(backupRuns.kind, 'backup'), eq(backupRuns.outcome, 'running'), gt(backupRuns.startedAt, new Date(Date.now() - RUNNING_STALE_MS)))).limit(1)
  return !!running || await jobUnfinished(handle, manualQueue, JOB_KEY)
}

/**
 * Asks the worker for a backup now. Needs `settings.update` (admins); refused where no target is set and while a backup is
 * running or already asked for; audited. The backup itself is audited by the worker, as the system.
 */
export async function requestBackupNow(ctx: ServiceContext, environment: Pick<BackupEnvironment, 'enabled'>): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  if (!environment.enabled) throw validation({ key: 'backups.errors.notSetUp' }, 'Backups are not set up: there is no SHADE_BACKUP_URL')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // The same check as the card's: a double click is one job (the key), a run under way is a conflict.
    if (await isBackupBusy(inTx)) throw conflict({ key: 'backups.errors.busy' }, 'A backup is running or already asked for')
    await enqueue(tx, manualQueue, {}, { key: JOB_KEY })
    await recordAudit(inTx, ctx, { action: 'backups.request', targetType: 'backup', targetId: null, summary: 'Asked for a backup now', meta: { reason: 'manual' } })
  })
  announceJobs(ctx)
}
