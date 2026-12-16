import { hostname } from 'node:os'
import { randomBytes } from 'node:crypto'
import {
  asModule,
  metrics,
  capabilityActive,
  consumedQueues,
  coreSchedules,
  featureOfQueue,
  followEveryAddress,
  moduleHealthSchedule,
  OUTBOX_RELAY_EVERY_MS,
  parseCron,
  moduleOfJobQueue,
  installedModuleHealthSchedule,
  queueDataMigrations,
  QueueConsumer,
  recordScheduleRun,
  relayOutbox,
  reportMissingWorker,
  revocationFetchSchedule,
  Scheduler,
  settleJob,
  systemClock,
  systemContext,
  WORKER_HEARTBEAT_EVERY_MS,
  writeWorkerHeartbeat,
  type CoordinationClock,
  type ScheduledWork,
  type ServiceContext,
  type ThreadFactory
} from '@shadestack/core/services'
import { installedModules, isInstalledModuleOn, untrustedSchedules, type BackgroundSchedule } from '@shadestack/core/installed'
import { baseContext } from '../http/context.ts'
import { backupSchedulesFor } from './backups.ts'
import { jobFailures } from './capture.ts'
import { startProcesses } from './processes.ts'
import type { Runtime } from './runtime.ts'
import type { UntrustedReloadStage } from './untrusted.ts'
import { log } from '@shadestack/core/services'

/*
 * The worker container role's background work (decision 0004 point 3, decision 0013 point 12; module platform design
 * §4.1): the kernel's `Scheduler` with core's schedules and the modules', on leases, the modules' processes on the
 * kernel's `ProcessSupervisor` (processes.ts), and the worker's heartbeat. Runs on `worker` and `all`
 * (`config.runsBackground`), never on `admin` or `public`: there is no fallback, and the admin says when no worker
 * answers (`watchForWorker`). The modules' health checks run as one of core's schedules, every 5 minutes, and the
 * scheduler keeps how each run ended for the modules' health (decision 0013 point 19). Core's queues run here too
 * (decision 0013 point 15, `startQueues`): the outbox's relay, woken by the `queue` channel and every 5 seconds, and the
 * kernel's `QueueConsumer`. The untrusted modules' schedules (decision 0011 point 20) come and go with them: each reload
 * of the untrusted modules brings the scheduler in line (`followUntrustedSchedules`).
 *
 * What stays in every container: trusted modules' thread tasks (in the process that runs them: the website's
 * accessibility check in the one that publishes, the worker too when a module's job publishes), and the sandbox of
 * untrusted modules with its 5-second re-read (`Runtime.follow`): the events a job causes (a module's scheduled publish) reach untrusted modules on the worker as they do on the admin.
 */

const processesByState = metrics.gauge({
  name: 'shade_processes',
  help: 'Processes of plugins on this worker by state.',
  labels: { state: ['starting', 'running', 'backoff', 'failed', 'stopped'] }
})

/** This process's name as a holder of leases and in the heartbeat: the container's host name, the process and a random part. */
export function workerId(): string {
  return `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`
}

/**
 * Core's schedules and the modules' loaded at start, as the scheduler runs them. Core's act as the system; a
 * module's as the module's own actor (the scheduler makes it, decision 0011). A module's schedules are its schedule
 * capability: while an optional one is off, they skip their runs (decision 0011).
 */
export async function backgroundSchedules(runtime: Runtime): Promise<ScheduledWork[]> {
  const { schedules } = await runtime.plugins()
  const gated = schedules.map((schedule): BackgroundSchedule => {
    const plugin = schedule.plugin
    if (!plugin || installedModules().find(other => other.name === plugin)?.capabilities?.schedule?.need !== 'optional') return schedule
    return { ...schedule, run: async (ctx, signal) => {
      if (await capabilityActive(ctx, plugin, 'schedule')) await schedule.run(ctx, signal)
    } }
  })
  // Core's own (each part registers its schedule where it lives, `registerCoreSchedule`), the modules' health
  // checks (decision 0013 point 19, the API's), then the modules', and the modules' health round, the kernel's fault boundary (decision 0003 point 20.6).
  // The backups (decision 0007 point 9) only where an operator gave a target (SHADE_BACKUP_URL).
  const all: BackgroundSchedule[] = [...coreSchedules({ db: runtime.db }), healthChecksSchedule(runtime), ...backupSchedulesFor(runtime.config, runtime.db, () => runtime.backupDb, () => runtime.siteTimeZone()), ...revocationFetchSchedule({ catalogue: runtime.config.moduleCatalogue }), ...gated]
  all.push(modulesHealthSchedule(runtime, all))
  return all.map(scheduledWorkOf)
}

/** A schedule as the scheduler runs it. A cron schedule without a time zone runs in the site's (the scheduler's `timeZone`). */
function scheduledWorkOf(schedule: BackgroundSchedule): ScheduledWork {
  return {
    name: schedule.name,
    plugin: schedule.plugin,
    feature: schedule.feature,
    timing: 'cron' in schedule ? { cron: parseCron(schedule.cron), timeZone: schedule.timeZone } : { intervalMs: schedule.intervalMs },
    run: schedule.run
  }
}

/**
 * Keeps the untrusted modules' schedules on `scheduler` in line with the modules (decision 0011 point 20), at each
 * reload of the untrusted modules: once the switches are read, it removes the schedules of modules switched off or
 * removed, and those whose timing changed, calling off their runs in progress before the sandbox stops them; once
 * the sandbox runs what is on, it starts the schedules of modules switched on, and it does so at once for the modules
 * loaded before it followed. `known` keeps the ones running, for the error log; `include` is `startBackground`'s.
 * Returns a function that stops following.
 */
export function followUntrustedSchedules(runtime: Runtime, scheduler: Scheduler, known: Map<string, ScheduledWork>, include: (schedule: ScheduledWork) => boolean = () => true): () => void {
  const timingOf = (work: ScheduledWork) => JSON.stringify(work.timing)
  const wanted = (): Map<string, ScheduledWork> => {
    const found = new Map<string, ScheduledWork>()
    for (const schedule of untrustedSchedules()) {
      const work = scheduledWorkOf(schedule)
      if (schedule.plugin && isInstalledModuleOn(schedule.plugin) && include(work)) found.set(schedule.name, work)
    }
    return found
  }
  const sync = (stage: UntrustedReloadStage) => {
    const now = wanted()
    if (stage === 'switched') {
      const gone = [...known.values()].filter(work => now.get(work.name) === undefined || timingOf(now.get(work.name)!) !== timingOf(work)).map(work => work.name)
      for (const name of gone) known.delete(name)
      if (gone.length) void scheduler.remove(gone)
      return
    }
    const added = [...now.values()].filter(work => !known.has(work.name) && !scheduler.names().includes(work.name))
    for (const work of added) known.set(work.name, work)
    if (added.length) scheduler.start(added)
  }
  const unfollow = runtime.followUntrustedModules(sync)
  // The start's reload ran before the worker started (`runtime.plugins()`), with the sandbox synced.
  sync('synced')
  return unfollow
}

/** A context as the system (decision 0010 point 16), for core's own work outside a request. */
const system = (runtime: Runtime, name: string): ServiceContext => systemContext(baseContext(runtime, 'cli'), name)

/**
 * The modules' health checks (decision 0013 point 19): each module's own check as its own actor, on the API's pool, and
 * the `module-health` alert as the system.
 */
function healthChecksSchedule(runtime: Runtime): BackgroundSchedule {
  return installedModuleHealthSchedule({
    db: runtime.db,
    cache: runtime.redis.ports.cache,
    plugins: installedModules,
    contextFor: plugin => asModule(system(runtime, 'packages.health'), plugin),
    system: system(runtime, 'packages.health')
  })
}

/**
 * The kernel's fault boundary (decision 0003 point 20.6): pauses a switchable module that keeps failing and raises the
 * `module-health` alert, as the system, counting the schedules tagged with a part among `schedules`.
 */
function modulesHealthSchedule(runtime: Runtime, schedules: readonly BackgroundSchedule[]): BackgroundSchedule {
  return moduleHealthSchedule({
    db: runtime.db,
    cache: runtime.redis.ports.cache,
    schedules: () => schedules,
    system: system(runtime, 'modules.health')
  })
}

export interface BackgroundOptions {
  /** This worker's id (default `workerId()`). */
  holder?: string
  /** The timers' clock (tests). */
  clock?: CoordinationClock
  /** Which schedules run (default all of `backgroundSchedules`); tests leave core's out. */
  include?: (schedule: ScheduledWork) => boolean
  /**
   * The processes' worker thread entry (server.ts: `process-thread.mjs` beside the built server, or its source in
   * development). Without it and without `threads`, no process runs (tests that leave processes out).
   */
  processThread?: URL
  /** Instead of worker threads from `processThread` (tests). */
  threads?: ThreadFactory
}

/**
 * Starts the background work: writes the heartbeat at once and every 10 seconds, and runs the schedules. Resolves to a
 * function that stops it gracefully: no new runs, runs in progress get the stop deadline less five seconds (`SHADE_STOP_GRACE_MS`, 30 s by default on the worker; the template's stop grace is 40).
 */
export async function startBackground(runtime: Runtime, options: BackgroundOptions = {}): Promise<() => Promise<void>> {
  const holder = options.holder ?? workerId()
  const clock = options.clock ?? systemClock
  const { cache, leases } = runtime.redis.ports
  const allSchedules = await backgroundSchedules(runtime)
  // The untrusted modules' schedules running now, kept by `followUntrustedSchedules`.
  const untrusted = new Map<string, ScheduledWork>()
  const report = jobFailures(error => runtime.reportError(error), name => allSchedules.find(schedule => schedule.name === name) ?? untrusted.get(name))
  // Background data migrations (decision 0004 point 6.1): a new task, or a new version of one, is queued once the migrations are
  // in (start-up waited for them) and the modules loaded; the queue consumer started below runs its batches. First, so
  // a failure here leaves nothing running.
  const queuedTasks = await queueDataMigrations(system(runtime, 'data-migrations.queue'))
  if (queuedTasks.length) log.info(`queued the background task${queuedTasks.length === 1 ? '' : 's'} ${queuedTasks.join(', ')}`)

  // The heartbeat: a Redis that does not answer is logged once per outage, and the admin's error shows meanwhile.
  let heartbeatTimer: unknown
  let beating = true
  let failing = false
  const beat = async () => {
    try {
      await writeWorkerHeartbeat(cache, holder, clock.now())
      if (failing) log.info('the heartbeat is written again')
      failing = false
    } catch (error) {
      if (!failing) log.error('could not write the heartbeat', { error })
      failing = true
    }
    if (beating) heartbeatTimer = clock.setTimeout(() => void beat(), WORKER_HEARTBEAT_EVERY_MS)
  }
  await beat()

  let runsUnrecorded = false
  const scheduler = new Scheduler({
    leases,
    holder,
    clock,
    contextFactory: (name): ServiceContext => system(runtime, name),
    isInstalledModuleOn,
    onError: report,
    // How each run ended, for its module's health: logged once per outage while Redis does not answer.
    onRun: (name, run) => {
      recordScheduleRun(cache, name, run).then(() => {
        if (runsUnrecorded) log.info('schedule runs are recorded again')
        runsUnrecorded = false
      }, (error: unknown) => {
        if (!runsUnrecorded) log.error('could not record a schedule\'s run', { error })
        runsUnrecorded = true
      })
    },
    // The site setting, kept until a container announces a change to the site settings (`site`) or the 60-second
    // safety re-read: read only when a cron schedule names no time zone.
    timeZone: () => runtime.siteTimeZone(),
    // Runs in progress end inside the stop deadline (bootstrap/shutdown.ts), with five seconds left to roll back and close.
    stopWaitMs: Math.max(1000, runtime.config.stopGraceMs - 5000)
  })
  const schedules = allSchedules.filter(options.include ?? (() => true))
  scheduler.start(schedules)
  log.info(`${holder}: running ${schedules.length} schedule${schedules.length === 1 ? '' : 's'}`)
  // Every address once at start, before the schedule's first run: a deploy may have changed a collection or a module's
  // sources, and the address list reads core's index (paths README, "Freshness"). Not awaited, so a busy lock or the
  // first big follow after a migration never holds up the queues.
  void followEveryAddress(system(runtime, 'paths.follow')).catch((error: unknown) => log.error('could not follow the addresses at start', { error }))
  const unfollow = followUntrustedSchedules(runtime, scheduler, untrusted, options.include)
  const queues = await startQueues(runtime, { holder, clock })
  // Modules' processes (decision 0013 point 12): on the worker container role only, each in a worker thread.
  const processes = options.threads || options.processThread
    ? await startProcesses(runtime, { holder, entry: options.processThread, ...(options.threads ? { threads: options.threads } : {}), ...(options.clock ? { clock: options.clock } : {}) })
    : undefined

  // Counted at each scrape, from the supervisor (decision 0018 point 11.4).
  const unregisterProcesses = processes
    ? metrics.collector({
        name: 'processes',
        gauges: [processesByState],
        collect: async (set) => {
          const summary = processes.supervisor.summary()
          for (const state of ['starting', 'running', 'backoff', 'failed', 'stopped'] as const) set(processesByState, { state }, summary.filter(row => row.status === state).length)
        }
      })
    : undefined

  return async () => {
    unfollow()
    unregisterProcesses?.()
    beating = false
    clock.clearTimeout(heartbeatTimer)
    // Runs in progress get the stop deadline less five seconds, processes their stop timeout (at most 30), jobs the
    // deadline less five seconds too (then they go back to their queue); bootstrap/shutdown.ts gives up at the deadline.
    await Promise.all([scheduler.stop(), processes?.stop(), queues()])
  }
}

/**
 * Core's queues on this worker (decision 0013 point 15): the relay sends the outbox's jobs to the queue when a commit
 * announces some (`queue` channel), after Redis comes back, and every 5 seconds; the consumer then runs them as the
 * system, and a job done leaves the outbox. Resolves to a function that stops both and waits for the jobs under way.
 */
export async function startQueues(runtime: Runtime, options: { holder: string, clock?: CoordinationClock }): Promise<() => Promise<void>> {
  const clock = options.clock ?? systemClock
  const { queue, messages } = runtime.redis.ports
  // A queue of a core feature carries the feature, for its health (decision 0003 point 20.6).
  const report = (queue: string, error: unknown) => void runtime.reportError({ source: 'api', scope: `queue: ${queue}`, feature: featureOfQueue(queue), error })
  const consumer = new QueueConsumer({
    queue,
    consumer: options.holder,
    clock,
    // Jobs not done by the stop deadline less five seconds go back to their queue at once (decision 0004 point 13.3).
    stopWaitMs: Math.max(1000, runtime.config.stopGraceMs - 5000),
    onSettled: async (job, outcome) => {
      await settleJob(runtime.db, job, outcome)
      // A module's job that gave up goes to the error log as the module's (decision 0007 point 8), beside its health card's count.
      const plugin = outcome.gaveUp ? moduleOfJobQueue(job.queue) : null
      if (plugin) void runtime.reportError({ source: `package:${plugin}`, scope: `queue: ${job.queue}`, error: outcome.error })
    },
    onError: (name, error) => {
      log.error(`the queue ${name}:`, { error })
      report(name, error)
    }
  })
  let stopped = false
  let timer: unknown
  let relaying: Promise<void> | null = null
  let again = false
  let failing = false
  const relay = (): Promise<void> => {
    // Asked while a relay runs: it may have read the outbox before the jobs it is asked for committed, so it goes round
    // once more rather than leave them to the next tick, 5 seconds on.
    if (relaying) {
      again = true
      return relaying
    }
    relaying = (async () => {
      do {
        again = false
        try {
          if (await relayOutbox(runtime.db, queue)) consumer.wake()
          if (failing) log.info('the outbox is sent again')
          failing = false
        } catch (error) {
          // Logged once per outage: the jobs wait in the outbox meanwhile.
          if (!failing) log.error('could not send the outbox to the queue', { error })
          failing = true
        }
      } while (again && !stopped)
      relaying = null
    })()
    return relaying
  }
  const tick = () => {
    if (stopped) return
    void relay().finally(() => {
      if (!stopped) timer = clock.setTimeout(tick, OUTBOX_RELAY_EVERY_MS)
    })
  }
  const unsubscribe = await messages.subscribe('queue', () => void relay(), () => void relay()).catch((error: unknown) => {
    log.error('could not follow the queue channel; the outbox is read every 5 seconds', { error })
    return null
  })
  consumer.start(consumedQueues(name => system(runtime, `queue.${name}`), { backoffMs: runtime.config.QUEUE_RETRY_WAIT_MS }))
  tick()
  return async () => {
    stopped = true
    clock.clearTimeout(timer)
    await unsubscribe?.().catch(() => {})
    await consumer.stop()
  }
}

/**
 * On the `admin` container role (not `all`, which runs the background work itself): every minute, while no worker
 * heartbeat came in for two minutes, the error log gets "Background work is not running" once an hour across the
 * admin containers. The first check waits two minutes, so a worker starting beside the admin has time to beat.
 * Returns a function that stops it.
 */
export function watchForWorker(runtime: Runtime, options: { holder?: string, clock?: CoordinationClock } = {}): () => void {
  const holder = options.holder ?? workerId()
  const clock = options.clock ?? systemClock
  let timer: unknown
  let stopped = false
  const check = async () => {
    // The next check keeps its minute whatever this one takes.
    if (!stopped) timer = clock.setTimeout(() => void check(), 60_000)
    try {
      const { cache, leases } = runtime.redis.ports
      const ctx = systemContext({ ...baseContext(runtime, 'cli'), cache, leases }, 'background work')
      if (await reportMissingWorker(ctx, holder, clock.now())) log.error('background work is not running: no worker container answers (start one with SHADE_API_ROLE=worker)')
    } catch (error) {
      log.error('could not check the worker heartbeat', { error })
    }
  }
  timer = clock.setTimeout(() => void check(), 2 * 60_000)
  return () => {
    stopped = true
    clock.clearTimeout(timer)
  }
}

/**
 * What a container role runs beside its routes (decision 0004 point 3): the background work on `worker` and `all`; on
 * `admin` only the watch for a worker's heartbeat (no fallback: it never runs a schedule); nothing on `public`.
 * Resolves to a function that stops it.
 */
export async function startRoleWork(runtime: Runtime, options: BackgroundOptions = {}): Promise<() => Promise<void>> {
  if (runtime.config.runsBackground) return startBackground(runtime, options)
  if (runtime.config.serveAdmin) {
    const stop = watchForWorker(runtime, options)
    return async () => stop()
  }
  return async () => {}
}
