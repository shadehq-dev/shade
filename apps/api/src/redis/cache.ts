import type { Redis } from 'ioredis'
import { checkTtl, type Cache } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'

const parse = <T>(value: string | null): T | null => (value === null ? null : JSON.parse(value) as T)

/** The cache port on Redis (`cache:<key>`, values as JSON, always with an expiry). */
export function createCache(client: Redis, key: KeyOf): Cache {
  return {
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
}
