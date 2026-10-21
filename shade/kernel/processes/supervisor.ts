import type { ServiceContext } from '../context'
import type { ProcessParams } from '../plugins/capabilities'
import type { Leases } from '../ports'

/*
 * The process supervisor (decision 0010 point 16): runs plugins' processes on the worker container role, each in its
 * own worker thread with a heap limit and a heartbeat, restarts them with exponential backoff, and holds a lease for
 * singleton processes. Kernel, beside the plugin loader; the threads themselves are made by `apps/api`
 * (`ThreadFactory`). Never "worker" in its name, so it isn't confused with the worker container role or worker threads.
 *
 * Scaffold (plugin platform, Phase 3): the types and the class's signatures. Nothing makes a supervisor yet.
 */

/** A process's state (`plugin_process_status.status`). */
export type ProcessStatus = 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'

/** A plugin's process: the manifest part `processes` (`ShadePlugin.processes`). */
export interface PluginProcess {
  name: string
  /** Runs until `signal` aborts; resolving or throwing before that counts as a crash. SHADE measures its health. */
  start: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
}

/** A worker thread running one process, as `apps/api` makes it (`node:worker_threads`). */
export interface ProcessThread {
  readonly exited: Promise<{ code: number, error?: string }>
  onHeartbeat(listener: () => void): void
  /** Posts 'stop' (the worker thread aborts its signal). */
  stop(): void
  terminate(): Promise<void>
}

/** Makes a worker thread for one process. */
export type ThreadFactory = (spec: { plugin: string, process: string, memoryMb: number }) => ProcessThread

/** One change of a process's state, written to `plugin_process_status` by the API. */
export interface ProcessStatusChange {
  plugin: string
  process: string
  /** The worker that runs (or waits to run) it. */
  holder: string
  mode: ProcessParams['mode']
  status: ProcessStatus
  restarts: number
  /** Scrubbed by the writer; null when it ended without an error. */
  lastError: string | null
  /** A note beside the status, such as "standby on <holder>" for a singleton another worker runs. */
  note?: string
  at: number
}

/** What a supervisor should run: a plugin's process with its parameters, defaults filled in. */
export interface WantedProcess {
  plugin: string
  process: string
  params: Required<ProcessParams>
}

/** A clock a test can drive. */
export interface SupervisorClock {
  now(): number
  setTimeout: typeof setTimeout
  clearTimeout: typeof clearTimeout
}

export interface SupervisorOptions {
  threads: ThreadFactory
  leases: Leases
  /** This worker's id (host name + pid + start time). */
  holder: string
  clock?: SupervisorClock
  random?: () => number
  /** The API writes `plugin_process_status`. */
  onStatus: (change: ProcessStatusChange) => Promise<void>
  /** `SHADE_PROCESSES_MEMORY_MB`: the sum of processes' `memoryMb` this worker may start. */
  budgetMb: number
}

/** Heartbeats come every 5 s; 3 missed (15 s) and the thread is terminated, counted as a crash. */
export const PROCESS_HEARTBEAT_MS = 5_000
export const PROCESS_MISSED_HEARTBEATS = 3
/** After 10 minutes of running a process counts as stable, and its restarts go back to 0. */
export const PROCESS_STABLE_MS = 600_000
/** A singleton's lease: 30 s, renewed every 10 s; a worker in standby tries again every 10 s. */
export const PROCESS_LEASE_TTL_MS = 30_000
export const PROCESS_STANDBY_RETRY_MS = 10_000

/** Runs the plugins' processes on one worker (the plugin platform design §4.4). */
export class ProcessSupervisor {
  readonly #options: SupervisorOptions

  constructor(options: SupervisorOptions) {
    this.#options = options
  }

  /** Brings running processes in line with what should run (plugins on, capability active, trusted). */
  async sync(wanted: readonly WantedProcess[]): Promise<void> {
    void [this.#options, wanted]
    // TODO(Dimitri): The §4.4 state machine, numbers, heartbeat, stop timeout, budget, lease standby and takeover,
    // `onStatus` per change (plugin platform design §4.4, §4.5).
    throw new Error('Not built yet: ProcessSupervisor.sync')
  }

  /** An admin's Restart: starts the process again and clears `failed`. */
  async restart(plugin: string, process: string): Promise<void> {
    void [plugin, process]
    // TODO(Dimitri): The §4.4 state machine, numbers, heartbeat, stop timeout, budget, lease standby and takeover,
    // `onStatus` per change (plugin platform design §4.4: Restart clears `failed`).
    throw new Error('Not built yet: ProcessSupervisor.restart')
  }

  /** Graceful shutdown: stops every process (abort, wait its stop timeout, terminate). */
  async stopAll(): Promise<void> {
    // TODO(Dimitri): The §4.4 state machine, numbers, heartbeat, stop timeout, budget, lease standby and takeover,
    // `onStatus` per change (plugin platform design §4.4: stop posts `stop`, waits `stopTimeoutMs`, then terminates).
    throw new Error('Not built yet: ProcessSupervisor.stopAll')
  }
}
