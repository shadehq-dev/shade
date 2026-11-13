import type { ServiceContext } from '../context.ts'
import type { ProcessParams } from '../plugins/capabilities/index.ts'
import type { ConnectionStatus, Lease, Leases } from '../ports.ts'
import { systemClock, type CoordinationClock } from '../coordination/leases.ts'
import { backoffDelay } from '../backoff.ts'
import { span } from '../trace.ts'

/*
 * The process supervisor (decision 0010 point 16; plugin platform design §4.4, §4.5): runs plugins' processes on the
 * worker container role, each in its own worker thread with a heap limit and a heartbeat, restarts them with
 * exponential backoff, and holds a lease for singleton processes. Kernel, beside the plugin loader; the threads
 * themselves are made by `apps/api` (`ThreadFactory`), and it uses the leases port only. Never "worker" in its name, so
 * it isn't confused with the worker container role or worker threads.
 *
 * Per plugin, process and worker (the holder):
 *
 *   stopped --sync wants it--> starting --heartbeat or 'ready'--> running
 *   starting/running --exit, throw, resolve, heartbeat missed--> backoff (restarts + 1)
 *   backoff --delay elapsed--> starting
 *   backoff --restarts > maxRestarts--> failed     (no more starts until an admin's Restart, a switch on, or an update)
 *   running --stable 10 min--> running (restarts back to 0)
 *   any --sync no longer wants it, or the lease is lost--> (stopping) --> stopped
 *   singleton, lease held elsewhere: stays 'stopped' with the note "standby on <holder>", and tries again every 10 s
 *
 * - Backoff: 1 s doubling to 5 min, plus 0–20 % jitter (`backoffDelay`); at most `maxRestarts` restarts (default 10).
 * - Heartbeat every 5 s; none for 15 s (three missed) and the thread is terminated, counted as a crash.
 * - Stop: posts `stop` (the thread aborts its signal), waits `stopTimeoutMs` (default 10 s, at most 30 s), then
 *   terminates the thread.
 * - Memory: a process whose `memoryMb` is more than what is left of the worker's budget (`SHADE_PROCESSES_MEMORY_MB`)
 *   is not started: `failed`, with the reason as its last error. Never silent.
 * - Singleton: the lease `process:<plugin>:<process>` (30 s, renewed every 10 s while held). A lost lease stops the
 *   process at once (so at most one TTL of overlap), and the worker waits in standby; it is held through backoff, and
 *   given up when the process fails, is stopped or the worker stops, so another worker may take it at once.
 * - Every change goes to `onStatus`, one at a time and in order (the API writes `plugin_process_status`).
 */

/** A process's state (`plugin_process_status.status`). */
export type ProcessStatus = 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'

/**
 * A plugin's process: the manifest part `processes` (`ShadePlugin.processes`), trusted plugins only, with its
 * parameters in the `process` capability under the same name.
 */
export interface PluginProcess {
  /** A short name, unique in the plugin: `[a-z][a-z0-9-]*`, the key of its parameters in `capabilities.process.processes`. */
  name: string
  /**
   * Runs until `signal` aborts, then returns within the process's `stopTimeoutMs` (after that its worker thread is
   * terminated). Resolving or throwing before that counts as a crash: it is restarted with backoff. Runs in a worker
   * thread of the worker container role, as the plugin's own actor (`ctx`), which may do what `uses` lists and
   * nothing more. SHADE measures its health from its status and restarts.
   */
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
}

/** A worker thread running one process, as `apps/api` makes it (`node:worker_threads`). */
export interface ProcessThread {
  /** Settles once the thread ended: its exit code, and the error it ended with when there was one. */
  readonly exited: Promise<{ code: number, error?: string }>
  /** Called at the thread's 'ready' and at every heartbeat. */
  onHeartbeat(listener: () => void): void
  /** Called when the states of the process's long-lived connections change (decision 0010 point 28): all of them, each time. */
  onConnections?(listener: (connections: ConnectionStatus[]) => void): void
  /** Posts 'stop' (the worker thread aborts its signal). */
  stop(): void
  terminate(): Promise<void>
}

/** What a thread is made for. */
export interface ProcessThreadSpec {
  plugin: string
  process: string
  /** The thread's V8 heap (`resourceLimits.maxOldGenerationSizeMb`). */
  memoryMb: number
  /** A singleton's lease token, for writes that must not race a takeover (`ctx.leaseToken`). */
  leaseToken?: number
}

/** Makes a worker thread for one process. */
export type ThreadFactory = (spec: ProcessThreadSpec) => ProcessThread

/** One change of a process's state, written to `plugin_process_status` by the API. */
export interface ProcessStatusChange {
  plugin: string
  process: string
  /** The worker that runs (or waits to run) it. */
  holder: string
  mode: ProcessParams['mode']
  status: ProcessStatus
  restarts: number
  /** The last crash, or why it could not start; the writer scrubs it. Null while it never failed. */
  lastError: string | null
  lastErrorAt: number | null
  /** When its current (or last) thread started. */
  startedAt: number | null
  /** A note beside the status, such as "standby on <holder>" for a singleton another worker runs. */
  note: string | null
  /** The process's long-lived connections and their states (decision 0010 point 28.4); none while it is not running. */
  connections: ConnectionStatus[]
  at: number
}

/** A crash, for the error log (`plugin:<name>`, scope `process:<process>`). */
export interface ProcessCrash {
  plugin: string
  process: string
  holder: string
  error: string
  /** The restarts counted with this crash. */
  restarts: number
}

/** What a supervisor should run: a plugin's process with its parameters, defaults filled in. */
export interface WantedProcess {
  plugin: string
  process: string
  params: Required<ProcessParams>
}

export interface SupervisorOptions {
  threads: ThreadFactory
  leases: Leases
  /** This worker's id (host name + pid + a random part). */
  holder: string
  /** The timers' clock (tests: `manualClock`). */
  clock?: CoordinationClock
  /** The backoff's jitter (default `Math.random`). */
  random?: () => number
  /** Each change, one at a time and in order: the API writes `plugin_process_status`. */
  onStatus: (change: ProcessStatusChange) => Promise<void>
  /** Each crash: the API records it in the error log. */
  onCrash?: (crash: ProcessCrash) => void
  /** A status that could not be written, or a lease that could not be read; the supervisor goes on. */
  onError?: (error: unknown) => void
  /** `SHADE_PROCESSES_MEMORY_MB`: the sum of processes' `memoryMb` this worker may run at once. */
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
/** A process's parameters when it gives none (the `process` capability, decision 0010 point 16). */
export const PROCESS_DEFAULTS = { memoryMb: 64, stopTimeoutMs: 10_000, maxRestarts: 10 } as const

/** A process's parameters with the defaults filled in. */
export function withProcessDefaults(params: ProcessParams): Required<ProcessParams> {
  return {
    mode: params.mode,
    memoryMb: params.memoryMb ?? PROCESS_DEFAULTS.memoryMb,
    stopTimeoutMs: params.stopTimeoutMs ?? PROCESS_DEFAULTS.stopTimeoutMs,
    maxRestarts: params.maxRestarts ?? PROCESS_DEFAULTS.maxRestarts
  }
}

/** A singleton's lease name. */
export const processLeaseName = (plugin: string, process: string) => `process:${plugin}:${process}`

/** Said when a process would not fit in what is left of the worker's memory budget. */
export const noMemoryLeft = (needs: number, free: number) => `No memory left on this worker: needs ${needs} MB, ${free} MB free`

/** One process on this worker. */
interface Entry {
  key: string
  wanted: WantedProcess
  status: ProcessStatus
  restarts: number
  lastError: string | null
  lastErrorAt: number | null
  startedAt: number | null
  note: string | null
  connections: ConnectionStatus[]
  /** No longer wanted, or the supervisor stopped: nothing starts it again. */
  removed: boolean
  /** Changes on every thread started and every stop, so callbacks of an earlier thread do nothing. */
  generation: number
  thread?: ProcessThread | undefined
  /** The memory the live thread holds of the budget. */
  reservedMb: number
  /** Being stopped on purpose: its exit is no crash. */
  stopping: boolean
  /** Why the supervisor ended it (heartbeat missed): its crash's error. */
  crashReason?: string | undefined
  lease?: Lease | undefined
  leaseStop?: AbortController | undefined
  /** The backoff's or standby's timer. */
  timer?: unknown
  watchdog?: unknown
  stable?: unknown
  /** Its operations (start, stop, restart), one at a time. */
  queue: Promise<void>
  /** What was last sent to `onStatus`. */
  sent?: string
}

/** Runs the plugins' processes on one worker (the plugin platform design §4.4). */
export class ProcessSupervisor {
  readonly #options: SupervisorOptions
  readonly #clock: CoordinationClock
  readonly #random: () => number
  readonly #entries = new Map<string, Entry>()
  /** The status writes, one at a time and in order. */
  #writes: Promise<void> = Promise.resolve()
  #stopped = false

  constructor(options: SupervisorOptions) {
    this.#options = options
    this.#clock = options.clock ?? systemClock
    this.#random = options.random ?? Math.random
  }

  /**
   * Brings running processes in line with what should run (plugins on, capability active, trusted): starts what is
   * new, stops what is no longer wanted, and starts again with new parameters what changed. A process that failed
   * stays failed while it is still wanted. Resolves once each change was carried out (starts begun, stops ended).
   */
  async sync(wanted: readonly WantedProcess[]): Promise<void> {
    if (this.#stopped) return
    const keys = new Set<string>()
    const work: Promise<void>[] = []
    for (const process of wanted) {
      const key = `${process.plugin}:${process.process}`
      if (keys.has(key)) throw new Error(`Process ${key} is wanted twice`)
      keys.add(key)
      const existing = this.#entries.get(key)
      if (!existing) {
        const entry: Entry = { key, wanted: process, status: 'stopped', restarts: 0, lastError: null, lastErrorAt: null, startedAt: null, note: null, connections: [], removed: false, generation: 0, reservedMb: 0, stopping: false, queue: Promise.resolve() }
        this.#entries.set(key, entry)
        work.push(this.#enqueue(entry, () => this.#launch(entry)))
      } else if (JSON.stringify(existing.wanted.params) !== JSON.stringify(process.params)) {
        // New parameters (more memory, another mode): started again with them, its restarts counted afresh.
        work.push(this.#enqueue(existing, async () => {
          await this.#halt(existing)
          this.#giveUpLease(existing)
          existing.wanted = process
          existing.restarts = 0
          await this.#launch(existing)
        }))
      }
    }
    for (const [key, entry] of this.#entries) {
      if (keys.has(key)) continue
      this.#entries.delete(key)
      entry.removed = true
      work.push(this.#enqueue(entry, () => this.#retire(entry)))
    }
    await Promise.all(work)
  }

  /**
   * An admin's Restart: starts the process again on this worker, with its restarts back at 0, whatever its state (a
   * failed one too). A singleton in standby tries the lease at once. Nothing when this worker doesn't run it.
   */
  async restart(plugin: string, process: string): Promise<void> {
    const entry = this.#entries.get(`${plugin}:${process}`)
    if (!entry || this.#stopped) return
    await this.#enqueue(entry, async () => {
      await this.#halt(entry)
      entry.restarts = 0
      await this.#launch(entry)
    })
  }

  /** Graceful shutdown: stops every process (posts stop, waits its stop timeout, terminates) and gives up its lease. */
  async stopAll(): Promise<void> {
    this.#stopped = true
    const entries = [...this.#entries.values()]
    this.#entries.clear()
    await Promise.all(entries.map((entry) => {
      entry.removed = true
      return this.#enqueue(entry, () => this.#retire(entry))
    }))
    await this.#writes
  }

  /** The processes on this worker and their states, for `/health` and tests. */
  summary(): { plugin: string, process: string, status: ProcessStatus, restarts: number }[] {
    return [...this.#entries.values()].map(entry => ({ plugin: entry.wanted.plugin, process: entry.wanted.process, status: entry.status, restarts: entry.restarts }))
  }

  /** Runs `work` on the entry after what is queued before it. */
  #enqueue(entry: Entry, work: () => Promise<void>): Promise<void> {
    const next = entry.queue.then(work, work)
    entry.queue = next.catch((error: unknown) => this.#options.onError?.(error))
    return entry.queue
  }

  /** The budget the live threads hold. */
  #usedMb(): number {
    let used = 0
    for (const entry of this.#entries.values()) used += entry.reservedMb
    return used
  }

  /** Starts a thread for the entry: the lease first for a singleton, then the budget. */
  #launch(entry: Entry): Promise<void> {
    // A start, or a restart after a crash (`restarts` above 0), is a span of its own (decision 0019 point 11.3).
    const { plugin, process } = entry.wanted
    return span(entry.restarts > 0 ? 'process restart' : 'process start', { plugin, process, restarts: entry.restarts }, () => this.#launchThread(entry), { root: true })
  }

  async #launchThread(entry: Entry): Promise<void> {
    this.#clearTimer(entry)
    if (this.#stopped || entry.removed) return
    const { plugin, process, params } = entry.wanted
    const generation = ++entry.generation
    if (params.mode === 'singleton' && !entry.lease) {
      const name = processLeaseName(plugin, process)
      const controller = new AbortController()
      let lease: Lease | null = null
      try {
        lease = await this.#options.leases.hold(name, PROCESS_LEASE_TTL_MS, this.#options.holder, controller.signal)
      } catch (error) {
        this.#options.onError?.(error)
      }
      if (entry.generation !== generation || this.#stopped || entry.removed) {
        controller.abort()
        return
      }
      if (!lease) {
        // Another worker runs it: this one waits, and tries again in 10 seconds.
        const other = await this.#options.leases.holderOf(name).catch(() => null)
        if (entry.generation !== generation || this.#stopped || entry.removed) return
        this.#set(entry, { status: 'stopped', note: other ? `standby on ${other.holder}` : 'standby' })
        entry.timer = this.#clock.setTimeout(() => {
          entry.timer = undefined
          // While another worker still holds the lease, the retry is no start (and no span every 10 seconds).
          void this.#enqueue(entry, async () => {
            const holder = await this.#options.leases.holderOf(name).catch(() => null)
            return holder && holder.holder !== this.#options.holder ? this.#launchThread(entry) : this.#launch(entry)
          })
        }, PROCESS_STANDBY_RETRY_MS)
        return
      }
      entry.lease = lease
      entry.leaseStop = controller
      const lost = () => {
        if (entry.lease !== lease) return
        void this.#enqueue(entry, () => this.#leaseLost(entry, lease))
      }
      if (lease.lost.aborted) lost()
      else lease.lost.addEventListener('abort', lost, { once: true })
    }
    // What is left of the budget: never started past it, and never silently.
    const free = this.#options.budgetMb - this.#usedMb()
    if (params.memoryMb > free) {
      this.#giveUpLease(entry)
      this.#set(entry, { status: 'failed', note: null, lastError: noMemoryLeft(params.memoryMb, Math.max(0, free)), lastErrorAt: this.#clock.now() })
      return
    }
    this.#set(entry, { status: 'starting', note: null, startedAt: this.#clock.now() })
    let thread: ProcessThread
    try {
      thread = this.#options.threads({ plugin, process, memoryMb: params.memoryMb, ...(entry.lease ? { leaseToken: entry.lease.token } : {}) })
    } catch (error) {
      this.#crashed(entry, generation, error instanceof Error ? error.message : String(error))
      return
    }
    entry.thread = thread
    entry.reservedMb = params.memoryMb
    thread.onHeartbeat(() => this.#beat(entry, generation))
    thread.onConnections?.((connections) => {
      if (entry.generation === generation && !entry.stopping && entry.thread === thread) this.#set(entry, { connections })
    })
    this.#watch(entry, generation)
    thread.exited.then(
      result => this.#exited(entry, generation, result),
      (error: unknown) => this.#exited(entry, generation, { code: 1, error: error instanceof Error ? error.message : String(error) })
    )
  }

  /** A heartbeat (or 'ready'): running, the watchdog set again, and the clock towards "stable" started. */
  #beat(entry: Entry, generation: number): void {
    if (entry.generation !== generation || entry.stopping || !entry.thread) return
    this.#watch(entry, generation)
    if (entry.status !== 'starting') return
    this.#set(entry, { status: 'running' })
    entry.stable = this.#clock.setTimeout(() => {
      entry.stable = undefined
      if (entry.generation === generation && entry.status === 'running' && entry.restarts > 0) this.#set(entry, { restarts: 0 })
    }, PROCESS_STABLE_MS)
  }

  /** Terminates the thread when no heartbeat comes for 15 seconds: it stopped answering. */
  #watch(entry: Entry, generation: number): void {
    if (entry.watchdog !== undefined) this.#clock.clearTimeout(entry.watchdog)
    entry.watchdog = this.#clock.setTimeout(() => {
      entry.watchdog = undefined
      const thread = entry.thread
      if (entry.generation !== generation || entry.stopping || !thread) return
      entry.crashReason = `The process stopped answering: no heartbeat for ${(PROCESS_HEARTBEAT_MS * PROCESS_MISSED_HEARTBEATS) / 1000} seconds`
      void thread.terminate().catch((error: unknown) => this.#options.onError?.(error))
    }, PROCESS_HEARTBEAT_MS * PROCESS_MISSED_HEARTBEATS)
  }

  /** The thread ended: on purpose (a stop), or a crash. */
  #exited(entry: Entry, generation: number, result: { code: number, error?: string }): void {
    if (entry.generation !== generation) return
    this.#clearRunTimers(entry)
    entry.thread = undefined
    entry.reservedMb = 0
    entry.connections = []
    if (entry.stopping) return
    const reason = entry.crashReason
      ?? result.error
      ?? (result.code === 0 ? 'The process ended by itself: a process runs until it is stopped' : `The process's worker thread exited with code ${result.code}`)
    this.#crashed(entry, generation, reason)
  }

  /** A crash: counted, then backoff, or failed past the process's maximum restarts. */
  #crashed(entry: Entry, generation: number, error: string): void {
    entry.crashReason = undefined
    entry.thread = undefined
    entry.reservedMb = 0
    entry.connections = []
    if (this.#stopped || entry.removed) return
    const restarts = entry.restarts + 1
    const { plugin, process, params } = entry.wanted
    this.#options.onCrash?.({ plugin, process, holder: this.#options.holder, error, restarts })
    const at = this.#clock.now()
    if (restarts > params.maxRestarts) {
      this.#giveUpLease(entry)
      this.#set(entry, { status: 'failed', restarts, lastError: error, lastErrorAt: at, note: null })
      return
    }
    this.#set(entry, { status: 'backoff', restarts, lastError: error, lastErrorAt: at, note: null })
    entry.timer = this.#clock.setTimeout(() => {
      entry.timer = undefined
      if (entry.generation !== generation) return
      void this.#enqueue(entry, () => this.#launch(entry))
    }, backoffDelay(restarts, this.#random))
  }

  /** The singleton's lease was lost (another worker may run it now): stopped at once, then standby. */
  async #leaseLost(entry: Entry, lease: Lease): Promise<void> {
    if (entry.lease !== lease) return
    entry.lease = undefined
    entry.leaseStop = undefined
    if (this.#stopped || entry.removed) return
    await this.#halt(entry)
    this.#set(entry, { status: 'stopped', note: 'lease lost: another worker may run it' })
    entry.timer = this.#clock.setTimeout(() => {
      entry.timer = undefined
      void this.#enqueue(entry, () => this.#launch(entry))
    }, PROCESS_STANDBY_RETRY_MS)
  }

  /** No longer wanted, or the supervisor stopped: stopped, its lease given up. */
  async #retire(entry: Entry): Promise<void> {
    await this.#halt(entry)
    this.#giveUpLease(entry)
    this.#set(entry, { status: 'stopped', note: null })
  }

  /**
   * Stops the running thread gracefully, if there is one: posts stop, waits the stop timeout, then terminates. Cancels
   * a pending start (backoff, standby). Keeps the lease.
   */
  #halt(entry: Entry): Promise<void> {
    const { plugin, process } = entry.wanted
    return span('process stop', { plugin, process }, () => this.#haltThread(entry), { root: true })
  }

  async #haltThread(entry: Entry): Promise<void> {
    entry.generation++
    this.#clearTimer(entry)
    this.#clearRunTimers(entry)
    const thread = entry.thread
    if (!thread) return
    entry.stopping = true
    try {
      thread.stop()
      let timer: unknown
      const waited = new Promise<'timeout'>((resolve) => {
        timer = this.#clock.setTimeout(() => resolve('timeout'), entry.wanted.params.stopTimeoutMs)
      })
      const ended = thread.exited.then(() => 'exited' as const, () => 'exited' as const)
      const outcome = await Promise.race([ended, waited])
      this.#clock.clearTimeout(timer)
      if (outcome === 'timeout') {
        await thread.terminate().catch((error: unknown) => this.#options.onError?.(error))
        await ended
      }
    } finally {
      entry.thread = undefined
      entry.reservedMb = 0
      entry.connections = []
      entry.stopping = false
    }
  }

  /** Gives the singleton's lease up, so another worker may take it at once. */
  #giveUpLease(entry: Entry): void {
    const controller = entry.leaseStop
    entry.lease = undefined
    entry.leaseStop = undefined
    controller?.abort()
  }

  #clearTimer(entry: Entry): void {
    if (entry.timer !== undefined) this.#clock.clearTimeout(entry.timer)
    entry.timer = undefined
  }

  #clearRunTimers(entry: Entry): void {
    if (entry.watchdog !== undefined) this.#clock.clearTimeout(entry.watchdog)
    if (entry.stable !== undefined) this.#clock.clearTimeout(entry.stable)
    entry.watchdog = undefined
    entry.stable = undefined
  }

  /** Changes the entry's state and sends it to `onStatus` when it differs from what was last sent. */
  #set(entry: Entry, change: Partial<Pick<Entry, 'status' | 'restarts' | 'lastError' | 'lastErrorAt' | 'startedAt' | 'note' | 'connections'>>): void {
    Object.assign(entry, change)
    const { plugin, process, params } = entry.wanted
    const status: ProcessStatusChange = {
      plugin,
      process,
      holder: this.#options.holder,
      mode: params.mode,
      status: entry.status,
      restarts: entry.restarts,
      lastError: entry.lastError,
      lastErrorAt: entry.lastErrorAt,
      startedAt: entry.startedAt,
      note: entry.note,
      connections: entry.connections,
      at: this.#clock.now()
    }
    const sent = JSON.stringify([status.status, status.restarts, status.lastError, status.lastErrorAt, status.startedAt, status.note, status.connections])
    if (sent === entry.sent) return
    entry.sent = sent
    this.#writes = this.#writes.then(() => this.#options.onStatus(status)).catch((error: unknown) => this.#options.onError?.(error))
  }
}
