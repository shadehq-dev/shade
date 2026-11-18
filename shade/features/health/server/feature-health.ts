import type { ScheduleRun } from '../../../kernel/schedules/scheduler.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { isOptionalFeature, knownFeatures } from '../../../kernel/features.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import type { BackgroundSchedule } from '../../../kernel/plugins/loader.ts'
import type { Cache } from '../../../kernel/ports.ts'
import { featureErrorHours, raiseAlert } from '../../errors/server/index.ts'
// The feature-health rule it raises, registered wherever it can be raised.
import './alerts.ts'
import { failedJobsOfFeature } from '../../queue/server/index.ts'
import { featureSwitchRows, pauseFeature, type FeatureSwitchRow } from '../../settings/server/index.ts'
import type { FeatureProblem } from '../../settings/shared/index.ts'
import type { FeatureHealth } from '../shared/health.ts'
import { FAILED_JOBS_WINDOW_MS, HEALTH_CHECK_INTERVAL_MS, PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, scheduleRunKey } from './measures.ts'

/*
 * Each core feature's health and fault boundary (decision 0004, point 20.6), measured as a plugin's is
 * (`features/plugin-manager/server/health.ts`, decision 0010 point 23, with the same `measures.ts`), from what SHADE
 * already records:
 * - its schedules (`BackgroundSchedule.feature`): a failed last run (kept in Redis by the worker's scheduler);
 * - its queued jobs (`QueueSettings.feature`): any that gave up after all their tries in the last 7 days
 *   (`queue_outbox.outcome`), and the errors a failed try recorded;
 * - the errors SHADE recorded for them in this hour and the hour before (`error_log.feature`, set by the worker's capture
 *   points): 10 or more.
 * What happened before an admin's last resume is not counted again (`feature_switches.resumed_at`): the schedule's last
 * run must be later, the jobs must have finished later, and the errors count from the next full hour.
 * Errors of a feature's routes are not counted (anyone can send a request that fails), and the listeners of core events
 * report to their caller, so neither pauses a feature.
 *
 * Who pauses: the worker's round (`featureHealthSchedule`, every 5 minutes, one worker per due time on the scheduler's
 * lease), as the system; `pauseFeature` takes the advisory lock and does nothing twice, so two workers could not pause it
 * twice either. An optional feature with a problem is paused and stays paused (no flapping) until an admin resumes it. A
 * required feature is never paused: it is listed with its problems, and the `feature-health` alert names it after 10
 * minutes, once per stretch, as a plugin's is.
 */

const unhealthyKey = (feature: string) => `feature-unhealthy:${feature}`
const HOUR_MS = 60 * 60_000
const hourOf = (date: Date) => new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS)

/** The schedules the health needs to know: their names, and the feature each belongs to. */
export type FeatureSchedules = readonly Pick<BackgroundSchedule, 'name' | 'feature'>[]

/** Measures every feature at once: one query for the errors of all, one for each feature that has queues. */
async function measureAll(db: DbOrTx, cache: Cache | undefined, schedules: FeatureSchedules, now: Date): Promise<FeatureHealth[]> {
  const rows = new Map((await featureSwitchRows(db)).map(row => [row.name, row]))
  const errorHours = await featureErrorHours(db, new Date(hourOf(now).getTime() - HOUR_MS))
  const measure = async (feature: string): Promise<FeatureHealth> => {
    const row: FeatureSwitchRow | undefined = rows.get(feature)
    const optional = isOptionalFeature(feature)
    const resumedAt = row?.resumedAt ?? null
    // From the last resume on (the next full hour for the errors, which the log counts per hour); else the usual windows.
    const errorsFrom = Math.max(hourOf(now).getTime() - HOUR_MS, resumedAt ? hourOf(resumedAt).getTime() + HOUR_MS : 0)
    const jobsFrom = Math.max(now.getTime() - FAILED_JOBS_WINDOW_MS, resumedAt?.getTime() ?? 0)
    const runs = await Promise.all(schedules.filter(schedule => schedule.feature === feature).map(async (schedule) => {
      const run = await cache?.get<ScheduleRun>(scheduleRunKey(schedule.name)).catch(() => null)
      return { schedule: schedule.name, lastRun: run ? { ok: run.ok, ...(run.waited ? { waited: true as const } : {}), at: new Date(run.at).toISOString() } : null }
    }))
    const errors = errorHours.filter(entry => entry.feature === feature && entry.hour.getTime() >= errorsFrom).reduce((sum, entry) => sum + entry.count, 0)
    const failedJobs = await failedJobsOfFeature(db, feature, new Date(jobsFrom))
    const problems: FeatureProblem[] = [
      ...runs.flatMap(run => (run.lastRun && !run.lastRun.ok && (!resumedAt || new Date(run.lastRun.at) > resumedAt) ? [{ kind: 'schedule' as const, schedule: run.schedule }] : [])),
      ...(errors >= PLUGIN_ERRORS_UNHEALTHY ? [{ kind: 'errors' as const, count: errors }] : []),
      ...(failedJobs ? [{ kind: 'jobs' as const, count: failedJobs }] : [])
    ]
    const enabled = row?.enabled ?? true
    const paused = optional && enabled && !!row?.pausedAt
    return {
      feature,
      optional,
      state: !enabled ? 'off' : paused ? 'paused' : 'on',
      healthy: !enabled || (!paused && !problems.length),
      problems,
      measured: { schedules: runs, errors, failedJobs },
      pausedAt: paused ? row?.pausedAt?.toISOString() ?? null : null,
      pausedReason: paused ? row?.pausedReason ?? [] : []
    }
  }
  return Promise.all(knownFeatures().map(measure))
}

/**
 * Every core feature's health (`plugins.read`, as the plugins' is), in the order the features are registered. `schedules`
 * are core's and the plugins' schedules as the worker runs them, for the ones tagged with a feature.
 */
export async function listFeatureHealth(ctx: ServiceContext, schedules: FeatureSchedules, now = new Date()): Promise<FeatureHealth[]> {
  assertCan(ctx.actor, 'plugins.read')
  return measureAll(ctx.db, ctx.cache, schedules, now)
}

/** What a round of the features' health needs from the worker. */
export interface FeatureHealthHost {
  /** The API's own pool. */
  db: DbOrTx
  cache?: Cache
  /** The schedules as the worker runs them (the ones tagged with a feature are counted). */
  schedules: () => FeatureSchedules
  /** The system's context: it pauses and raises the alert. */
  system: ServiceContext
}

/** A problem in the alert's words (English, as alerts are stored), plain enough for an admin who is not a developer. */
function problemLine(problem: FeatureProblem): string {
  switch (problem.kind) {
    case 'schedule': return `its task ${problem.schedule}, which runs at set times, failed the last time`
    case 'errors': return `${problem.count} errors in its tasks and jobs in the last two hours (see Errors)`
    case 'jobs': return `${problem.count} job${problem.count === 1 ? '' : 's'} that gave up after all ${problem.count === 1 ? 'its' : 'their'} tries this week (see Errors)`
  }
}

/**
 * One round on the worker: measures every feature that is on, pauses each optional one with a problem (audited, and the
 * other containers hear it), and raises the `feature-health` alert for the features paused in this round and for the
 * required ones that have had a problem for 10 minutes (once per stretch, kept in Redis). Returns the features the alert
 * was raised for.
 */
export async function runFeatureHealth(host: FeatureHealthHost, now = new Date()): Promise<string[]> {
  const alerts: { feature: string, line: string }[] = []
  for (const health of await measureAll(host.db, host.cache, host.schedules(), now)) {
    if (health.state !== 'on') {
      await host.cache?.delete(unhealthyKey(health.feature))
      continue
    }
    if (health.optional) {
      if (health.problems.length && await pauseFeature(host.system, health.feature, health.problems)) {
        alerts.push({ feature: health.feature, line: `The ${health.feature} feature was paused: ${health.problems.map(problemLine).join('; ')}. Its background work has stopped and its addresses answer "try again later". Resume it under Settings, Features, once the cause is fixed.` })
      }
      continue
    }
    if (!host.cache) continue
    if (!health.problems.length) {
      await host.cache.delete(unhealthyKey(health.feature))
      continue
    }
    const stretch = await host.cache.get<{ since: number, alerted: boolean }>(unhealthyKey(health.feature)) ?? { since: now.getTime(), alerted: false }
    if (!stretch.alerted && now.getTime() - stretch.since >= PLUGIN_UNHEALTHY_ALERT_MS) {
      alerts.push({ feature: health.feature, line: `The ${health.feature} feature has needed attention for ${Math.floor((now.getTime() - stretch.since) / 60_000)} minutes: ${health.problems.map(problemLine).join('; ')}. SHADE needs it, so it keeps running; if it lasts, contact the person who looks after this instance.` })
      stretch.alerted = true
    }
    await host.cache.set(unhealthyKey(health.feature), stretch, 3 * HEALTH_CHECK_INTERVAL_MS)
  }
  if (alerts.length) await raiseAlert(host.system, 'feature-health', { count: alerts.length, items: alerts.map(alert => alert.line), actorIds: [] }, now)
  return alerts.map(alert => alert.feature)
}

/** The round as a schedule: every 5 minutes on the worker container role, with core's other schedules, on one worker at a time. */
export function featureHealthSchedule(host: FeatureHealthHost): BackgroundSchedule {
  return {
    name: 'features.health',
    intervalMs: HEALTH_CHECK_INTERVAL_MS,
    run: async (): Promise<void> => {
      await runFeatureHealth(host)
    }
  }
}
