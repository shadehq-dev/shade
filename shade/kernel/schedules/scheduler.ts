import { openBreakerIn } from '../breaker.ts'
import { asPlugin, inTransaction, openStep, type ServiceContext } from '../context.ts'
import { isPartOn } from '../module-switch.ts'
import { isMaintenanceOn } from '../maintenance.ts'
import { metrics } from '../metrics.ts'
import { span } from '../trace.ts'
import { newRequestId, runWithRequestId, withRequestId } from '../log-context.ts'
import type { Leases } from '../ports.ts'
import { systemClock, type CoordinationClock } from '../coordination/leases.ts'
import { nextRun, timeZoneProblem, type CronSchedule } from './cron.ts'

/*
 * The scheduler (decision 0013 points 12 and 13; plugin platform design §4.5, §4.8): runs core's and plugins' schedules
 * on the worker container role (and `all`), one run per due time across workers, each run holding the schedule's
 * lease. It replaced `startSchedules`' timers and advisory locks (kernel/plugins/loader.ts) and keeps their behaviour:
 * a due time is skipped while the previous run goes on, plugins that are off skip (and so do schedules of a core feature
 * an admin switched off, decision 0003 point 20.5), errors go to `onError`, a plugin's schedule runs as the plugin's own
 * actor, and a run is one transaction.
 *
 * - Due times are the multiples of a schedule's interval since the epoch (`dueTime`), the same on every worker. Each
 *   due time takes `once:schedule:<name>:<due>` (SET NX PX), so one worker runs it; the others skip it.
 * - The run then holds the lease `schedule:<name>` (30 s, renewed every 10 s). A lease still held by the previous run
 *   (here or on another worker) skips this due time.
 * - A lost lease aborts the run's `signal` and rolls its transaction back: it is checked before the run commits, so
 *   a run that lost its lease never commits after another worker took over (decision 0007's threat model).
 * - Missed due times (the worker was down, or busy) are not caught up: the next due time runs.
 * - A cron schedule (decision 0013 point 13; design §4.8, §7.1 item 7) is due at the times `nextRun` (cron.ts, croner
 *   11.0.0) works out in its time zone, or in the instance's (`timeZone`, the site setting) when it names none. Every
 *   worker works out the same times, so the due-time marks, the lease, the skip while running and the abort are the
 *   interval schedules'. Its timer wakes at least once a minute and works the next due time out again from where it
 *   last looked: a change of the instance's time zone applies from the next due time on, and a far due time (a yearly
 *   schedule) never overflows a timer. Several due times missed at once run once, the latest.
 * - Schedules come and go while it runs (`start` again, `remove`): untrusted plugins are installed, switched and
 *   removed without a restart (decision 0011 point 20). A schedule removed sets no new timer, and its run in progress
 *   here is called off: its signal aborts, its transaction rolls back, and it is neither an error nor a run.
 */

/** A schedule the scheduler runs: by interval, or by cron in a time zone. */
/**
 * How a schedule's run ended: `ok` unless it failed. `waited`: it met an outside service's open breaker (decision 0018 point 13
 * point 8), which is no failure.
 */
export interface ScheduleRun {
  ok: boolean
  waited?: true
  at: number
}

export interface ScheduledWork {
  /** Prefixed with the plugin's name for a plugin's schedule (`commerce.release-reservations`). */
  name: string
  /** The plugin it belongs to; none for core's schedules. */
  plugin?: string | undefined
  /** The core feature it belongs to; its due times are skipped while that feature is switched off (decision 0003 point 20.5). */
  feature?: string | undefined
  /**
   * Every `intervalMs`, or at the cron's due times in `timeZone` (IANA); in the instance's time zone
   * (`SchedulerOptions.timeZone`) when it names none.
   */
  timing: { intervalMs: number } | { cron: CronSchedule, timeZone?: string | undefined }
  /** `signal` aborts when the schedule's lease is lost, or when the worker stops and the run did not end in time. */
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
}

export interface SchedulerOptions {
  leases: Leases
  /** A context per run: the system's for core's schedules; the scheduler makes a plugin's its own actor. */
  contextFactory: (name: string) => ServiceContext
  /** Whether a plugin is switched on (`isPluginOn`). */
  isPluginOn: (plugin: string) => boolean
  /** This worker's id: the lease's holder. */
  holder: string
  onError: (name: string, error: unknown) => void
  /**
   * Called after each run on this worker, with whether it committed (a plugin's health, decision 0013 point 19). A
   * due time skipped, or a run cut short because the worker stopped, is no run. Must not throw.
   */
  onRun?: (name: string, run: ScheduleRun) => void
  /** The timers' clock (tests: `manualClock`); the leases' renewals run on the leases' own clock. */
  clock?: CoordinationClock
  /**
   * The instance's time zone (the site setting `timeZone`), for cron schedules that name none; read each time such a
   * schedule's next due time is worked out. Default UTC.
   */
  timeZone?: () => string | Promise<string>
  /** How long `stop` lets runs in progress finish before it aborts them (default 30 s, inside the 40 s stop grace). */
  stopWaitMs?: number
}

/** A schedule by interval. */
type IntervalWork = ScheduledWork & { timing: { intervalMs: number } }
/** A schedule by cron. */
type CronWork = ScheduledWork & { timing: { cron: CronSchedule, timeZone?: string | undefined } }

/** How often a cron schedule's timer wakes at least, to work its next due time out again. */
export const CRON_RECHECK_MS = 60_000

/** A schedule's lease: 30 s, renewed every 10 s while the run goes on. */
export const SCHEDULE_LEASE_TTL_MS = 30_000
/** How long `stop` waits for runs in progress before it aborts them. */
export const SCHEDULER_STOP_WAIT_MS = 30_000

/** The due time a moment falls in: the last multiple of the interval since the epoch, at or before `now`. */
export function dueTime(intervalMs: number, now: number): number {
  return Math.floor(now / intervalMs) * intervalMs
}

/**
 * How long a due time's mark is kept: long enough that a worker whose clock or timer runs a little late still finds it,
 * short enough that a schedule every few seconds keeps few keys: twice the interval, at least a minute, at most a day.
 */
export function dueMarkTtl(intervalMs: number): number {
  return Math.min(86_400_000, Math.max(2 * intervalMs, 60_000))
}

/** Why runs in progress are aborted when the worker stops. */
class SchedulerStopped extends Error {
  constructor() {
    super('The worker stopped before the run ended')
    this.name = 'SchedulerStopped'
  }
}

/** The schedules started in this process: the only values the schedule label takes (decision 0018 point 11.4). */
const STARTED = new Set<string>()
const runsTotal = metrics.counter({
  name: 'shade_schedule_runs_total',
  help: 'Schedule runs on this worker by schedule and outcome: ok (committed), waited (an outside service\'s breaker was open) or failed. A due time skipped is no run.',
  labels: { schedule: STARTED, outcome: ['ok', 'waited', 'failed'] }
})

/** Runs schedules at their due times (the plugin platform design §4.8). */
export class Scheduler {
  readonly #options: SchedulerOptions
  readonly #clock: CoordinationClock
  readonly #timers = new Map<string, unknown>()
  /** The schedules started and not removed, by name: a timer or run of another object with the name is an old one. */
  readonly #schedules = new Map<string, ScheduledWork>()
  /** Runs in progress on this worker, by schedule: their stop controller and their end. */
  readonly #running = new Map<string, { stop: AbortController, done: Promise<void> }>()
  #stopped = false

  constructor(options: SchedulerOptions) {
    this.#options = options
    this.#clock = options.clock ?? systemClock
  }

  /** Starts running `schedules` until `stop` (or `remove`). Names must be unique, among those already running too. */
  start(schedules: readonly ScheduledWork[]): void {
    if (this.#stopped) throw new Error('This scheduler was stopped; make a new one')
    const names = new Set<string>()
    for (const schedule of schedules) {
      if ('intervalMs' in schedule.timing) {
        const { intervalMs } = schedule.timing
        if (!Number.isInteger(intervalMs) || intervalMs < 1) throw new Error(`Schedule ${schedule.name}: the interval must be a whole number of milliseconds, at least 1`)
      } else {
        const { cron, timeZone } = schedule.timing
        if (typeof cron?.expression !== 'string') throw new Error(`Schedule ${schedule.name}: a cron schedule takes its expression parsed (parseCron)`)
        const problem = timeZone === undefined ? null : timeZoneProblem(timeZone)
        if (problem) throw new Error(`Schedule ${schedule.name}: ${problem}`)
      }
      if (names.has(schedule.name) || this.#schedules.has(schedule.name)) throw new Error(`Schedule ${schedule.name} is there twice`)
      names.add(schedule.name)
    }
    const now = this.#clock.now()
    for (const schedule of schedules) {
      this.#schedules.set(schedule.name, schedule)
      STARTED.add(schedule.name)
      if ('intervalMs' in schedule.timing) this.#next(schedule as IntervalWork)
      else void this.#cron(schedule as CronWork, now)
    }
  }

  /** The names of the schedules running now (started and not removed). */
  names(): string[] {
    return [...this.#schedules.keys()]
  }

  /**
   * Removes schedules by name: no new due time of theirs runs, and a run of theirs in progress here is called off (its
   * signal aborts with the scheduler's stop, so its transaction rolls back and nothing is reported). A name not
   * running is ignored. Resolves once their runs here ended.
   */
  async remove(names: readonly string[]): Promise<void> {
    const ended: Promise<void>[] = []
    for (const name of names) {
      if (!this.#schedules.delete(name)) continue
      this.#clock.clearTimeout(this.#timers.get(name))
      this.#timers.delete(name)
      const run = this.#running.get(name)
      if (run) {
        run.stop.abort(new SchedulerStopped())
        ended.push(run.done)
      }
    }
    await Promise.all(ended)
  }

  /**
   * Stops the timers, so no new run starts; runs in progress get `stopWaitMs` to end, then their signal aborts and
   * their transaction rolls back. Resolves once every run ended.
   */
  async stop(): Promise<void> {
    this.#stopped = true
    for (const timer of this.#timers.values()) this.#clock.clearTimeout(timer)
    this.#timers.clear()
    const runs = [...this.#running.values()]
    if (!runs.length) return
    let timer: unknown
    const waited = new Promise<void>((resolve) => {
      timer = this.#clock.setTimeout(resolve, this.#options.stopWaitMs ?? SCHEDULER_STOP_WAIT_MS)
    })
    await Promise.race([Promise.all(runs.map(run => run.done)), waited])
    this.#clock.clearTimeout(timer)
    for (const run of runs) run.stop.abort(new SchedulerStopped())
    await Promise.all(runs.map(run => run.done))
  }

  /** Sets the timer for the schedule's next due time. */
  #next(schedule: IntervalWork): void {
    if (!this.#current(schedule)) return
    const { intervalMs } = schedule.timing
    const now = this.#clock.now()
    const due = dueTime(intervalMs, now) + intervalMs
    this.#timers.set(schedule.name, this.#clock.setTimeout(() => {
      this.#timers.delete(schedule.name)
      // A timer that fires a little early still runs its own due time, not the one before.
      void this.#tick(schedule, Math.max(due, dueTime(intervalMs, this.#clock.now())), dueMarkTtl(intervalMs))
      this.#next(schedule)
    }, due - now))
  }

  /**
   * A cron schedule's step: works out its next due time after `from` (where it last looked) in its time zone, runs the
   * latest that came if one did, and sets the timer for the next one, or for a minute when that is further away.
   */
  async #cron(schedule: CronWork, from: number): Promise<void> {
    if (!this.#current(schedule)) return
    const now = this.#clock.now()
    let wait = CRON_RECHECK_MS
    try {
      const { cron } = schedule.timing
      const timeZone = schedule.timing.timeZone ?? await (this.#options.timeZone?.() ?? 'UTC')
      const after = (time: number) => nextRun(cron, timeZone, new Date(time)).getTime()
      let due = after(from)
      if (due <= now) {
        // Due: the latest due time that came runs; earlier ones missed meanwhile are not caught up.
        let following = after(due)
        for (let missed = 0; following <= now && missed < 10_000; missed++) {
          due = following
          following = after(due)
        }
        if (following > now) void this.#tick(schedule, due, dueMarkTtl(following - due))
        from = due
        wait = Math.min(Math.max(0, following - now), CRON_RECHECK_MS)
      } else {
        // Nothing due up to now in this time zone: the next look starts here.
        from = now
        wait = Math.min(due - now, CRON_RECHECK_MS)
      }
    } catch (error) {
      // A time zone that can't be read (the instance's): said, and tried again in a minute.
      this.#options.onError(schedule.name, error)
    }
    // Stopped or removed while the time zone was read.
    if (!this.#current(schedule)) return
    this.#timers.set(schedule.name, this.#clock.setTimeout(() => {
      this.#timers.delete(schedule.name)
      void this.#cron(schedule, from)
    }, wait))
  }

  async #tick(schedule: ScheduledWork, due: number, markTtl: number): Promise<void> {
    const { leases, holder, onError } = this.#options
    // Still running here: this due time is skipped, wherever it would run.
    if (!this.#current(schedule) || this.#running.has(schedule.name)) return
    if (schedule.plugin && !this.#options.isPluginOn(schedule.plugin)) return
    if (schedule.feature && !isPartOn(schedule.feature)) return
    // In maintenance every due time is skipped, not caught up (decision 0004 point 14.8).
    if (isMaintenanceOn()) return
    const stop = new AbortController()
    let finish: () => void = () => {}
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })
    this.#running.set(schedule.name, { stop, done })
    let started = false
    try {
      // One worker per due time.
      if (!await leases.once(`schedule:${schedule.name}:${due}`, markTtl, holder)) return
      // The previous run (on any worker) still holds the lease: skipped.
      const lease = await leases.hold(`schedule:${schedule.name}`, SCHEDULE_LEASE_TTL_MS, holder, stop.signal)
      if (!lease) return
      const signal = AbortSignal.any([lease.lost, stop.signal])
      started = true
      try {
        await this.#run(schedule, signal)
      } finally {
        // Given up at once, so the next due time (here or elsewhere) may take it.
        stop.abort()
      }
      runsTotal.inc({ schedule: schedule.name, outcome: 'ok' })
      this.#options.onRun?.(schedule.name, { ok: true, at: this.#clock.now() })
    } catch (error) {
      if (started && openBreakerIn(error)) {
        // An outside service's breaker was open (decision 0018 point 13.8): the run waited, it did not fail. Not an error,
        // and not counted against its feature or plugin; the next due time tries again.
        runsTotal.inc({ schedule: schedule.name, outcome: 'waited' })
        this.#options.onRun?.(schedule.name, { ok: true, waited: true, at: this.#clock.now() })
      } else if (!(error instanceof SchedulerStopped)) {
        onError(schedule.name, error)
        if (started) {
          runsTotal.inc({ schedule: schedule.name, outcome: 'failed' })
          this.#options.onRun?.(schedule.name, { ok: false, at: this.#clock.now() })
        }
      }
    } finally {
      this.#running.delete(schedule.name)
      finish()
    }
  }

  /** Whether this is still a schedule it runs: not stopped, and neither removed nor replaced by another of its name. */
  #current(schedule: ScheduledWork): boolean {
    return !this.#stopped && this.#schedules.get(schedule.name) === schedule
  }

  /** One run: a transaction that commits only while the lease is still held. */
  async #run(schedule: ScheduledWork, signal: AbortSignal): Promise<void> {
    // A run has a request id of its own (decision 0018 point 11.1): its logs, the jobs it queues and its errors carry it.
    const requestId = newRequestId()
    // Each run is a step of its own (decision 0019 point 8.3): what it reads once, the next run reads again.
    const ctx = withRequestId(openStep(this.#options.contextFactory(schedule.name)), requestId)
    // In a transaction SHADE runs, so what the run tells others (`afterCommit`) waits for its commit.
    // A span of its own, a trace of its own (decision 0018 point 11.3).
    await runWithRequestId(requestId, () => span(`schedule ${schedule.name}`, { schedule: schedule.name, plugin: schedule.plugin }, () => inTransaction(ctx, async (run) => {
      // A plugin's schedule: a context core made for the plugin, acting as itself (so `actAsPlugin` takes it too).
      await schedule.run(schedule.plugin ? asPlugin(run, schedule.plugin) : run, signal)
      // Lost meanwhile (another worker may run it now), or the worker stopped: nothing of this run is kept.
      signal.throwIfAborted()
    }), { root: true }))
  }
}
