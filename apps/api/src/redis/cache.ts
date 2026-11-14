import type { Redis } from 'ioredis'
import { checkTtl, type Cache } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { CACHE_SET } from './scripts.ts'

const parse = <T>(value: string | null): T | null => (value === null ? null : JSON.parse(value) as T)

/**
 * The cache port on Redis (`cache:<key>`, values as JSON, always with an expiry). A group's keys are in
 * `cache-group:<name>`, by write time: setting in a group is one script (`CACHE_SET`).
 */
export function createCache(client: Redis, key: KeyOf): Cache {
  return {
    async get<T>(name: string) {
      return parse<T>(await client.get(key('cache', name)))
    },
    async set(name, value, ttlMs, options = {}) {
      const json = JSON.stringify(value ?? null)
      const ttl = checkTtl(ttlMs)
      if (!options.group) {
        await client.set(key('cache', name), json, 'PX', ttl)
        return
      }
      await client.eval(CACHE_SET, 2, key('cache', name), key('cache-group', options.group.name), json, ttl, Math.max(1, Math.floor(options.group.limit)))
    },
    async delete(name, options = {}) {
      if (!options.group) {
        await client.del(key('cache', name))
        return
      }
      await client.multi().del(key('cache', name)).zrem(key('cache-group', options.group), key('cache', name)).exec()
    },
    async take<T>(name: string) {
      return parse<T>(await client.getdel(key('cache', name)))
    }
  }
}
