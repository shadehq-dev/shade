import type { Redis } from 'ioredis'
import { BREAKER_FIRST_OPEN_MS, BREAKER_JITTER, BREAKER_KEEP_MS, BREAKER_MAX_OPEN_MS, BREAKER_MIN_FAILURES, BREAKER_WINDOW_MS, type BreakerState, type BreakerStatus, type Breakers } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { BREAKER_ADMIT, BREAKER_RECORD, BREAKER_RESET } from './scripts.ts'

/**
 * The breakers port on Redis (decision 0019 point 13.6): `breaker:<owner>:<host>` holds one breaker,
 * `breaker-group:<owner>` the keys of an owner with a limit (a plugin's), by last use, and `breaker-index:open` the names
 * of those that are not closed, by the start of their stretch. Each change is one script.
 */
export function createBreakers(client: Redis, key: KeyOf, random: () => number = Math.random): Breakers {
  return {
    async admit(name, probeMs) {
      const [allowed, value] = await client.eval(BREAKER_ADMIT, 1, key('breaker', name), Date.now(), Math.max(1, Math.floor(probeMs)), BREAKER_KEEP_MS) as [number, number]
      return allowed === 1 ? { allowed: true, probe: value === 1 } : { allowed: false, retryAt: value }
    },
    async record(name, outcome) {
      const group = outcome.group
      const [state, retryAt, since, opened] = await client.eval(
        BREAKER_RECORD, 3, key('breaker', name), key('breaker-group', group?.name ?? '-'), key('breaker-index', 'open'),
        Date.now(), outcome.ok ? 1 : 0, outcome.probe ? 1 : 0, outcome.note ?? '', Math.max(0, Math.floor(outcome.retryAfterMs ?? 0)), random(),
        BREAKER_WINDOW_MS, BREAKER_MIN_FAILURES, BREAKER_FIRST_OPEN_MS, BREAKER_MAX_OPEN_MS, BREAKER_JITTER, BREAKER_KEEP_MS, group?.limit ?? 0, name
      ) as [BreakerState, number, number, number]
      return { state, retryAt: retryAt >= 0 ? retryAt : null, since: since >= 0 ? since : null, opened: opened === 1 }
    },
    async list() {
      const index = key('breaker-index', 'open')
      const names = await client.zrange(index, '0', '-1')
      if (!names.length) return []
      const values = await client.mget(...names.map(name => key('breaker', name)))
      const found: BreakerStatus[] = []
      const gone: string[] = []
      names.forEach((name, at) => {
        const raw = values[at]
        const stored = raw ? JSON.parse(raw) as { s: string, since: number, u: number, note?: string } : null
        if (!stored || stored.s === 'closed') {
          gone.push(name)
          return
        }
        found.push({ key: name, state: stored.s === 'open' ? 'open' : 'half-open', since: stored.since, retryAt: stored.u, lastFailure: stored.note || null })
      })
      // Expired while quiet, or dropped from a plugin's group: out of the index too.
      if (gone.length) await client.zrem(index, ...gone)
      return found
    },
    async reset(name) {
      return await client.eval(BREAKER_RESET, 1, key('breaker', name), Date.now(), BREAKER_KEEP_MS) === 1
    }
  }
}
