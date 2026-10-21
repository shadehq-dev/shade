import type { ServiceContext } from '../context'
import type { Leases } from '../ports'
import type { CronSchedule } from './cron'

/*
 * The scheduler (decision 0010 points 16 and 17): runs core's and plugins' schedules on the worker container role, one
 * run per due time across workers, each run holding the schedule's lease. Replaces `startSchedules`' timers and
 * advisory locks (kernel/plugins/loader.ts) and keeps their behaviour: a tick is skipped while the previous run goes
 * on, plugins that are off skip, errors go to `onError`, a plugin's schedule runs as the plugin's own actor.
 *
 * Scaffold (plugin platform, Phase 3): the types and the class's signatures. `startSchedules` still runs every
 * schedule.
 */

/** A schedule the scheduler runs: by interval, or by cron in a time zone. */
export interface ScheduledWork {
  /** Prefixed with the plugin's name for a plugin's schedule (`commerce.release-reservations`). */
  name: string
  /** The plugin it belongs to; none for core's schedules. */
  plugin?: string
  /** Every `intervalMs`, or at the cron's due times. */
  timing: { intervalMs: number } | { cron: CronSchedule, timeZone: string }
  /** `signal` aborts when the schedule's lease is lost. */
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
}

export interface SchedulerOptions {
  leases: Leases
  /** A context per run: the system's for core's schedules; the scheduler makes a plugin's its own actor. */
  contextFactory: (name: string) => ServiceContext
  /** Whether a plugin is switched on (`isPluginOn`). */
  isPluginOn: (plugin: string) => boolean
  /** This worker's id. */
  holder: string
  onError: (name: string, error: unknown) => void
  clock?: { now(): number, setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }
}

/** A schedule's lease: 30 s, renewed every 10 s while the run goes on. */
export const SCHEDULE_LEASE_TTL_MS = 30_000

/** Runs schedules on their intervals and cron due times (the plugin platform design §4.8). */
export class Scheduler {
  readonly #options: SchedulerOptions

  constructor(options: SchedulerOptions) {
    this.#options = options
  }

  /** Starts running `schedules` until `stop`. */
  start(schedules: readonly ScheduledWork[]): void {
    void [this.#options, schedules]
    // TODO(Dimitri): Due-time dedupe, lease hold, skip while running, plugins off skip, `asPlugin` (today
    // `asPluginItself`), `onError`, abort on lost lease (plugin platform design §4.5, §4.8).
    throw new Error('Not built yet: Scheduler.start')
  }

  /** Stops every timer and aborts runs in progress (graceful shutdown). */
  async stop(): Promise<void> {
    // TODO(Dimitri): Due-time dedupe, lease hold, skip while running, plugins off skip, `asPlugin` (today
    // `asPluginItself`), `onError`, abort on lost lease (plugin platform design §4.5, §4.8).
    throw new Error('Not built yet: Scheduler.stop')
  }
}
