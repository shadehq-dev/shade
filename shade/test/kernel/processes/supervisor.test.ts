import { describe, expect, it } from 'vitest'
import { leasesOn, leaseValue, type CoordinationClock, type LeaseStore } from '../../../kernel/coordination/leases.ts'
import { manualClock, type ManualClock } from '../../../kernel/coordination/memory.ts'
import type { ConnectionStatus, Leases } from '../../../kernel/ports.ts'
import {
  PROCESS_LEASE_TTL_MS,
  PROCESS_STABLE_MS,
  ProcessSupervisor,
  withProcessDefaults,
  type ProcessStatusChange,
  type ProcessThread,
  type ProcessThreadSpec,
  type SupervisorOptions,
  type WantedProcess
} from '../../../kernel/processes/supervisor.ts'

/*
 * The process supervisor (decision 0013 point 12; module platform design §4.4, §4.5, §8), with fake threads and a
 * test clock: the state machine and its numbers, the heartbeat, the stop timeout, the memory budget, and singleton
 * processes on leases across workers.
 */

/** A worker thread the test drives: it beats, crashes and ends when told. */
class FakeThread implements ProcessThread {
  readonly exited: Promise<{ code: number, error?: string }>
  readonly spec: ProcessThreadSpec
  stopped = false
  terminated = false
  ended = false
  #end: (result: { code: number, error?: string }) => void = () => {}
  readonly #listeners: (() => void)[] = []
  readonly #connectionListeners: ((connections: ConnectionStatus[]) => void)[] = []
  readonly #obeysStop: boolean

  constructor(spec: ProcessThreadSpec, obeysStop: boolean) {
    this.spec = spec
    this.#obeysStop = obeysStop
    this.exited = new Promise((resolve) => {
      this.#end = resolve
    })
  }

  onHeartbeat(listener: () => void): void {
    this.#listeners.push(listener)
  }

  onConnections(listener: (connections: ConnectionStatus[]) => void): void {
    this.#connectionListeners.push(listener)
  }

  /** The process's connections changed (its thread told the supervisor). */
  connections(connections: ConnectionStatus[]): void {
    for (const listener of this.#connectionListeners) listener(connections)
  }

  beat(): void {
    for (const listener of this.#listeners) listener()
  }

  exit(code: number, error?: string): void {
    if (this.ended) return
    this.ended = true
    this.#end(error === undefined ? { code } : { code, error })
  }

  stop(): void {
    this.stopped = true
    // A process that honours its signal ends on its own (exit code 0).
    if (this.#obeysStop) queueMicrotask(() => this.exit(0))
  }

  async terminate(): Promise<void> {
    this.terminated = true
    this.exit(1, 'terminated')
  }
}

/** The threads a supervisor made, in order. */
function fakeThreads(options: { obeysStop?: boolean } = {}) {
  const made: FakeThread[] = []
  return {
    made,
    factory: (spec: ProcessThreadSpec) => {
      const thread = new FakeThread(spec, options.obeysStop ?? true)
      made.push(thread)
      return thread
    },
    get last(): FakeThread {
      const thread = made.at(-1)
      if (!thread) throw new Error('No thread was made')
      return thread
    }
  }
}

/**
 * Leases shared by the test's workers, in memory with the test's clock; each worker gets its own view, which a test
 * can cut off (`die`): from then on it takes nothing and renews nothing, as a worker Redis no longer hears.
 */
function sharedLeases(clock: CoordinationClock) {
  const keys = new Map<string, { value: string, expiresAt: number }>()
  const tokens = new Map<string, number>()
  const live = (name: string) => {
    const found = keys.get(name)
    if (found && found.expiresAt <= clock.now()) keys.delete(name)
    return keys.get(name)
  }
  const store: LeaseStore = {
    async take(name, ttlMs, holder) {
      const token = (tokens.get(name) ?? 0) + 1
      tokens.set(name, token)
      if (live(name)) return null
      keys.set(name, { value: leaseValue(holder, token), expiresAt: clock.now() + ttlMs })
      return token
    },
    async extend(name, value, ttlMs) {
      const found = live(name)
      if (found?.value !== value) return false
      found.expiresAt = clock.now() + ttlMs
      return true
    },
    async drop(name, value) {
      if (live(name)?.value === value) keys.delete(name)
    },
    async read(name) {
      const found = live(name)
      return found ? { value: found.value, ttlMs: found.expiresAt - clock.now() } : null
    },
    async claim() {
      return true
    }
  }
  return {
    view() {
      let dead = false
      const view: LeaseStore = {
        take: async (...args) => (dead ? null : store.take(...args)),
        extend: async (...args) => (dead ? false : store.extend(...args)),
        drop: async (...args) => (dead ? undefined : store.drop(...args)),
        read: async (...args) => store.read(...args),
        claim: async () => !dead
      }
      return { leases: leasesOn(view, clock), die: () => (dead = true) }
    }
  }
}

/** One worker's supervisor, with its status changes as they were sent. */
function worker(clock: ManualClock, leases: Leases, holder: string, options: Partial<SupervisorOptions> & { obeysStop?: boolean } = {}) {
  const threads = fakeThreads(options)
  const changes: ProcessStatusChange[] = []
  const crashes: string[] = []
  const supervisor = new ProcessSupervisor({
    threads: threads.factory,
    leases,
    holder,
    clock,
    random: () => 0,
    budgetMb: 192,
    onStatus: async (change) => {
      changes.push(change)
    },
    onCrash: crash => crashes.push(crash.error),
    ...options
  })
  /** The states sent, as `status restarts` (and the note, when there is one). */
  const states = () => changes.map(change => `${change.status} ${change.restarts}${change.note ? ` (${change.note})` : ''}`)
  return { supervisor, threads, changes, crashes, states }
}

const process = (name: string, params: Partial<WantedProcess['params']> = {}, plugin = 'readme-cards'): WantedProcess => ({
  plugin,
  process: name,
  params: withProcessDefaults({ mode: 'per-instance', ...params })
})

/** Lets what the supervisor started settle without moving the clock. */
const settle = (clock: ManualClock) => clock.advance(0)

describe('ProcessSupervisor', () => {
  it('starts a process and records starting, then running at its first heartbeat', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, changes, states } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence', { memoryMb: 96 })])
    expect(threads.made).toHaveLength(1)
    expect(threads.last.spec).toEqual({ plugin: 'readme-cards', process: 'presence', memoryMb: 96 })
    await settle(clock)
    expect(states()).toEqual(['starting 0'])
    threads.last.beat()
    await settle(clock)
    expect(states()).toEqual(['starting 0', 'running 0'])
    expect(changes[1]).toMatchObject({ plugin: 'readme-cards', process: 'presence', holder: 'w1', mode: 'per-instance', lastError: null, startedAt: 0 })
    // Later heartbeats change nothing.
    threads.last.beat()
    await clock.advance(5_000)
    expect(states()).toHaveLength(2)
    await supervisor.stopAll()
    expect(states().at(-1)).toBe('stopped 0')
  })

  it('carries the states of the connections of a process into its status, and drops them when it stops or crashes (decision 0014 point 13.4)', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, changes } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence')])
    threads.last.beat()
    const open: ConnectionStatus[] = [{ kind: 'websocket', target: 'wss://feed.example.test', state: 'open', reconnects: 0, lastError: null }]
    threads.last.connections(open)
    await settle(clock)
    expect(changes.at(-1)).toMatchObject({ status: 'running', connections: open })
    // The same states again send nothing new.
    const before = changes.length
    threads.last.connections(open)
    await settle(clock)
    expect(changes).toHaveLength(before)
    threads.last.exit(1, 'boom')
    await settle(clock)
    expect(changes.at(-1)).toMatchObject({ status: 'backoff', connections: [] })
    await supervisor.stopAll()
    expect(changes.at(-1)).toMatchObject({ status: 'stopped', connections: [] })
  })

  it('restarts a crashed process with exponential backoff and records backoff between starts', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, states, changes, crashes } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence')])
    threads.last.beat()
    threads.last.exit(1, 'Discord said no')
    await settle(clock)
    expect(states()).toEqual(['starting 0', 'running 0', 'backoff 1'])
    expect(changes.at(-1)).toMatchObject({ lastError: 'Discord said no', lastErrorAt: 0 })
    expect(crashes).toEqual(['Discord said no'])
    // 1 second, then a new thread.
    await clock.advance(999)
    expect(threads.made).toHaveLength(1)
    await clock.advance(1)
    expect(threads.made).toHaveLength(2)
    // It resolved before it was stopped: a crash too. Then 2 seconds, then 4.
    threads.last.exit(0)
    await clock.advance(1_999)
    expect(threads.made).toHaveLength(2)
    await clock.advance(1)
    expect(threads.made).toHaveLength(3)
    threads.last.exit(1)
    await clock.advance(3_999)
    expect(threads.made).toHaveLength(3)
    await clock.advance(1)
    expect(threads.made).toHaveLength(4)
    expect(states()).toEqual(['starting 0', 'running 0', 'backoff 1', 'starting 1', 'backoff 2', 'starting 2', 'backoff 3', 'starting 3'])
    expect(crashes).toEqual(['Discord said no', 'The process ended by itself: a process runs until it is stopped', 'The process\'s worker thread exited with code 1'])
    await supervisor.stopAll()
  })

  it('resets the restart count after ten minutes of running', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, states } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence')])
    threads.last.exit(1, 'boom')
    await clock.advance(1_000)
    threads.last.beat()
    await settle(clock)
    expect(states().at(-1)).toBe('running 1')
    // Heartbeats keep it alive; after ten minutes of running it counts as stable.
    for (let elapsed = 0; elapsed < PROCESS_STABLE_MS - 5_000; elapsed += 5_000) {
      threads.last.beat()
      await clock.advance(5_000)
    }
    expect(states().at(-1)).toBe('running 1')
    threads.last.beat()
    await clock.advance(5_000)
    expect(states().at(-1)).toBe('running 0')
    // The next crash waits a second again.
    threads.last.exit(1, 'boom')
    await clock.advance(1_000)
    expect(states().slice(-2)).toEqual(['backoff 1', 'starting 1'])
    await supervisor.stopAll()
  })

  it('marks a process failed after its maximum restarts and starts it no more until an admin restarts it', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, states, changes } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence', { maxRestarts: 2 })])
    threads.last.exit(1, 'one')
    await clock.advance(1_000)
    threads.last.exit(1, 'two')
    await clock.advance(2_000)
    threads.last.exit(1, 'three')
    await settle(clock)
    expect(states()).toEqual(['starting 0', 'backoff 1', 'starting 1', 'backoff 2', 'starting 2', 'failed 3'])
    expect(changes.at(-1)).toMatchObject({ status: 'failed', lastError: 'three' })
    // No more starts, however long it waits, nor when the same wish comes again.
    await clock.advance(3_600_000)
    await supervisor.sync([process('presence', { maxRestarts: 2 })])
    expect(threads.made).toHaveLength(3)
    // An admin's Restart: started again, its restarts counted afresh.
    await supervisor.restart('readme-cards', 'presence')
    await settle(clock)
    expect(threads.made).toHaveLength(4)
    expect(states().at(-1)).toBe('starting 0')
    // Restarting what this worker doesn't run does nothing.
    await supervisor.restart('readme-cards', 'other')
    expect(threads.made).toHaveLength(4)
    await supervisor.stopAll()
  })

  it('stops gracefully: aborts the signal, waits the stop timeout, then terminates', async () => {
    const clock = manualClock(0)
    // A process that ignores its signal.
    const stubborn = worker(clock, sharedLeases(clock).view().leases, 'w1', { obeysStop: false })
    await stubborn.supervisor.sync([process('presence', { stopTimeoutMs: 3_000 })])
    stubborn.threads.last.beat()
    const stopping = stubborn.supervisor.sync([])
    await settle(clock)
    expect(stubborn.threads.last.stopped).toBe(true)
    await clock.advance(2_999)
    expect(stubborn.threads.last.terminated).toBe(false)
    await clock.advance(1)
    await stopping
    expect(stubborn.threads.last.terminated).toBe(true)
    expect(stubborn.states()).toEqual(['starting 0', 'running 0', 'stopped 0'])
    // Being stopped is no crash.
    expect(stubborn.crashes).toEqual([])

    // A process that honours its signal ends without being terminated.
    const polite = worker(clock, sharedLeases(clock).view().leases, 'w2')
    await polite.supervisor.sync([process('presence')])
    await polite.supervisor.stopAll()
    expect(polite.threads.last.stopped).toBe(true)
    expect(polite.threads.last.terminated).toBe(false)
    expect(polite.states()).toEqual(['starting 0', 'stopped 0'])
  })

  it('terminates a process whose heartbeat stops for 15 seconds, and counts it as a crash', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, states, changes } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    await supervisor.sync([process('presence')])
    threads.last.beat()
    await clock.advance(10_000)
    threads.last.beat()
    await clock.advance(14_999)
    expect(threads.last.terminated).toBe(false)
    await clock.advance(1)
    expect(threads.made[0]!.terminated).toBe(true)
    expect(states().slice(-1)).toEqual(['backoff 1'])
    expect(changes.at(-1)?.lastError).toBe('The process stopped answering: no heartbeat for 15 seconds')
    // One that never beats at all is ended the same way.
    await clock.advance(1_000)
    await clock.advance(15_000)
    expect(threads.made[1]!.terminated).toBe(true)
    expect(states().at(-1)).toBe('backoff 2')
    await supervisor.stopAll()
  })

  it('refuses to start a process beyond the worker\'s memory budget, with the reason as its status', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, changes } = worker(clock, sharedLeases(clock).view().leases, 'w1', { budgetMb: 96 })
    await supervisor.sync([process('presence', { memoryMb: 64 }), process('sync', { memoryMb: 64 })])
    await settle(clock)
    expect(threads.made.map(thread => thread.spec.process)).toEqual(['presence'])
    expect(changes.find(change => change.process === 'sync')).toMatchObject({ status: 'failed', lastError: 'No memory left on this worker: needs 64 MB, 32 MB free' })
    // Once the first is gone, an admin's Restart finds room.
    await supervisor.sync([process('sync', { memoryMb: 64 })])
    await supervisor.restart('readme-cards', 'sync')
    expect(threads.made.map(thread => thread.spec.process)).toEqual(['presence', 'sync'])
    await supervisor.stopAll()
  })

  it('starts processes when their plugin is switched on and stops them when it is switched off or its capability is skipped', async () => {
    const clock = manualClock(0)
    const { supervisor, threads, states } = worker(clock, sharedLeases(clock).view().leases, 'w1')
    // What the worker wants: the processes of modules that are on, whose process capability is active.
    const wanted = (on: boolean, active: boolean) => (on && active ? [process('presence')] : [])
    await supervisor.sync(wanted(false, true))
    expect(threads.made).toHaveLength(0)
    await supervisor.sync(wanted(true, true))
    expect(threads.made).toHaveLength(1)
    await supervisor.sync(wanted(false, true))
    expect(threads.made[0]!.stopped).toBe(true)
    await supervisor.sync(wanted(true, true))
    expect(threads.made).toHaveLength(2)
    await supervisor.sync(wanted(true, false))
    expect(threads.made[1]!.stopped).toBe(true)
    expect(states()).toEqual(['starting 0', 'stopped 0', 'starting 0', 'stopped 0'])
    // A failed process switched off and on starts again.
    await supervisor.sync([process('presence', { maxRestarts: 1 })])
    threads.last.exit(1)
    await clock.advance(1_000)
    threads.last.exit(1)
    await settle(clock)
    expect(states().at(-1)).toBe('failed 2')
    await supervisor.sync([])
    await supervisor.sync([process('presence', { maxRestarts: 1 })])
    expect(states().at(-1)).toBe('starting 0')
    await supervisor.stopAll()
  })

  it('records each status change in order', async () => {
    const clock = manualClock(0)
    const written: string[] = []
    // A database that takes its time: each write waits a moment, and none overtakes another.
    const { supervisor, threads } = worker(clock, sharedLeases(clock).view().leases, 'w1', {
      onStatus: async (change) => {
        await new Promise(resolve => setTimeout(resolve, change.status === 'starting' ? 20 : 1))
        written.push(`${change.status} ${change.restarts}`)
      }
    })
    await supervisor.sync([process('presence')])
    threads.last.beat()
    threads.last.exit(1, 'boom')
    await clock.advance(1_000)
    threads.last.beat()
    await supervisor.stopAll()
    expect(written).toEqual(['starting 0', 'running 0', 'backoff 1', 'starting 1', 'running 1', 'stopped 1'])
  })
})

describe('ProcessSupervisor: singleton processes (leases)', () => {
  const singleton = (params: Partial<WantedProcess['params']> = {}) => process('presence', { mode: 'singleton', ...params })

  it('runs a singleton process on one worker only', async () => {
    const clock = manualClock(0)
    const leases = sharedLeases(clock)
    const workers = ['w1', 'w2', 'w3'].map(holder => worker(clock, leases.view().leases, holder))
    for (const { supervisor } of workers) await supervisor.sync([singleton()])
    await settle(clock)
    expect(workers.map(({ threads }) => threads.made.length)).toEqual([1, 0, 0])
    expect(workers[0]!.threads.last.spec.leaseToken).toBe(1)
    expect(workers[1]!.states()).toEqual(['stopped 0 (standby on w1)'])
    // Long after, still on one worker: the lease is renewed while it runs, and standby workers keep waiting.
    for (let elapsed = 0; elapsed < 120_000; elapsed += 5_000) {
      workers[0]!.threads.last.beat()
      await clock.advance(5_000)
    }
    expect(workers.map(({ threads }) => threads.made.length)).toEqual([1, 0, 0])
    expect(workers[2]!.states()).toEqual(['stopped 0 (standby on w1)'])
    for (const { supervisor } of workers) await supervisor.stopAll()
  })

  it('starts it on another worker once the first one\'s lease expires', async () => {
    const clock = manualClock(0)
    const leases = sharedLeases(clock)
    const first = leases.view()
    const a = worker(clock, first.leases, 'w1')
    const b = worker(clock, leases.view().leases, 'w2')
    await a.supervisor.sync([singleton()])
    await b.supervisor.sync([singleton()])
    a.threads.last.beat()
    // The first worker drops out of Redis: it can renew nothing more, and its lease runs out.
    first.die()
    for (let elapsed = 0; elapsed < PROCESS_LEASE_TTL_MS + 10_000; elapsed += 5_000) {
      a.threads.last.beat()
      b.threads.made.at(-1)?.beat()
      await clock.advance(5_000)
    }
    expect(b.threads.made).toHaveLength(1)
    expect(b.states().slice(-2)).toEqual(['starting 0', 'running 0'])
    // The first one stopped its own copy as soon as its renewal failed.
    expect(a.threads.last.stopped).toBe(true)
    await a.supervisor.stopAll()
    await b.supervisor.stopAll()
  })

  it('lets a new worker wait while the old one still holds the lease (blue-green), and take over when it releases', async () => {
    const clock = manualClock(0)
    const leases = sharedLeases(clock)
    const old = worker(clock, leases.view().leases, 'old')
    await old.supervisor.sync([singleton()])
    old.threads.last.beat()
    const next = worker(clock, leases.view().leases, 'new')
    await next.supervisor.sync([singleton()])
    expect(next.threads.made).toHaveLength(0)
    expect(next.states()).toEqual(['stopped 0 (standby on old)'])
    // The old worker stops gracefully: it gives the lease up, and the new one takes it at its next try.
    await old.supervisor.stopAll()
    await clock.advance(10_000)
    expect(next.threads.made).toHaveLength(1)
    expect(next.threads.last.spec.leaseToken).toBeGreaterThan(old.threads.last.spec.leaseToken!)
    expect(next.states()).toEqual(['stopped 0 (standby on old)', 'starting 0'])
    await next.supervisor.stopAll()
  })

  it('stops a singleton at once when its lease is lost', async () => {
    const clock = manualClock(0)
    const leases = sharedLeases(clock)
    const view = leases.view()
    const { supervisor, threads, states } = worker(clock, view.leases, 'w1', { obeysStop: false })
    await supervisor.sync([singleton({ stopTimeoutMs: 2_000 })])
    threads.last.beat()
    view.die()
    // The next renewal (10 s) fails: the thread is told to stop at once, and terminated after its stop timeout.
    await clock.advance(10_000)
    expect(threads.last.stopped).toBe(true)
    await clock.advance(2_000)
    expect(threads.last.terminated).toBe(true)
    expect(states().slice(-1)).toEqual(['stopped 0 (lease lost: another worker may run it)'])
    await supervisor.stopAll()
  })
})
