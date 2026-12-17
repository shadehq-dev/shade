/*
 * Each module's health as the Modules page shows it (decision 0013 point 19; module platform design §5 item 4): what
 * SHADE measured beside the module's own check, from `GET /api/packages/health`. Browser-safe.
 */

/** Why SHADE counts a module as unhealthy; the admin shows each in its own words. */
export type HealthProblem
  = | { kind: 'process', process: string, status: 'failed' | 'backoff' }
    | { kind: 'schedule', schedule: string }
    | { kind: 'errors', count: number }
    | { kind: 'webhooks', count: number }
    | { kind: 'jobs', count: number }
    | { kind: 'own-check', outcome: HealthCheckOutcome }

/** How the module's own check last ended. */
export type HealthCheckOutcome = 'answered' | 'timeout' | 'failed'

/** One module's health. */
export interface InstalledModuleHealth {
  plugin: string
  /** False when anything below is a problem: what SHADE measured, or the module's own check. */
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
    /** Warnings SHADE recorded for it in the same two hours: shown apart, never a problem (decision 0018 point 2). */
    warnings: number
    /** Its webhook events that did not get through after all their tries, waiting for Send again. */
    failedWebhooks: number
    /** Its jobs that gave up after all their tries in the last 7 days (decision 0007 point 8). */
    failedJobs: number
  }
  /** Its own check's last answer; `null` when it has none, or it has not run yet. */
  own: { ok: boolean, outcome: HealthCheckOutcome, note: string | null, checkedAt: string } | null
  /** Whether the module has a `health` check at all. */
  hasCheck: boolean
}
