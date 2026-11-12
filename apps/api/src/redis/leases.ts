import type { Redis } from 'ioredis'
import { leasesOn, leaseValue, type CoordinationPorts, type LeaseStore } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { NEXT_TOKEN, RELEASE, RENEW } from './scripts.ts'

/*
 * The lease port on Redis: a lease is `lease:<name>` with its holder and fencing token as the value (and
 * `lease:<name>:token`, the counter the tokens come from, kept above Redis's clock so tokens grow across a Redis
 * restart: `NEXT_TOKEN`); `once:<name>` marks a due time as done.
 */
export function createLeases(client: Redis, key: KeyOf): CoordinationPorts['leases'] {
  const store: LeaseStore = {
    async take(name, ttlMs, holder) {
      const lease = key('lease', name)
      const token = Number(await client.eval(NEXT_TOKEN, 1, `${lease}:token`))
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
  return leasesOn(store)
}
