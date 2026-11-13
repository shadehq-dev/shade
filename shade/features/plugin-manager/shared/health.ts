/*
 * Each plugin's health as the Plugins page shows it (decision 0010 point 23; plugin platform design §5 item 4): what
 * SHADE measured beside the plugin's own check, from `GET /api/plugins/health`. Browser-safe.
 */
import * as z from 'zod'
import type { FeatureProblem, FeatureState } from '../../settings/shared/index.ts'

/** Why SHADE counts a plugin as unhealthy; the admin shows each in its own words. */
export type HealthProblem
  = | { kind: 'process', process: string, status: 'failed' | 'backoff' }
    | { kind: 'schedule', schedule: string }
    | { kind: 'errors', count: number }
    | { kind: 'deliveries', count: number }
    | { kind: 'webhooks', count: number }
    | { kind: 'jobs', count: number }
    | { kind: 'own-check', outcome: HealthCheckOutcome }

/** How the plugin's own check last ended. */
export type HealthCheckOutcome = 'answered' | 'timeout' | 'failed'

/** One plugin's health. */
export interface PluginHealth {
  plugin: string
  /** False when anything below is a problem: what SHADE measured, or the plugin's own check. */
  healthy: boolean
  problems: HealthProblem[]
  /** What SHADE measured. */
  measured: {
    /** Its processes on the current workers. */
    processes: { process: string, status: string, restarts: number, healthy: boolean }[]
    /** Its schedules, with how their last run on any worker ended; `null` before one ran (or Redis forgot it). */
    schedules: { schedule: string, lastRun: { ok: boolean, waited?: true, at: string } | null }[]
    /** Errors SHADE recorded for it in this hour and the hour before (its routes, hooks, schedules, processes, sandbox). */
    errors: number
    /** Form submissions it was not given after all their tries, waiting for Send again. */
    failedDeliveries: number
    /** Its webhook events that did not get through after all their tries, waiting for Send again. */
    failedWebhooks: number
    /** Its jobs that gave up after all their tries in the last 7 days (decision 0003 point 8). */
    failedJobs: number
  }
  /** Its own check's last answer; `null` when it has none, or it has not run yet. */
  own: { ok: boolean, outcome: HealthCheckOutcome, note: string | null, checkedAt: string } | null
  /** Whether the plugin has a `health` check at all. */
  hasCheck: boolean
}

/*
 * Each core feature's health, beside the plugins' (decision 0004, point 20.6): from `GET /api/features/health`. Measured the
 * same way as a plugin's, from the feature's schedules, queued jobs and the errors SHADE recorded for them.
 */

/** One core feature's health. */
export interface FeatureHealth {
  feature: string
  /** Only an optional feature is paused; a required one is reported. */
  optional: boolean
  /** `paused` after repeated failures, until an admin resumes it (Settings, Features); `off` when an admin switched it off. */
  state: FeatureState
  /** False while it is paused, or on with a problem. A feature that is off is not measured as failing. */
  healthy: boolean
  /** What is failing now (counted from the last resume); for a paused feature, what it was paused for is in `pausedReason`. */
  problems: FeatureProblem[]
  measured: {
    /** Its schedules, with how their last run on any worker ended; `null` before one ran (or Redis forgot it). */
    schedules: { schedule: string, lastRun: { ok: boolean, waited?: true, at: string } | null }[]
    /** Errors SHADE recorded for its schedules and jobs in this hour and the hour before. */
    errors: number
    /** Its queued jobs that gave up after all their tries in the last 7 days. */
    failedJobs: number
  }
  pausedAt: string | null
  pausedReason: FeatureProblem[]
}

/**
 * An outside service SHADE has stopped calling for a while (decision 0019 point 13.10): a breaker that is not closed. The
 * owner is a core feature (`payments`, `email`…) or `plugin:<name>`; the last failure a status or a reason only.
 */
export interface OutsideService {
  key: string
  owner: string
  host: string
  state: 'open' | 'half-open'
  since: string
  /** Open: when the next call may try; half-open: when the try under way gives up its turn. */
  retryAt: string
  lastFailure: string | null
}

/** `POST /api/outside-services/retry`: "Try now" for one breaker. */
export const RetryOutsideServiceInput = z.strictObject({ key: z.string().min(3).max(300) })
export type RetryOutsideServiceInput = z.infer<typeof RetryOutsideServiceInput>
