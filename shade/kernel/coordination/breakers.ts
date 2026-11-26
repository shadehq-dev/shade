import type { BreakerOutcome, Breakers, BreakerStatus, BreakerView } from '../ports.ts'
import { systemClock, type CoordinationClock } from './leases.ts'

/*
 * The rules of a circuit breaker (decision 0018 point 13.5), and the `Breakers` port in memory: for tests, and the
 * fallback each container keeps when Redis does not answer (point 6). The Redis driver (`apps/api/src/redis/breakers.ts`)
 * runs the same rules in its scripts, with these numbers as arguments; one contract suite holds both to them.
 *
 * - Closed: calls go out; calls and failures are counted in a fixed 60-second window. It opens when the window holds
 *   `BREAKER_MIN_FAILURES` failures or more and they are at least half of its calls.
 * - Open: refused for 30 seconds, doubling with each failed probe to 5 minutes, with up to 20 % jitter; a 429's
 *   `Retry-After` when longer, up to 5 minutes.
 * - Half-open: one call goes out as the probe, for its own timeout; a success closes it and clears the counts, a failure
 *   opens it again. A call that went out before it opened and fails late changes nothing; one that succeeds closes it.
 * - A breaker that goes quiet expires: a closed one with its window, an open one `BREAKER_KEEP_MS` after its open time.
 */

/** The window failures and calls are counted in. */
export const BREAKER_WINDOW_MS = 60_000
/** Failures in a window that open a breaker, when they are at least half of its calls. */
export const BREAKER_MIN_FAILURES = 5
/** The first open time; doubled after each failed probe. */
export const BREAKER_FIRST_OPEN_MS = 30_000
/** The longest open time, a 429's `Retry-After` included. */
export const BREAKER_MAX_OPEN_MS = 5 * 60_000
/** The most jitter added to an open time, as a share of it. */
export const BREAKER_JITTER = 0.2
/** How long an open or half-open breaker is kept after its time, when nothing calls (then it is forgotten). */
export const BREAKER_KEEP_MS = 15 * 60_000

/** The stored breaker. */
interface Stored {
  state: 'closed' | 'open' | 'half-open'
  /** Start of the counting window, its calls and failures. */
  windowStart: number
  calls: number
  failures: number
  /** Open: until when; half-open: until when the probe has its turn. */
  until: number
  /** Opens in this stretch (the open time doubles with each). */
  opens: number
  since: number
  note: string
}

const closed = (now: number): Stored => ({ state: 'closed', windowStart: now, calls: 0, failures: 0, until: 0, opens: 0, since: 0, note: '' })

/** The open time after `opens` opens in a stretch, with jitter (`random` in [0, 1)) and a 429's wait. */
export function openTime(opens: number, random: number, retryAfterMs = 0): number {
  const base = Math.min(BREAKER_FIRST_OPEN_MS * 2 ** Math.min(Math.max(opens, 1) - 1, 20), BREAKER_MAX_OPEN_MS)
  const jittered = Math.round(base + base * BREAKER_JITTER * Math.min(Math.max(random, 0), 1))
  return Math.max(jittered, Math.min(retryAfterMs, BREAKER_MAX_OPEN_MS))
}

const viewOf = (stored: Stored, opened: boolean): BreakerView => stored.state === 'closed'
  ? { state: 'closed', retryAt: null, since: null, opened }
  : { state: stored.state, retryAt: stored.until, since: stored.since, opened }

/** How long a breaker is kept from `now`. */
const keptFor = (stored: Stored, now: number) => stored.state === 'closed'
  ? Math.max(1, stored.windowStart + BREAKER_WINDOW_MS - now)
  : Math.max(1, stored.until - now) + BREAKER_KEEP_MS

/** The breakers in memory: `random` gives the jitter (`Math.random` unless a test fixes it). */
export function memoryBreakers(clock: CoordinationClock = systemClock, random: () => number = Math.random): Breakers {
  const breakers = new Map<string, { stored: Stored, expiresAt: number }>()
  const groups = new Map<string, Map<string, number>>()
  const read = (key: string): Stored | null => {
    const found = breakers.get(key)
    if (!found) return null
    if (found.expiresAt <= clock.now()) {
      breakers.delete(key)
      return null
    }
    return found.stored
  }
  const write = (key: string, stored: Stored) => {
    breakers.set(key, { stored, expiresAt: clock.now() + keptFor(stored, clock.now()) })
  }

  return {
    async admit(key, probeMs) {
      const now = clock.now()
      const stored = read(key)
      if (!stored || stored.state === 'closed') return { allowed: true, probe: false }
      if (stored.until > now) return { allowed: false, retryAt: stored.until }
      // Open time over, or the last probe's turn ran out: this call is the probe.
      write(key, { ...stored, state: 'half-open', until: now + probeMs })
      return { allowed: true, probe: true }
    },

    async record(key, outcome: BreakerOutcome) {
      const now = clock.now()
      if (outcome.group) {
        let keys = groups.get(outcome.group.name)
        if (!keys) {
          keys = new Map()
          groups.set(outcome.group.name, keys)
        }
        keys.delete(key)
        keys.set(key, now)
        while (keys.size > outcome.group.limit) {
          const [oldest] = [...keys.entries()].sort((a, b) => a[1] - b[1])[0]!
          keys.delete(oldest)
          breakers.delete(oldest)
        }
      }
      let stored = read(key) ?? closed(now)
      let opened = false
      const open = (opens: number) => {
        stored = { ...stored, state: 'open', opens, until: now + openTime(opens, random(), outcome.retryAfterMs), note: outcome.note ?? stored.note }
      }
      if (stored.state !== 'closed') {
        if (outcome.ok) stored = { ...closed(now), calls: 1 }
        else if (outcome.probe) open(stored.opens + 1)
      } else {
        if (now - stored.windowStart >= BREAKER_WINDOW_MS) stored = closed(now)
        stored = { ...stored, calls: stored.calls + 1, failures: stored.failures + (outcome.ok ? 0 : 1), note: outcome.ok ? stored.note : outcome.note ?? stored.note }
        if (!outcome.ok && stored.failures >= BREAKER_MIN_FAILURES && stored.failures * 2 >= stored.calls) {
          stored = { ...stored, since: now }
          open(1)
          opened = true
        }
      }
      write(key, stored)
      return viewOf(stored, opened)
    },

    async list() {
      const found: BreakerStatus[] = []
      for (const key of [...breakers.keys()]) {
        const stored = read(key)
        if (!stored || stored.state === 'closed') continue
        found.push({ key, state: stored.state, since: stored.since, retryAt: stored.until, lastFailure: stored.note || null })
      }
      return found.sort((a, b) => a.since - b.since || a.key.localeCompare(b.key))
    },

    async reset(key) {
      const stored = read(key)
      if (!stored || stored.state === 'closed') return false
      write(key, { ...stored, state: 'half-open', until: clock.now() })
      return true
    }
  }
}
