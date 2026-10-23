import { randomUUID } from 'node:crypto'
import { Redis, type RedisOptions } from 'ioredis'
import {
  checkDedupeKey,
  checkTtl,
  DEDUPE_TTL_MS,
  leasesOn,
  leaseValue,
  readMessage,
  type Cache,
  type CoordinationPorts,
  type Counters,
  type LeaseStore,
  type Messages,
  type QueuedJob,
  type ShadeChannel,
  type ShadeMessage,
  type WorkQueue
} from '@shadestack/core/services'
import { HIT, PROMOTE, RELEASE, RENEW, SETTLE } from './scripts'

/*
 * The Redis driver (decision 0003 point 3; plugin platform design §4.2, §4.5): builds the kernel's five ports for work
 * in flight (leases, queue, messages, counters, cache) from one Redis client, plus a second connection for
 * subscriptions. The only place a Redis client is imported (`pnpm lint` keeps `ioredis` out of everything else).
 *
 * Keys are `<prefix><area>:…`, the prefix `shade:` (`REDIS_PREFIX`; tests give each case its own): `lease:<name>` (and
 * `lease:<name>:token`, the fencing token), `once:<name>` (done once: `once:schedule:<schedule>:<due time>`),
 * `queue:<queue>` (a stream, with `:delayed`, `:claimed` and
 * `:dedupe:<key>`), `counter:<key>`, `cache:<key>`; messages go on the channels `<prefix>msg:<channel>`.
 *
 * Neither connection opens before it is used: start-up connects with `ping` (bootstrap/start.ts).
 */

/** The ports on Redis, how to see that Redis answers, and how to close both connections (graceful shutdown). */
export interface RedisPorts {
  ports: CoordinationPorts
  /** PING within `timeoutMs`; throws with why when Redis does not answer. Connects when nothing has yet. */
  ping(timeoutMs?: number): Promise<void>
  /** Whether Redis answers now, for `/health`: false at once while the connection is down or never opened. */
  healthy(timeoutMs?: number): Promise<boolean>
  close(): Promise<void>
}

export interface RedisPortsOptions {
  /** What every key and channel starts with. Default `shade:`. */
  prefix?: string
  /** A connection's error (logged by the caller; the client reconnects on its own). */
  onError?: (error: Error) => void
  /** The connections' names in Redis's CLIENT LIST: `<name>` and `<name>-messages`. Default `shade`. */
  name?: string
}

/** The consumer group every queue's stream has. */
const GROUP = 'shade'
/** How many delayed jobs one claim moves onto the stream at most. */
const PROMOTE_BATCH = 100

/** Connects to `url` (`REDIS_URL`) and builds the five ports. */
export function createRedisPorts(url: string, options: RedisPortsOptions = {}): RedisPorts {
  const prefix = options.prefix ?? 'shade:'
  const settings: RedisOptions = {
    // Opened by the first command (start-up's ping), so a process that never uses Redis (a test) never connects.
    lazyConnect: true,
    // A command waits for at most a few reconnection attempts, then fails: a lease renewal that cannot reach Redis
    // counts as lost instead of hanging.
    maxRetriesPerRequest: 3,
    retryStrategy: times => Math.min(times * 200, 5000),
    connectionName: options.name ?? 'shade'
  }
  const client = new Redis(url, settings)
  // Subscriptions are made again by hand after a reconnect, so `onReconnect` runs only once they are back.
  let subscriber: Redis | undefined
  const onError = (error: Error) => options.onError?.(error)
  client.on('error', onError)

  const key = (area: string, name: string) => `${prefix}${area}:${name}`

  const store: LeaseStore = {
    async take(name, ttlMs, holder) {
      const lease = key('lease', name)
      const token = await client.incr(`${lease}:token`)
      return await client.set(lease, leaseValue(holder, token), 'PX', ttlMs, 'NX') === 'OK' ? token : null
    },
    async extend(name, value, ttlMs) {
      return Number(await client.eval(RENEW, 1, key('lease', name), value, ttlMs)) === 1
    },
    async drop(name, value) {
      await client.eval(RELEASE, 1, key('lease', name), value)
    },
    async read(name) {
      const lease = key('lease', name)
      const result = await client.multi().get(lease).pttl(lease).exec()
      const value = result?.[0]?.[1] as string | null | undefined
      const ttlMs = Number(result?.[1]?.[1])
      return value && ttlMs > 0 ? { value, ttlMs } : null
    },
    async claim(name, ttlMs, holder) {
      return await client.set(key('once', name), holder, 'PX', ttlMs, 'NX') === 'OK'
    }
  }

  const groups = new Set<string>()
  const queueKeys = (queue: string) => {
    const stream = key('queue', queue)
    return { stream, delayed: `${stream}:delayed`, claimed: `${stream}:claimed`, dedupe: (dedupeKey: string) => `${stream}:dedupe:${dedupeKey}` }
  }
  /** Makes the stream and its group once per process (reading from the start, so nothing added before is missed). */
  async function ensureGroup(stream: string): Promise<void> {
    if (groups.has(stream)) return
    try {
      await client.xgroup('CREATE', stream, GROUP, '0', 'MKSTREAM')
    } catch (error) {
      if (!String((error as Error).message).startsWith('BUSYGROUP')) throw error
    }
    groups.add(stream)
  }
  type Entry = [id: string, fields: string[]]
  const field = (fields: string[], name: string) => {
    const at = fields.indexOf(name)
    return at >= 0 && at % 2 === 0 ? fields[at + 1] : undefined
  }

  const queue: WorkQueue = {
    async add(name, payload, addOptions = {}) {
      const dedupeKey = checkDedupeKey(addOptions.dedupeKey)
      const keys = queueKeys(name)
      const id = randomUUID()
      if (dedupeKey !== undefined) {
        const taken = await client.set(keys.dedupe(dedupeKey), id, 'PX', DEDUPE_TTL_MS, 'NX')
        if (taken !== 'OK') {
          const existing = await client.get(keys.dedupe(dedupeKey))
          if (existing) return existing
          // It expired in between: this job takes the key.
          await client.set(keys.dedupe(dedupeKey), id, 'PX', DEDUPE_TTL_MS)
        }
      }
      const job = JSON.stringify({ id, payload: payload ?? null, attempt: 1, enqueuedAt: Date.now() })
      const delayMs = addOptions.delayMs ?? 0
      if (delayMs > 0) {
        await client.zadd(keys.delayed, Date.now() + delayMs, `${dedupeKey ?? ''}\n${job}`)
      } else {
        await ensureGroup(keys.stream)
        await client.xadd(keys.stream, '*', 'dedupe', dedupeKey ?? '', 'job', job)
      }
      return id
    },
    async claim(name, consumer, { max, visibilityMs }) {
      const keys = queueKeys(name)
      await ensureGroup(keys.stream)
      await client.eval(PROMOTE, 2, keys.stream, keys.delayed, Date.now(), PROMOTE_BATCH)
      // Claimed before and never acked within `visibilityMs` (its consumer died): back to work.
      const [, reclaimed] = await client.xautoclaim(keys.stream, GROUP, consumer, Math.max(0, Math.floor(visibilityMs)), '0-0', 'COUNT', max) as [string, (Entry | null)[], string[]]
      const entries: Entry[] = reclaimed.filter((entry): entry is Entry => Array.isArray(entry) && Array.isArray(entry[1]))
      if (entries.length < max) {
        const read = await client.xreadgroup('GROUP', GROUP, consumer, 'COUNT', max - entries.length, 'STREAMS', keys.stream, '>') as [string, Entry[]][] | null
        entries.push(...(read?.[0]?.[1] ?? []))
      }
      const jobs: QueuedJob[] = []
      for (const [entry, fields] of entries) {
        const raw = field(fields, 'job')
        if (!raw) continue
        const job = JSON.parse(raw) as Omit<QueuedJob, 'queue'>
        await client.hset(keys.claimed, job.id, `${entry}\n${field(fields, 'dedupe') ?? ''}`)
        jobs.push({ id: job.id, queue: name, payload: job.payload, attempt: job.attempt, enqueuedAt: job.enqueuedAt })
      }
      return jobs
    },
    async ack(name, id) {
      const keys = queueKeys(name)
      const dedupe = await client.eval(SETTLE, 3, keys.stream, keys.claimed, keys.delayed, id, GROUP, '', '') as string | null
      if (dedupe) await client.del(keys.dedupe(dedupe))
    },
    async retry(name, job, delayMs) {
      const keys = queueKeys(name)
      const retried = JSON.stringify({ id: job.id, payload: job.payload ?? null, attempt: job.attempt + 1, enqueuedAt: job.enqueuedAt })
      await client.eval(SETTLE, 3, keys.stream, keys.claimed, keys.delayed, job.id, GROUP, Date.now() + Math.max(0, delayMs), retried)
    },
    async depth(name) {
      const keys = queueKeys(name)
      await ensureGroup(keys.stream)
      const [length, pending, delayed] = await Promise.all([
        client.xlen(keys.stream),
        client.xpending(keys.stream, GROUP) as Promise<[number, ...unknown[]]>,
        client.zcard(keys.delayed)
      ])
      const claimed = Number(pending[0] ?? 0)
      return { ready: length - claimed, delayed, claimed }
    }
  }

  interface Subscriber { handler: (message: ShadeMessage) => void, onReconnect?: (() => void) | undefined }
  const subscribers = new Map<string, Set<Subscriber>>()
  const channelKey = (channel: ShadeChannel) => `${prefix}msg:${channel}`
  function subscriberConnection(): Redis {
    if (subscriber) return subscriber
    const connection = client.duplicate({ autoResubscribe: false, connectionName: `${options.name ?? 'shade'}-messages` })
    let opened = false
    connection.on('error', onError)
    connection.on('message', (channel: string, raw: string) => {
      let message: ShadeMessage | null = null
      try {
        message = readMessage(JSON.parse(raw))
      } catch {
        // Not JSON: dropped, as anything that is not { kind, version? } is.
      }
      if (!message) return
      for (const { handler } of [...subscribers.get(channel) ?? []]) {
        try {
          handler({ ...message })
        } catch (error) {
          onError(error instanceof Error ? error : new Error(String(error)))
        }
      }
    })
    connection.on('ready', () => {
      if (!opened) {
        opened = true
        return
      }
      // Back after a lost connection: subscribe again, then tell each subscriber to re-read what it missed.
      const channels = [...subscribers.keys()]
      void (channels.length ? connection.subscribe(...channels) : Promise.resolve()).then(() => {
        for (const set of subscribers.values()) {
          for (const { onReconnect } of set) {
            try {
              onReconnect?.()
            } catch (error) {
              onError(error instanceof Error ? error : new Error(String(error)))
            }
          }
        }
      }, onError)
    })
    subscriber = connection
    return connection
  }

  const messages: Messages = {
    async publish(channel, message) {
      const sent = readMessage(message)
      if (!sent) throw new Error('A message is { kind, version? }: it says "re-read", never the truth')
      await client.publish(channelKey(channel), JSON.stringify(sent))
    },
    async subscribe(channel, handler, onReconnect) {
      const name = channelKey(channel)
      const entry: Subscriber = { handler, onReconnect }
      let set = subscribers.get(name)
      if (!set) {
        subscribers.set(name, set = new Set())
        set.add(entry)
        await subscriberConnection().subscribe(name)
      } else {
        set.add(entry)
      }
      return async () => {
        const current = subscribers.get(name)
        if (!current?.delete(entry) || current.size) return
        subscribers.delete(name)
        await subscriber?.unsubscribe(name)
      }
    }
  }

  /*
   * Rate limits count here (decision 0003 point 3), and a request waits for its count. While the connection is down,
   * a count fails at once instead of waiting for reconnection attempts (up to seconds each): the caller refuses the
   * request (decision 0006 point 7), so a lost Redis answers 503 quickly rather than holding every request open.
   */
  const connected = () => {
    if (client.status === 'reconnecting' || client.status === 'close' || client.status === 'end') {
      throw new Error(`Redis is not connected (${client.status})`)
    }
  }
  const counters: Counters = {
    async hit(name, { limit, windowMs }) {
      connected()
      const [count, left] = await client.eval(HIT, 1, key('counter', name), checkTtl(windowMs)) as [number, number]
      return { count, allowed: count <= limit, resetAt: Date.now() + left }
    },
    async peek(name) {
      connected()
      return Number(await client.get(key('counter', name)) ?? 0)
    },
    async reset(name) {
      await client.del(key('counter', name))
    }
  }

  const parse = <T>(value: string | null): T | null => (value === null ? null : JSON.parse(value) as T)
  const cache: Cache = {
    async get<T>(name: string) {
      return parse<T>(await client.get(key('cache', name)))
    },
    async set(name, value, ttlMs) {
      await client.set(key('cache', name), JSON.stringify(value ?? null), 'PX', checkTtl(ttlMs))
    },
    async delete(name) {
      await client.del(key('cache', name))
    },
    async take<T>(name: string) {
      return parse<T>(await client.getdel(key('cache', name)))
    }
  }

  async function ping(timeoutMs = 5000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs / 1000} s`)), timeoutMs)
    })
    try {
      await Promise.race([client.ping(), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ports: { leases: leasesOn(store), queue, messages, counters, cache },
    ping,
    async healthy(timeoutMs = 1000) {
      if (client.status !== 'ready') return false
      return ping(timeoutMs).then(() => true, () => false)
    },
    async close() {
      await Promise.all([client, subscriber].map(async (connection) => {
        if (!connection) return
        // Never opened (or already gone): nothing to say goodbye to.
        if (connection.status === 'wait' || connection.status === 'end') return connection.disconnect()
        await connection.quit().catch(() => connection.disconnect())
      }))
    }
  }
}
