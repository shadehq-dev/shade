import { randomUUID } from 'node:crypto'
import type { Cache, CoordinationPorts, Counters, Messages, QueuedJob, ShadeChannel, ShadeMessage, WorkQueue } from '../ports.ts'
import { memoryBreakers } from './breakers.ts'
import { checkTtl, leasesOn, leaseValue, systemClock, type CoordinationClock, type LeaseStore } from './leases.ts'

/*
 * The ports for work in flight in memory (decision 0007 point 3), for tests and core's unit tests: the same semantics
 * as the Redis driver (`apps/api/src/redis/driver.ts`), with a clock a test can drive. One contract suite
 * (`contract.ts`) runs against both. Values go through JSON on the way in and out, as they do through Redis, so a
 * test never shares an object with what it stored.
 */

/** A clock that only moves when a test moves it. */
export interface ManualClock extends CoordinationClock {
  /** Moves the time on by `ms`, running each timer that comes due in order, and lets what they started settle. */
  advance(ms: number): Promise<void>
}

/** Lets promises and their follow-ups settle (a macrotask turn). */
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

/** A clock at `start` that a test moves with `advance`. */
export function manualClock(start = 1_000_000): ManualClock {
  let now = start
  let next = 0
  const timers = new Map<number, { at: number, run: () => void }>()
  return {
    now: () => now,
    setTimeout(run, ms) {
      const id = ++next
      timers.set(id, { at: now + Math.max(0, ms), run })
      return id
    },
    clearTimeout(timer) {
      timers.delete(timer as number)
    },
    async advance(ms) {
      const end = now + ms
      for (;;) {
        await settle()
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0]
        if (!due) break
        timers.delete(due[0])
        now = Math.max(now, due[1].at)
        due[1].run()
      }
      now = end
      await settle()
    }
  }
}

/** The memory ports, and what a test does to them that Redis does on its own. */
export interface MemoryCoordination extends CoordinationPorts {
  /** As if the connection to Redis was lost and came back: every subscriber's `onReconnect` runs. */
  reconnect(): void
  /**
   * As if Redis restarted and kept nothing (the deploy template's Valkey keeps no data on disk): every key and queue is
   * gone. The lease tokens' counter stays, so a new holder's token is still higher, as the Redis driver's is from
   * Redis's clock.
   */
  restart(): void
}

const copy = <T>(value: unknown): T => (value === undefined ? null : JSON.parse(JSON.stringify(value))) as T

/**
 * How long a queue's dedupe key holds after its job was added, retried or postponed. A wait between tries is at most
 * an hour (with jitter) and an open breaker's at most minutes, so the key holds for as long as the job is in flight.
 */
export const DEDUPE_TTL_MS = 86_400_000

/** A queue's dedupe key: one line of text, so the Redis driver can store it beside the job. */
export function checkDedupeKey(key: string | undefined): string | undefined {
  if (key !== undefined && (!key || /[\r\n]/.test(key))) throw new Error('A dedupe key is one line of text, not empty')
  return key
}

/** The longest `data` a message carries (a socket message, decision 0014 point 15: 64 KB of JSON, with its envelope). */
const MESSAGE_DATA_MAX = 66_000

/**
 * A message as it travels: `kind` and `version` (a re-read signal, never the truth), and for a socket topic's message
 * its `data` text. Null for anything else.
 */
export function readMessage(value: unknown): ShadeMessage | null {
  if (!value || typeof value !== 'object') return null
  const { kind, version, data } = value as Record<string, unknown>
  if (typeof kind !== 'string' || (version !== undefined && typeof version !== 'string')) return null
  if (data !== undefined && (typeof data !== 'string' || data.length > MESSAGE_DATA_MAX)) return null
  return { kind, ...(version === undefined ? {} : { version }), ...(data === undefined ? {} : { data }) }
}

/** The six ports (leases, queue, messages, counters, cache, breakers) in memory, for one test. */
export function memoryCoordination(clock: CoordinationClock = systemClock): MemoryCoordination {
  /** Keys with an expiry, as Redis keeps them. */
  const keys = new Map<string, { value: string, expiresAt: number }>()
  const read = (key: string) => {
    const found = keys.get(key)
    if (found && found.expiresAt <= clock.now()) keys.delete(key)
    return found && found.expiresAt > clock.now() ? found : undefined
  }
  const tokens = new Map<string, number>()

  const store: LeaseStore = {
    async take(name, ttlMs, holder) {
      const token = (tokens.get(name) ?? 0) + 1
      tokens.set(name, token)
      if (read(`lease:${name}`)) return null
      keys.set(`lease:${name}`, { value: leaseValue(holder, token), expiresAt: clock.now() + ttlMs })
      return token
    },
    async extend(name, value, ttlMs) {
      const found = read(`lease:${name}`)
      if (found?.value !== value) return false
      found.expiresAt = clock.now() + ttlMs
      return true
    },
    async drop(name, value) {
      if (read(`lease:${name}`)?.value === value) keys.delete(`lease:${name}`)
    },
    async read(name) {
      const found = read(`lease:${name}`)
      return found ? { value: found.value, ttlMs: found.expiresAt - clock.now() } : null
    },
    async claim(name, ttlMs, holder) {
      if (read(`once:${name}`)) return false
      keys.set(`once:${name}`, { value: holder, expiresAt: clock.now() + ttlMs })
      return true
    }
  }

  interface StoredJob { job: QueuedJob, dedupeKey?: string | undefined }
  interface Queue {
    ready: StoredJob[]
    delayed: { at: number, stored: StoredJob }[]
    claimed: Map<string, { stored: StoredJob, consumer: string, at: number }>
  }
  const queues = new Map<string, Queue>()
  const queueOf = (name: string) => {
    let queue = queues.get(name)
    if (!queue) queues.set(name, queue = { ready: [], delayed: [], claimed: new Map() })
    return queue
  }
  const promote = (queue: Queue) => {
    const due = queue.delayed.filter(entry => entry.at <= clock.now()).sort((a, b) => a.at - b.at)
    queue.delayed = queue.delayed.filter(entry => !due.includes(entry))
    queue.ready.push(...due.map(entry => entry.stored))
  }
  const releaseDedupe = (queue: string, key: string | undefined) => {
    if (key !== undefined) keys.delete(`queue:${queue}:dedupe:${key}`)
  }
  /** A job retried or postponed is still in flight: its dedupe key holds as long again. */
  const holdDedupe = (queue: string, key: string | undefined) => {
    const found = key === undefined ? undefined : read(`queue:${queue}:dedupe:${key}`)
    if (found) found.expiresAt = clock.now() + DEDUPE_TTL_MS
  }

  const queue: WorkQueue = {
    async add(name, payload, options = {}) {
      const dedupeKey = checkDedupeKey(options.dedupeKey)
      const id = randomUUID()
      if (dedupeKey !== undefined) {
        const existing = read(`queue:${name}:dedupe:${dedupeKey}`)
        if (existing) return existing.value
        keys.set(`queue:${name}:dedupe:${dedupeKey}`, { value: id, expiresAt: clock.now() + DEDUPE_TTL_MS })
      }
      const stored: StoredJob = { job: { id, queue: name, payload: copy(payload), attempt: 1, enqueuedAt: clock.now() }, dedupeKey }
      const delayMs = options.delayMs ?? 0
      if (delayMs > 0) queueOf(name).delayed.push({ at: clock.now() + delayMs, stored })
      else queueOf(name).ready.push(stored)
      return id
    },
    async claim(name, consumer, { max, visibilityMs }) {
      const queue = queueOf(name)
      promote(queue)
      const claimed: StoredJob[] = []
      // Claimed before and never acked within `visibilityMs` (its consumer died): back to work, as XAUTOCLAIM does.
      for (const entry of queue.claimed.values()) {
        if (claimed.length >= max) break
        if (entry.at + visibilityMs > clock.now()) continue
        entry.consumer = consumer
        entry.at = clock.now()
        // A claim that ran out counts as a try (its handler may have stopped the worker), as Redis's delivery count does.
        entry.stored.job.attempt++
        claimed.push(entry.stored)
      }
      while (claimed.length < max && queue.ready.length) {
        const stored = queue.ready.shift()!
        queue.claimed.set(stored.job.id, { stored, consumer, at: clock.now() })
        claimed.push(stored)
      }
      return claimed.map(stored => copy<QueuedJob>(stored.job))
    },
    async ack(name, id) {
      const queue = queueOf(name)
      const entry = queue.claimed.get(id)
      if (!entry) return
      queue.claimed.delete(id)
      releaseDedupe(name, entry.stored.dedupeKey)
    },
    async retry(name, job, delayMs) {
      const queue = queueOf(name)
      const entry = queue.claimed.get(job.id)
      if (!entry) return
      queue.claimed.delete(job.id)
      const stored: StoredJob = { job: { ...entry.stored.job, attempt: job.attempt + 1 }, dedupeKey: entry.stored.dedupeKey }
      queue.delayed.push({ at: clock.now() + Math.max(0, delayMs), stored })
      holdDedupe(name, stored.dedupeKey)
    },
    async postpone(name, job, delayMs) {
      const queue = queueOf(name)
      const entry = queue.claimed.get(job.id)
      if (!entry) return
      queue.claimed.delete(job.id)
      const stored: StoredJob = { job: { ...entry.stored.job, attempt: job.attempt, postponedSince: job.postponedSince ?? clock.now() }, dedupeKey: entry.stored.dedupeKey }
      queue.delayed.push({ at: clock.now() + Math.max(0, delayMs), stored })
      holdDedupe(name, stored.dedupeKey)
    },
    async release(name, job, delayMs = 0) {
      const queue = queueOf(name)
      const entry = queue.claimed.get(job.id)
      if (!entry) return
      queue.claimed.delete(job.id)
      const stored: StoredJob = { job: { ...entry.stored.job, attempt: job.attempt }, dedupeKey: entry.stored.dedupeKey }
      if (delayMs > 0) {
        queue.delayed.push({ at: clock.now() + delayMs, stored })
        holdDedupe(name, stored.dedupeKey)
      } else {
        queue.ready.push(stored)
      }
    },
    async depth(name) {
      const queue = queueOf(name)
      return { ready: queue.ready.length, delayed: queue.delayed.length, claimed: queue.claimed.size }
    },
    async holds(name, dedupeKey) {
      return !!read(`queue:${name}:dedupe:${checkDedupeKey(dedupeKey)}`)
    }
  }

  const subscribers = new Map<ShadeChannel, Set<{ handler: (message: ShadeMessage) => void, onReconnect?: (() => void) | undefined }>>()
  const messages: Messages = {
    async publish(channel, message) {
      const sent = readMessage(copy(message))
      if (!sent) throw new Error('A message is { kind, version? }: it says "re-read", never the truth')
      // Delivered after publish returns, as Redis does.
      for (const subscriber of [...subscribers.get(channel) ?? []]) queueMicrotask(() => subscriber.handler(copy(sent)))
    },
    async subscribe(channel, handler, onReconnect) {
      const subscriber = { handler, onReconnect }
      let set = subscribers.get(channel)
      if (!set) subscribers.set(channel, set = new Set())
      set.add(subscriber)
      return async () => {
        subscribers.get(channel)?.delete(subscriber)
      }
    }
  }

  const counters: Counters = {
    async hit(key, { limit, windowMs }) {
      const window = checkTtl(windowMs)
      const found = read(`counter:${key}`)
      const count = found ? Number(found.value) + 1 : 1
      const expiresAt = found?.expiresAt ?? clock.now() + window
      keys.set(`counter:${key}`, { value: String(count), expiresAt })
      return { count, allowed: count <= limit, resetAt: expiresAt }
    },
    async peek(key) {
      const found = read(`counter:${key}`)
      return found ? Number(found.value) : 0
    },
    async reset(key) {
      keys.delete(`counter:${key}`)
    },
    async keys(prefix) {
      return [...keys.keys()].filter(key => key.startsWith(`counter:${prefix}`) && read(key)).map(key => key.slice('counter:'.length))
    }
  }

  /** Each cache group's keys, in the order they were last written (as Redis's sorted set by write time). */
  const cacheGroups = new Map<string, Map<string, number>>()
  let writes = 0
  const cache: Cache = {
    async get<T>(key: string) {
      const found = read(`cache:${key}`)
      return found ? JSON.parse(found.value) as T : null
    },
    async set(key, value, ttlMs, options = {}) {
      keys.set(`cache:${key}`, { value: JSON.stringify(value ?? null), expiresAt: clock.now() + checkTtl(ttlMs) })
      const group = options.group
      if (!group) return
      let members = cacheGroups.get(group.name)
      if (!members) {
        members = new Map()
        cacheGroups.set(group.name, members)
      }
      members.set(key, ++writes)
      while (members.size > group.limit) {
        const [oldest] = [...members.entries()].sort((a, b) => a[1] - b[1])[0]!
        members.delete(oldest)
        keys.delete(`cache:${oldest}`)
      }
    },
    async delete(key, options = {}) {
      keys.delete(`cache:${key}`)
      if (options.group) cacheGroups.get(options.group)?.delete(key)
    },
    async take<T>(key: string) {
      const found = read(`cache:${key}`)
      keys.delete(`cache:${key}`)
      return found ? JSON.parse(found.value) as T : null
    }
  }

  return {
    leases: leasesOn(store, clock),
    queue,
    messages,
    counters,
    cache,
    breakers: memoryBreakers(clock),
    restart() {
      keys.clear()
      queues.clear()
      cacheGroups.clear()
    },
    reconnect() {
      for (const set of subscribers.values()) {
        for (const subscriber of set) if (subscriber.onReconnect) queueMicrotask(subscriber.onReconnect)
      }
    }
  }
}
