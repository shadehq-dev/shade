import type { Cache } from '../ports.ts'
import type { ScheduleRun } from '../schedules/scheduler.ts'

/*
 * What the modules' fault boundary (`fault-boundary.ts`) and the modules' health round
 * (`modules/packages/packages/server/health.ts`, decision 0013 point 19) measure alike: how often they run, when errors
 * and failed jobs count, how long a problem lasts before the alert, and how a schedule's last run is kept.
 */

/** How often the worker measures every module and every module (and calls each module's own `health` check). */
export const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000
/** This many errors in this hour and the hour before make a module or a module unhealthy. */
export const PLUGIN_ERRORS_UNHEALTHY = 10
/** How far back jobs that gave up count (decision 0007 point 8): as long as finished jobs are kept. */
export const FAILED_JOBS_WINDOW_MS = 7 * 86_400_000
/** Unhealthy this long raises the `module-health` or `module-health` alert. */
export const PLUGIN_UNHEALTHY_ALERT_MS = 10 * 60_000
/** How long a schedule's last run is remembered in Redis: a weekly schedule's shows between its runs. */
const SCHEDULE_RUN_KEEP_MS = 8 * 86_400_000

export const scheduleRunKey = (schedule: string) => `schedule-run:${schedule}`

/**
 * Keeps how a schedule's run ended, for its module's or its module's health: the scheduler's `onRun` on the worker.
 * Throws when Redis does not answer; the worker logs it.
 */
export async function recordScheduleRun(cache: Cache, schedule: string, run: ScheduleRun): Promise<void> {
  await cache.set(scheduleRunKey(schedule), run, SCHEDULE_RUN_KEEP_MS)
}
