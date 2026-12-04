import {
  capabilityActive,
  declaredCapabilities,
  follow,
  processRestartRequests,
  ProcessSupervisor,
  PROCESS_STATUS_TOUCH_MS,
  recordProcessStatus,
  refreshInstalledModuleSwitch,
  systemClock,
  touchProcessStatus,
  withProcessDefaults,
  type CoordinationClock,
  type ProcessCrash,
  type ProcessParams,
  type ThreadFactory,
  type WantedProcess
} from '@shadestack/core/services'
import { isMaintenanceOn, isInstalledModuleOn, onMaintenanceChange } from '@shadestack/core/installed'
import { nodeThreadFactory, THREAD_DATABASE_POOL_MAX } from '../threads/thread-factory.ts'
import type { Config } from '../config.ts'
import type { Runtime } from './runtime.ts'
import { log } from '@shadestack/core/services'

/*
 * Modules' processes on the worker container role (decision 0004 point 3, decision 0013 point 12; module platform
 * design §4.4): the kernel's `ProcessSupervisor`, with worker threads from `nodeThreadFactory`, its status written to
 * `module_process_status`, and crashes in the error log (`package:<name>`, scope `process:<process>`). Processes never run
 * outside the worker: only `startBackground` starts this.
 *
 * What runs follows the `packages` channel (decision 0007 point 3): a module switched on starts its processes, one
 * switched off (or removed, or its optional process capability switched off) stops them, and an admin's Restart
 * (`requestProcessRestart`, asked for in Postgres) restarts them on every worker; the 60-second safety re-read catches a
 * lost message. An update takes effect after the restart an admin asks for: the worker stops every process gracefully
 * and exits, and its host starts it again.
 */

/**
 * The processes that should run on this worker: those of the trusted modules loaded at start that are switched on,
 * whose process capability is active, each with the parameters of its signed (or loaded) declaration, defaults filled
 * in. Untrusted modules have none (decision 0011 point 7): they are not among the modules loaded at start.
 */
export async function wantedProcesses(runtime: Runtime): Promise<WantedProcess[]> {
  // In maintenance none runs: they stop as at shutdown, leases given back, and start again when it ends (decision 0004 point 14.8).
  if (isMaintenanceOn()) return []
  const { plugins } = await runtime.plugins()
  const wanted: WantedProcess[] = []
  for (const plugin of plugins) {
    if (!plugin.processes?.length || plugin.sandbox || !isInstalledModuleOn(plugin.name)) continue
    if (!await capabilityActive(runtime, plugin.name, 'process')) continue
    // What the admin agreed to: the declaration of the signed package (or of the development folder).
    const declared = await declaredCapabilities(runtime, plugin.name)
    if (declared?.trust !== 'trusted') continue
    const params = (declared.resolved.process?.params as { processes?: Record<string, ProcessParams> } | undefined)?.processes ?? {}
    for (const process of plugin.processes) {
      const own = params[process.name]
      if (own) wanted.push({ plugin: plugin.name, process: process.name, params: withProcessDefaults(own) })
    }
  }
  return wanted
}

/** A crash as the error log keeps it. */
function crashError(crash: ProcessCrash): Error {
  return Object.assign(new Error(`The ${crash.process} process of the ${crash.plugin} plugin stopped: ${crash.error}`), { name: 'ProcessCrash' })
}

export interface ProcessesOptions {
  /** This worker's id. */
  holder: string
  /** The worker thread entry (server.ts: `process-thread.mjs` beside the built server, or its source in development). */
  entry?: URL | undefined
  /** Instead of worker threads from `entry` (tests). */
  threads?: ThreadFactory
  clock?: CoordinationClock
}

/** The addresses of the database's other roles, which a thread never holds. */
const OTHER_ROLES_ADDRESSES = ['DATABASE_OWNER_URL', 'DATABASE_BACKUP_URL'] as const

/**
 * The config a process's thread gets: the worker's, with the thread's own small pool and without the owner's and the
 * backup role's addresses. A module's process runs as DATABASE_URL's role, under row-level security, like every
 * other module code (decision 0007 point 9).
 */
export function threadConfig(config: Config): Config {
  return { ...config, ...Object.fromEntries(OTHER_ROLES_ADDRESSES.map(name => [name, ''])), DATABASE_POOL_MAX: THREAD_DATABASE_POOL_MAX }
}

/** Starts the supervisor and follows the `packages` channel. Resolves to a function that stops every process. */
export async function startProcesses(runtime: Runtime, options: ProcessesOptions): Promise<{ stop: () => Promise<void>, supervisor: ProcessSupervisor }> {
  const { config } = runtime
  const clock = options.clock ?? systemClock
  const threads = options.threads ?? (options.entry
    ? nodeThreadFactory({
        entry: options.entry,
        workerData: {
          config: threadConfig(config),
          plugins: runtime.moduleEntries(),
          packageRoots: [config.MODULE_PACKAGES_DIR]
        }
      })
    : undefined)
  if (!threads) throw new Error('startProcesses needs the worker thread entry (process-thread) or a thread factory')
  let failing = false
  const supervisor = new ProcessSupervisor({
    threads,
    leases: runtime.redis.ports.leases,
    holder: options.holder,
    clock,
    budgetMb: config.SHADE_PROCESSES_MEMORY_MB,
    onStatus: change => recordProcessStatus(runtime, change),
    onCrash: (crash) => {
      log.error(`${crash.plugin}:${crash.process} stopped (${crash.restarts} restart${crash.restarts === 1 ? '' : 's'}): ${crash.error}`)
      void runtime.reportError({ source: `package:${crash.plugin}`, plugin: crash.plugin, scope: `process:${crash.process}`, error: crashError(crash) })
    },
    onError: (error) => {
      if (!failing) log.error('could not write a process\'s status or read its lease', { error })
      failing = true
    }
  })

  // Restart requests seen so far: a request older than this worker's first read is of a worker before it.
  let seen: Map<string, number> | undefined
  const follower = follow({
    messages: runtime.redis.ports.messages,
    channels: ['packages'],
    ...(options.clock ? { clock: options.clock } : {}),
    reread: async () => {
      await refreshInstalledModuleSwitch(runtime)
      await supervisor.sync(await wantedProcesses(runtime))
      const requests = await processRestartRequests(runtime)
      if (seen) {
        for (const [key, at] of requests) {
          if (at <= (seen.get(key) ?? 0)) continue
          const [plugin = '', process = ''] = key.split(':')
          log.info(`restarting ${plugin}:${process}, as an admin asked`)
          await supervisor.restart(plugin, process)
        }
      }
      seen = requests
    },
    onError: error => log.error('could not re-read which processes should run', { error })
  })
  await follower.ready
  // This container's own view of maintenance mode (bootstrap/follow.ts reads it every 5 seconds) stops or starts them at once.
  const unwatch = onMaintenanceChange(() => void follower.reread({ by: 'safety' }))

  // The rows of this worker stay current while it runs (the Modules page, the purge of gone workers' rows).
  let touching = true
  let timer: unknown
  const touch = async () => {
    await touchProcessStatus(runtime, options.holder).catch(() => {})
    if (touching) timer = clock.setTimeout(() => void touch(), PROCESS_STATUS_TOUCH_MS)
  }
  timer = clock.setTimeout(() => void touch(), PROCESS_STATUS_TOUCH_MS)
  const running = supervisor.summary()
  log.info(`${options.holder}: running ${running.length} process${running.length === 1 ? '' : 'es'}`)

  return {
    supervisor,
    stop: async () => {
      touching = false
      clock.clearTimeout(timer)
      unwatch()
      await follower.stop()
      await supervisor.stopAll()
    }
  }
}
