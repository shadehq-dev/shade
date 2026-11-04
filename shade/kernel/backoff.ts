/*
 * How long to wait before trying again (review kernel 4): one rule for the kernel's retries, doubling from a first
 * wait up to a cap, with jitter so what failed together doesn't all try again at once. A crashed process (decision
 * 0010 point 16; plugin platform design §4.4) waits 1 s doubling to 5 min; a queued job its queue's `backoffMs`
 * doubling to an hour (`kernel/queue/consumer.ts`).
 */

/** A backoff: the first wait and the longest (before jitter), in milliseconds, and the most jitter, as a share. */
export interface Backoff {
  firstMs: number
  maxMs: number
  jitter: number
}

/** The first wait of a crashed process, in milliseconds. */
export const BACKOFF_FIRST_MS = 1_000
/** A crashed process's longest wait before jitter, in milliseconds (five minutes). */
export const BACKOFF_MAX_MS = 300_000
/** The most jitter added, as a share of the wait. */
export const BACKOFF_JITTER = 0.2

/** A crashed process's backoff (the process supervisor's default). */
export const PROCESS_BACKOFF: Backoff = { firstMs: BACKOFF_FIRST_MS, maxMs: BACKOFF_MAX_MS, jitter: BACKOFF_JITTER }

/**
 * The wait before try number `attempt` (1 for the first retry), in milliseconds: `min(firstMs × 2^(attempt−1), maxMs)`
 * plus 0 to `jitter` of it. For a process: 1, 2, 4, 8, 16, 32, 64, 128, 256 and then 300 seconds.
 * @param random a number in [0, 1), `Math.random` in production; injected in tests.
 */
export function backoffDelay(attempt: number, random: () => number, backoff: Backoff = PROCESS_BACKOFF): number {
  const n = Math.max(1, Math.floor(attempt))
  // 2^30 is far past any cap: no larger powers are worked out.
  const base = Math.min(backoff.firstMs * 2 ** Math.min(n - 1, 30), backoff.maxMs)
  const share = Math.min(Math.max(random(), 0), 1)
  return Math.round(base + base * backoff.jitter * share)
}
