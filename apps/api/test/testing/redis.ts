import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import type { CoordinationClock } from '@shadestack/core/services'
import { memoryCoordination, type MemoryCoordination } from '@shadestack/core/testing'
import { createRedisPorts, type RedisPorts } from '../../src/redis/driver.ts'

/*
 * Redis for the API's tests (decision 0003): every runtime needs the ports for work in flight, and rate limits count on
 * them. `memoryRedis` gives a runtime the memory ports; `testRedis` the test Redis (SHADE_TEST_REDIS_URL, this test
 * slot's database of the `redis-test` container, scripts/test-redis.mjs) under a key prefix of its own, which two
 * runtimes share to stand for two containers of one instance. For tests only.
 */

/** The memory ports as the runtime takes Redis's: always healthy, nothing to close. */
export function memoryRedis(clock?: CoordinationClock): RedisPorts & { ports: MemoryCoordination } {
  const ports = memoryCoordination(clock)
  return { ports, ping: async () => {}, healthy: async () => true, close: async () => {} }
}

/** One instance's Redis on the test Redis: a prefix of its own, and the connections of each container made on it. */
export interface TestRedis {
  /** What every key starts with, `shade-test-<uuid>:`. */
  readonly prefix: string
  /** A container's connections (a runtime's `redis` option), under the instance's prefix. */
  connect(name?: string): RedisPorts
  /** Every key under the prefix, for assertions. */
  keys(): Promise<string[]>
  /** A key's time left in ms (PTTL): -1 for a key without an expiry, -2 for none. */
  pttl(key: string): Promise<number>
  /** Closes every connection made, and removes every key under the prefix. */
  close(): Promise<void>
}

/** A fresh instance's Redis on the test Redis. Needs SHADE_TEST_REDIS_URL (the `db` test project sets it). */
export function testRedis(url = process.env.SHADE_TEST_REDIS_URL): TestRedis {
  if (!url) throw new Error('SHADE_TEST_REDIS_URL is not set: run this test in the db project')
  const prefix = `shade-test-${randomUUID()}:`
  const admin = new Redis(url, { lazyConnect: true, connectionName: 'shade-test-admin' })
  const made: RedisPorts[] = []
  const keys = async () => {
    const found: string[] = []
    let cursor = '0'
    do {
      const [next, batch] = await admin.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500)
      found.push(...batch)
      cursor = next
    } while (cursor !== '0')
    return found.sort()
  }
  return {
    prefix,
    connect(name = 'shade-test') {
      const redis = createRedisPorts(url, { prefix, name })
      made.push(redis)
      return redis
    },
    keys,
    pttl: key => admin.pttl(key),
    async close() {
      await Promise.all(made.map(redis => redis.close()))
      const left = await keys()
      if (left.length) await admin.del(...left)
      await admin.quit()
    }
  }
}
