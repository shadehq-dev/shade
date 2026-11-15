/*
 * The health feature's shapes (decision 0004 point 20.6, decision 0019 point 13.10), browser-safe: each core feature's
 * health and the outside services SHADE stopped calling for a while, on the Plugins page beside the plugins' health.
 */
import * as z from 'zod'
import type { FeatureProblem, FeatureState } from '../../settings/shared/index.ts'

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
