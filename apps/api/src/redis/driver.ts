import { Redis, type RedisOptions } from 'ioredis'
import type { CoordinationPorts } from '@shadestack/core/services'
import { createBreakers } from './breakers.ts'
import { createCache } from './cache.ts'
import { createCounters } from './counters.ts'
import { keyOf } from './keys.ts'
import { createLeases } from './leases.ts'
import { createMessages } from './messages.ts'
import { createQueue } from './queue.ts'

/*
 * The Redis driver (decision 0003 point 3; plugin platform design §4.2, §4.5): builds the kernel's six ports for work
 * in flight from one Redis client, plus a second connection for subscriptions: one module per port (leases, queue,
 * messages, counters, cache, breakers), composed here. With them, the only place a Redis client is imported (`pnpm lint` keeps
 * `ioredis` out of everything else).
 *
 * Keys are `<prefix><area>:…`, the prefix `shade:` (`REDIS_PREFIX`; tests give each case its own): `lease:<name>` (and
 * `lease:<name>:token`, the fencing token), `once:<name>` (done once: `once:schedule:<schedule>:<due time>`),
 * `queue:<queue>` (a stream, with `:delayed`, `:claimed` and `:dedupe:<key>`), `counter:<key>`, `cache:<key>` (and
 * `cache-group:<name>`, a group of cache keys by write time),
 * `breaker:<owner>:<host>` and `breaker-group:<owner>` (decision 0019 point 13);
 * messages go on the channels `<prefix>msg:<channel>`.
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

/** Connects to `url` (`REDIS_URL`) and builds the six ports. */
export function createRedisPorts(url: string, options: RedisPortsOptions = {}): RedisPorts {
  const prefix = options.prefix ?? 'shade:'
  const name = options.name ?? 'shade'
  const settings: RedisOptions = {
    // Opened by the first command (start-up's ping), so a process that never uses Redis (a test) never connects.
    lazyConnect: true,
    // A command waits for at most a few reconnection attempts, then fails: a lease renewal that cannot reach Redis
    // counts as lost instead of hanging.
    maxRetriesPerRequest: 3,
    retryStrategy: times => Math.min(times * 200, 5000),
    connectionName: name
  }
  const client = new Redis(url, settings)
  const onError = (error: Error) => options.onError?.(error)
  client.on('error', onError)

  const key = keyOf(prefix)
  const { messages, connection: subscriber } = createMessages(client, prefix, name, onError)
  const ports: CoordinationPorts = {
    leases: createLeases(client, key),
    queue: createQueue(client, key),
    messages,
    counters: createCounters(client, key),
    cache: createCache(client, key),
    breakers: createBreakers(client, key)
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
    ports,
    ping,
    async healthy(timeoutMs = 1000) {
      if (client.status !== 'ready') return false
      return ping(timeoutMs).then(() => true, () => false)
    },
    async close() {
      await Promise.all([client, subscriber()].map(async (connection) => {
        if (!connection) return
        // Never opened (or already gone): nothing to say goodbye to.
        if (connection.status === 'wait' || connection.status === 'end') return connection.disconnect()
        await connection.quit().catch(() => connection.disconnect())
      }))
    }
  }
}
