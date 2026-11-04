import { hostname } from 'node:os'
import { randomBytes } from 'node:crypto'
import {
  alertsSchedule,
  asPlugin,
  capabilityActive,
  consumedQueues,
  EMAIL_RETRY_SCHEDULE,
  KV_PURGE_SCHEDULE,
  FILES_PURGE_SCHEDULE,
  NOTIFY_SCHEDULE,
  MEDIA_ORPHANS_SCHEDULE,
  OUTBOX_RELAY_EVERY_MS,
  PROCESS_STATUS_PURGE_SCHEDULE,
  parseCron,
  pluginHealthJob,
  QueueConsumer,
  recordScheduleRun,
  relayOutbox,
  RETENTION_SCHEDULE,
  reportMissingWorker,
  Scheduler,
  scheduledPublishSchedule,
  settleJob,
  SYSTEM_ACTOR_ID,
  systemClock,
  WORKER_HEARTBEAT_EVERY_MS,
  writeWorkerHeartbeat,
  type CoordinationClock,
  type ScheduledWork,
  type ServiceContext,
  type ThreadFactory
} from '@shadestack/core/services'
import { installedPlugins, isPluginOn, type BackgroundSchedule } from '@shadestack/core/plugins'
import { baseContext } from '../http/context'
import { jobFailures } from './capture'
import { startProcesses } from './processes'
import type { Runtime } from './runtime'

/*
 * The worker container role's background work (decision 0002 point 3, decision 0010 point 16; plugin platform design
 * §4.1): the kernel's `Scheduler` with core's schedules and the plugins', on leases, the plugins' processes on the
 * kernel's `ProcessSupervisor` (processes.ts), and the worker's heartbeat. Runs on `worker` and `all`
 * (`config.runsBackground`), never on `admin` or `public`: there is no fallback, and the admin says when no worker
 * answers (`watchForWorker`). The plugins' health checks run as one of core's schedules, every 5 minutes, and the
 * scheduler keeps how each run ended for the plugins' health (decision 0010 point 23). Core's queues run here too
 * (decision 0010 point 19, `startQueues`): the outbox's relay, woken by the `queue` channel and every 5 seconds, and the
 * kernel's `QueueConsumer`.
 *
 * What stays in every container: the accessibility check's worker threads (in the process that publishes, the worker
 * too when a schedule publishes), and the sandbox of untrusted plugins with its 5-second re-read (`Runtime.follow`):
 * the hooks a schedule fires (a scheduled publish) reach untrusted plugins on the worker as they do on the admin.
 */

/** This process's name as a holder of leases and in the heartbeat: the container's host name, the process and a random part. */
export function workerId(): string {
  return `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`
}

/**
 * Core's schedules and the plugins' loaded at start, as the scheduler runs them. Core's act as the system admin; a
 * plugin's as the plugin's own actor (the scheduler makes it, decision 0008). A plugin's schedules are its schedule
 * capability: while an optional one is off, they skip their runs (decision 0008).
 */
export async function backgroundSchedules(runtime: Runtime): Promise<ScheduledWork[]> {
  const { schedules } = await runtime.plugins()
  const gated = schedules.map((schedule): BackgroundSchedule => {
    const plugin = schedule.plugin
    if (!plugin || installedPlugins().find(other => other.name === plugin)?.capabilities?.schedule?.need !== 'optional') return schedule
    return { ...schedule, run: async (ctx, signal) => {
      if (await capabilityActive(ctx.db, plugin, 'schedule')) await schedule.run(ctx, signal)
    } }
  })
  // Retention (decision 0018), plugins' expired and retention-limited kv keys (decision 0010 point 18), email retries,
  // left-behind media files, the status rows of workers gone for a day (decision 0010 point 16), scheduled publishing
  // (decision 0012), the security alerts (decision 0019) and the plugins' health checks (decision 0010 point 23), then
  // the plugins'.
  const all: BackgroundSchedule[] = [RETENTION_SCHEDULE, KV_PURGE_SCHEDULE, FILES_PURGE_SCHEDULE, NOTIFY_SCHEDULE, EMAIL_RETRY_SCHEDULE, MEDIA_ORPHANS_SCHEDULE, PROCESS_STATUS_PURGE_SCHEDULE, scheduledPublishSchedule(runtime.db), alertsSchedule(runtime.db), healthChecksJob(runtime), ...gated]
  return all.map(schedule => ({
    name: schedule.name,
    plugin: schedule.plugin,
    // A cron schedule without a time zone runs in the site's (the scheduler's `timeZone`).
    timing: 'cron' in schedule ? { cron: parseCron(schedule.cron), timeZone: schedule.timeZone } : { intervalMs: schedule.intervalMs },
    run: schedule.run
  }))
}

/** A context as the system, for core's own work outside a request. */
const systemContext = (runtime: Runtime, name: string): ServiceContext => ({ ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name } })

/**
 * The plugins' health checks (decision 0010 point 23): each plugin's own check as its own actor, on the API's pool, and
 * the `plugin-health` alert as the system.
 */
function healthChecksJob(runtime: Runtime): BackgroundSchedule {
  const system = systemContext(runtime, 'plugins.health')
  return pluginHealthJob({
    db: runtime.db,
    cache: runtime.redis.ports.cache,
    plugins: installedPlugins,
    contextFor: plugin => asPlugin(systemContext(runtime, 'plugins.health'), plugin),
    system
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
   * The processes' worker thread entry (server.ts: `process-thread.mjs` beside the built server, or its source under
   * tsx). Without it and without `threads`, no process runs (tests that leave processes out).
   */
  processThread?: URL
  /** Instead of worker threads from `processThread` (tests). */
  threads?: ThreadFactory
}

/**
 * Starts the background work: writes the heartbeat at once and every 10 seconds, and runs the schedules. Resolves to a
 * function that stops it gracefully: no new runs, runs in progress get 30 seconds (the template's stop grace is 40).
 */
export async function startBackground(runtime: Runtime, options: BackgroundOptions = {}): Promise<() => Promise<void>> {
  const holder = options.holder ?? workerId()
  const clock = options.clock ?? systemClock
  const { cache, leases } = runtime.redis.ports
  const report = jobFailures(error => runtime.reportError(error), (await runtime.plugins()).schedules)

  // The heartbeat: a Redis that does not answer is logged once per outage, and the admin's error shows meanwhile.
  let heartbeatTimer: unknown
  let beating = true
  let failing = false
  const beat = async () => {
    try {
      await writeWorkerHeartbeat(cache, holder, clock.now())
      if (failing) console.info('[worker] the heartbeat is written again')
      failing = false
    } catch (error) {
      if (!failing) console.error('[worker] could not write the heartbeat', error)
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
    contextFactory: (name): ServiceContext => systemContext(runtime, name),
    isPluginOn,
    onError: report,
    // How each run ended, for its plugin's health: logged once per outage while Redis does not answer.
    onRun: (name, run) => {
      recordScheduleRun(cache, name, run).then(() => {
        if (runsUnrecorded) console.info('[worker] schedule runs are recorded again')
        runsUnrecorded = false
      }, (error: unknown) => {
        if (!runsUnrecorded) console.error('[worker] could not record a schedule\'s run', error)
        runsUnrecorded = true
      })
    },
    // The site setting, kept until a container announces a change to the site settings (`site`) or the 60-second
    // safety re-read: read only when a cron schedule names no time zone.
    timeZone: () => runtime.siteTimeZone()
  })
  const schedules = (await backgroundSchedules(runtime)).filter(options.include ?? (() => true))
  scheduler.start(schedules)
  console.info(`[worker] ${holder}: running ${schedules.length} schedule${schedules.length === 1 ? '' : 's'}`)
  const queues = await startQueues(runtime, { holder, clock })
  // Plugins' processes (decision 0010 point 16): on the worker container role only, each in a worker thread.
  const processes = options.threads || options.processThread
    ? await startProcesses(runtime, { holder, entry: options.processThread, ...(options.threads ? { threads: options.threads } : {}), ...(options.clock ? { clock: options.clock } : {}) })
    : undefined

  return async () => {
    beating = false
    clock.clearTimeout(heartbeatTimer)
    // Runs in progress get 30 seconds, processes their stop timeout (at most 30), jobs theirs (at most 15): all within
    // the 40-second stop grace.
    await Promise.all([scheduler.stop(), processes?.stop(), queues()])
  }
}

/**
 * Core's queues on this worker (decision 0010 point 19): the relay sends the outbox's jobs to the queue when a commit
 * announces some (`queue` channel), after Redis comes back, and every 5 seconds; the consumer then runs them as the
 * system, and a job done leaves the outbox. Resolves to a function that stops both and waits for the jobs under way.
 */
export async function startQueues(runtime: Runtime, options: { holder: string, clock?: CoordinationClock }): Promise<() => Promise<void>> {
  const clock = options.clock ?? systemClock
  const { queue, messages } = runtime.redis.ports
  const report = (error: unknown) => void runtime.reportError({ source: 'api', scope: 'queue', error })
  const consumer = new QueueConsumer({
    queue,
    consumer: options.holder,
    clock,
    onSettled: job => settleJob(runtime.db, job),
    onError: (name, error) => {
      console.error(`[worker] the queue ${name}:`, error)
      report(error)
    }
  })
  let stopped = false
  let timer: unknown
  let relaying: Promise<void> | null = null
  let failing = false
  const relay = (): Promise<void> => {
    relaying ??= (async () => {
      try {
        if (await relayOutbox(runtime.db, queue)) consumer.wake()
        if (failing) console.info('[worker] the outbox is sent again')
        failing = false
      } catch (error) {
        // Logged once per outage: the jobs wait in the outbox meanwhile.
        if (!failing) console.error('[worker] could not send the outbox to the queue', error)
        failing = true
      } finally {
        relaying = null
      }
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
    console.error('[worker] could not follow the queue channel; the outbox is read every 5 seconds', error)
    return null
  })
  consumer.start(consumedQueues(name => systemContext(runtime, name), { backoffMs: runtime.config.QUEUE_RETRY_WAIT_MS }))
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
      const ctx = { ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'background work' }, cache, leases }
      if (await reportMissingWorker(ctx, holder, clock.now())) console.error('[shade] background work is not running: no worker container answers (start one with SHADE_API_ROLE=worker)')
    } catch (error) {
      console.error('[shade] could not check the worker heartbeat', error)
    }
  }
  timer = clock.setTimeout(() => void check(), 2 * 60_000)
  return () => {
    stopped = true
    clock.clearTimeout(timer)
  }
}

/**
 * What a container role runs beside its routes (decision 0002 point 3): the background work on `worker` and `all`; on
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
