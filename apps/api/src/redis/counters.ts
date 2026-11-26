import type { Redis } from 'ioredis'
import { checkTtl, type Counters } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { HIT } from './scripts.ts'

/**
 * The counters port on Redis (`counter:<key>`). Rate limits count here (decision 0007 point 3), and a request waits for
 * its count. While the connection is down, a count fails at once instead of waiting for reconnection attempts (up to
 * seconds each): the caller refuses the request (decision 0009 point 7), so a lost Redis answers 503 quickly rather
 * than holding every request open.
 */
export function createCounters(client: Redis, key: KeyOf): Counters {
  const connected = () => {
    if (client.status === 'reconnecting' || client.status === 'close' || client.status === 'end') {
      throw new Error(`Redis is not connected (${client.status})`)
    }
  }
  return {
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
    },
    async keys(prefix) {
      connected()
      const start = key('counter', '')
      const found: string[] = []
      let cursor = '0'
      do {
        const [next, batch] = await client.scan(cursor, 'MATCH', `${start}${prefix.replace(/[*?[\]]/g, '\\$&')}*`, 'COUNT', 500)
        cursor = next
        for (const name of batch) found.push(name.slice(start.length))
      } while (cursor !== '0' && found.length < 5000)
      return found
    }
  }
}
