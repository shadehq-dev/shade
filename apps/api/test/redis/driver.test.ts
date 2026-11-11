import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { afterAll, describe, expect, it } from 'vitest'
// The contract is core's test code (it imports vitest), so it is not in the package's entry points.
import { coordinationContract } from '../../../../shade/kernel/coordination/contract.ts'
import { checkRedis } from '../../src/bootstrap/start.ts'
import { createRedisPorts } from '../../src/redis/driver.ts'

/*
 * The Redis driver (decision 0003 point 3) on a real Redis: SHADE_TEST_REDIS_URL, the `redis-test` container's
 * database of this test slot (scripts/test-redis.mjs) unless another is configured. It keeps the same contract as the
 * memory ports (`shade/kernel/coordination/contract.ts`). Each case has a key prefix of its own and removes its keys.
 */

const url = process.env.SHADE_TEST_REDIS_URL!
const admin = new Redis(url, { lazyConnect: true, connectionName: 'shade-test-admin' })

afterAll(async () => {
  await admin.quit()
})

/** Removes every key under `prefix`. */
async function removeKeys(prefix: string): Promise<void> {
  let cursor = '0'
  do {
    const [next, keys] = await admin.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500)
    if (keys.length) await admin.del(...keys)
    cursor = next
  } while (cursor !== '0')
}

coordinationContract('the Redis driver', () => {
  const name = `shade-test-${randomUUID()}`
  const prefix = `${name}:`
  const redis = createRedisPorts(url, { prefix, name })
  return {
    ports: redis.ports,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    async reconnect() {
      // Cuts this case's subscription connection, as a network failure would; the driver connects again on its own.
      const list = await admin.call('CLIENT', 'LIST', 'TYPE', 'pubsub') as string
      const ids = list.split('\n').filter(line => line.includes(` name=${name}-messages `)).map(line => /\bid=(\d+)/.exec(line)![1]!)
      expect(ids).toHaveLength(1)
      await admin.call('CLIENT', 'KILL', 'ID', ids[0]!)
    },
    async close() {
      await redis.close()
      await removeKeys(prefix)
    }
  }
})

describe('the Redis driver', () => {
  it('keeps its keys and messages under its prefix', async () => {
    const prefix = `shade-test-${randomUUID()}:`
    const otherPrefix = `shade-test-${randomUUID()}:`
    const redis = createRedisPorts(url, { prefix })
    const other = createRedisPorts(url, { prefix: otherPrefix })
    try {
      const heard: string[] = []
      await redis.ports.messages.subscribe('plugins', message => heard.push(`own ${message.kind}`))
      await other.ports.messages.subscribe('plugins', message => heard.push(`other ${message.kind}`))
      await redis.ports.messages.publish('plugins', { kind: 'switched' })
      await new Promise(resolve => setTimeout(resolve, 200))
      expect(heard).toEqual(['own switched'])
      await redis.ports.cache.set('k', 1, 60_000)
      await redis.ports.leases.acquire('l', 60_000, 'a')
      expect(await other.ports.cache.get('k')).toBeNull()
      expect(await other.ports.leases.acquire('l', 60_000, 'b')).not.toBeNull()
      expect((await admin.keys(`${prefix}*`)).sort()).toEqual([`${prefix}cache:k`, `${prefix}lease:l`, `${prefix}lease:l:token`])
      // Nothing it stores lives forever, except a lease's fencing token (it must only grow).
      expect(await admin.pttl(`${prefix}cache:k`)).toBeGreaterThan(0)
      expect(await admin.pttl(`${prefix}lease:l`)).toBeGreaterThan(0)
    } finally {
      await Promise.all([redis.close(), other.close()])
      await removeKeys(prefix)
      await removeKeys(otherPrefix)
    }
  })

  it('carries the data of a socket topic between containers, and refuses data that is too long or not text (decision 0031)', async () => {
    const redis = createRedisPorts(url, { prefix: `shade-test-${randomUUID()}:` })
    try {
      const heard: unknown[] = []
      await redis.ports.messages.subscribe('socket:chat:room:a', message => heard.push(message))
      await redis.ports.messages.publish('socket:chat:room:a', { kind: 'message', data: '{"type":"said"}' })
      await expect(redis.ports.messages.publish('socket:chat:room:a', { kind: 'message', data: 'x'.repeat(70_000) })).rejects.toThrow(/never the truth/)
      await expect(redis.ports.messages.publish('socket:chat:room:a', { kind: 'message', data: 1 as never })).rejects.toThrow(/never the truth/)
      await new Promise(resolve => setTimeout(resolve, 200))
      expect(heard).toEqual([{ kind: 'message', data: '{"type":"said"}' }])
    } finally {
      await redis.close()
    }
  })

  it('answers its health check, and start-up\'s check, once Redis answers', async () => {
    const redis = createRedisPorts(url, { prefix: `shade-test-${randomUUID()}:` })
    try {
      // Not connected yet: down, without opening a connection for the health check.
      expect(await redis.healthy()).toBe(false)
      await checkRedis(redis, url)
      expect(await redis.healthy()).toBe(true)
    } finally {
      await redis.close()
    }
  })

  it('refuses start-up with the wrong password, naming REDIS_URL and never the password', async () => {
    const wrong = new URL(url)
    wrong.password = 'not-the-password'
    const redis = createRedisPorts(wrong.toString(), { onError: () => {} })
    try {
      const error = await checkRedis(redis, wrong.toString(), 5000).then(() => null, (cause: unknown) => cause as Error)
      expect(error?.message).toContain('Cannot reach Redis at redis://:***@')
      expect(error?.message).toContain('Check REDIS_URL')
      expect(error?.message).not.toContain('not-the-password')
    } finally {
      await redis.close()
    }
  })
})
