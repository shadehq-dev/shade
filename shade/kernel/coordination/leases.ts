import type { Lease, Leases } from '../ports.ts'

/*
 * Leases on top of a store (decision 0007 point 3; module platform design §4.5): what a lease is, how it is held and
 * when it is lost, written once for the memory ports (`memory.ts`) and the Redis driver (`apps/api/src/redis/`), so
 * both keep the same rules. The store does the atomic steps: take (SET NX PX with a new token from INCR), extend
 * (compare-and-extend), drop (compare-and-delete) and claim (SET NX PX, for what is done once: a schedule's due time).
 */

/** A clock a test can drive: the memory ports' expiry and the renewal timers of `hold` run on it. */
export interface CoordinationClock {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}

/** The system's clock. Renewal timers never keep the process alive on their own. */
export const systemClock: CoordinationClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => {
    const timer = setTimeout(run, ms)
    timer.unref?.()
    return timer
  },
  clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>)
}

/** The atomic steps of a lease, as the memory ports and the Redis driver do them. */
export interface LeaseStore {
  /** Takes `name` for `holder` when nobody holds it, with a token higher than every earlier one; null when held. */
  take(name: string, ttlMs: number, holder: string): Promise<number | null>
  /** Extends `name` by `ttlMs` only while it still holds `value` (`<holder>:<token>`). */
  extend(name: string, value: string, ttlMs: number): Promise<boolean>
  /** Deletes `name` only while it still holds `value`. */
  drop(name: string, value: string): Promise<void>
  /** Who holds `name` (`<holder>:<token>`) and for how many more milliseconds; null when nobody does. */
  read(name: string): Promise<{ value: string, ttlMs: number } | null>
  /** Marks `name` (a key of its own, beside the leases) for `holder` when unmarked: true only for the first. */
  claim(name: string, ttlMs: number, holder: string): Promise<boolean>
}

/** A lease's time to live: a whole number of milliseconds, at least one. */
export function checkTtl(ttlMs: number): number {
  if (!Number.isFinite(ttlMs) || ttlMs < 1) throw new Error(`A time to live must be at least 1 ms, not ${ttlMs}`)
  return Math.ceil(ttlMs)
}

/** What a lease's key holds: the holder and its token. The holder may contain ':'; the token never does. */
export const leaseValue = (holder: string, token: number): string => `${holder}:${token}`

function parseValue(value: string): { holder: string, token: number } {
  const at = value.lastIndexOf(':')
  return { holder: value.slice(0, at), token: Number(value.slice(at + 1)) }
}

/** The leases port on `store`. */
export function leasesOn(store: LeaseStore, clock: CoordinationClock = systemClock): Leases {
  function lease(name: string, holder: string, token: number, ttlMs: number, takenAt: number): Lease {
    const value = leaseValue(holder, token)
    const controller = new AbortController()
    let expiresAt = takenAt + ttlMs
    const lose = (why: string) => {
      if (!controller.signal.aborted) controller.abort(new Error(`The lease ${name} ${why}`))
    }
    return {
      name,
      token,
      get expiresAt() {
        return expiresAt
      },
      lost: controller.signal,
      async renew(ttl = ttlMs) {
        if (controller.signal.aborted) return false
        const at = clock.now()
        // A renewal that cannot be confirmed (Redis does not answer) counts as lost: the holder stops instead of
        // running on while another may take over.
        const extended = await store.extend(name, value, checkTtl(ttl)).catch(() => false)
        if (extended) expiresAt = at + checkTtl(ttl)
        else lose('was lost')
        return extended
      },
      async release() {
        if (controller.signal.aborted) return
        lose('was released')
        await store.drop(name, value)
      }
    }
  }

  /**
   * Renews `held` every third of its TTL until `signal` aborts (then it releases it) or a renewal fails. The listener
   * on `signal` goes with the lease, so a signal kept across many leases gathers none.
   */
  async function keep(held: Lease | null, ttlMs: number, signal: AbortSignal): Promise<Lease | null> {
    if (!held) return null
    const every = Math.max(1, Math.floor(checkTtl(ttlMs) / 3))
    let timer: unknown
    const stopped = () => signal.aborted || held.lost.aborted
    const next = () => {
      if (stopped()) return
      timer = clock.setTimeout(() => {
        if (stopped()) return
        void held.renew().then(renewed => renewed && next())
      }, every)
    }
    const giveUp = () => {
      clock.clearTimeout(timer)
      // Given up: another holder may take it at once. When Redis does not answer, it expires with its TTL.
      held.release().catch(() => {})
    }
    signal.addEventListener('abort', giveUp, { once: true })
    held.lost.addEventListener('abort', () => {
      clock.clearTimeout(timer)
      signal.removeEventListener('abort', giveUp)
    }, { once: true })
    // Aborted while it was being taken: given back at once.
    if (signal.aborted) {
      await held.release().catch(() => {})
      return null
    }
    next()
    return held
  }

  const leases: Leases = {
    async acquire(name, ttlMs, holder) {
      const ttl = checkTtl(ttlMs)
      const at = clock.now()
      const token = await store.take(name, ttl, holder)
      return token === null ? null : lease(name, holder, token, ttl, at)
    },
    async hold(name, ttlMs, holder, signal) {
      if (signal.aborted) return null
      return keep(await leases.acquire(name, ttlMs, holder), ttlMs, signal)
    },
    async resume(name, ttlMs, holder, token, signal) {
      if (signal.aborted) return null
      const ttl = checkTtl(ttlMs)
      const at = clock.now()
      // Only while its key still holds this holder's value: a takeover meanwhile, or a key that ran out, is not undone.
      const extended = await store.extend(name, leaseValue(holder, token), ttl)
      return keep(extended ? lease(name, holder, token, ttl, at) : null, ttlMs, signal)
    },
    async once(name, ttlMs, holder) {
      return store.claim(name, checkTtl(ttlMs), holder)
    },
    async holderOf(name) {
      const found = await store.read(name)
      if (!found) return null
      return { holder: parseValue(found.value).holder, expiresAt: clock.now() + found.ttlMs }
    }
  }
  return leases
}
