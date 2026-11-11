import type { Redis } from 'ioredis'
import { BREAKER_FIRST_OPEN_MS, BREAKER_JITTER, BREAKER_KEEP_MS, BREAKER_MAX_OPEN_MS, BREAKER_MIN_FAILURES, BREAKER_WINDOW_MS, type BreakerState, type Breakers } from '@shadestack/core/services'
import type { KeyOf } from './keys.ts'
import { BREAKER_ADMIT, BREAKER_RECORD } from './scripts.ts'

/**
 * The breakers port on Redis (decision 0047 point 6): `breaker:<owner>:<host>` holds one breaker, and
 * `breaker-group:<owner>` the keys of an owner with a limit (a plugin's), by last use. Each change is one script.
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
        BREAKER_RECORD, 2, key('breaker', name), key('breaker-group', group?.name ?? '-'),
        Date.now(), outcome.ok ? 1 : 0, outcome.probe ? 1 : 0, outcome.note ?? '', Math.max(0, Math.floor(outcome.retryAfterMs ?? 0)), random(),
        BREAKER_WINDOW_MS, BREAKER_MIN_FAILURES, BREAKER_FIRST_OPEN_MS, BREAKER_MAX_OPEN_MS, BREAKER_JITTER, BREAKER_KEEP_MS, group?.limit ?? 0
      ) as [BreakerState, number, number, number]
      return { state, retryAt: retryAt >= 0 ? retryAt : null, since: since >= 0 ? since : null, opened: opened === 1 }
    }
  }
}
