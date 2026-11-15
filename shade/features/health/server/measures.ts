import type { Cache } from '../../../kernel/ports.ts'
import type { ScheduleRun } from '../../../kernel/schedules/scheduler.ts'

/*
 * What the features' health round (`feature-health.ts`) and the plugins' (`features/plugin-manager/server/health.ts`,
 * decision 0010 point 23) measure alike: how often they run, when errors and failed jobs count, how long a problem lasts
 * before the alert, and how a schedule's last run is kept.
 */

/** How often the worker measures every feature and every plugin (and calls each plugin's own `health` check). */
export const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000
/** This many errors in this hour and the hour before make a plugin or a feature unhealthy. */
export const PLUGIN_ERRORS_UNHEALTHY = 10
/** How far back jobs that gave up count (decision 0003 point 8): as long as finished jobs are kept. */
export const FAILED_JOBS_WINDOW_MS = 7 * 86_400_000
/** Unhealthy this long raises the `plugin-health` or `feature-health` alert. */
export const PLUGIN_UNHEALTHY_ALERT_MS = 10 * 60_000
/** How long a schedule's last run is remembered in Redis: a weekly schedule's shows between its runs. */
export const SCHEDULE_RUN_KEEP_MS = 8 * 86_400_000

export const scheduleRunKey = (schedule: string) => `schedule-run:${schedule}`

/**
 * Keeps how a schedule's run ended, for its plugin's or its feature's health: the scheduler's `onRun` on the worker.
 * Throws when Redis does not answer; the worker logs it.
 */
export async function recordScheduleRun(cache: Cache, schedule: string, run: ScheduleRun): Promise<void> {
  await cache.set(scheduleRunKey(schedule), run, SCHEDULE_RUN_KEEP_MS)
}
