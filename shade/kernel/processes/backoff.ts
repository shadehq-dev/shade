/*
 * How long a crashed process waits before it starts again (decision 0010 point 16; plugin platform design §4.4): 1 s
 * doubling to 5 min, with up to 20 % jitter, so processes that crashed together don't all start again at once.
 */

/** The first wait, in milliseconds. */
export const BACKOFF_FIRST_MS = 1_000
/** The longest wait before jitter, in milliseconds (five minutes). */
export const BACKOFF_MAX_MS = 300_000
/** The most jitter added, as a share of the wait. */
export const BACKOFF_JITTER = 0.2

/**
 * The wait before restart number `restarts` (1 for the first restart), in milliseconds: `min(1000 × 2^(restarts−1),
 * 300000)` plus 0–20 % of it: 1, 2, 4, 8, 16, 32, 64, 128, 256 and then 300 seconds.
 * @param random a number in [0, 1), `Math.random` in production; injected in tests.
 */
export function backoffDelay(restarts: number, random: () => number): number {
  const n = Math.max(1, Math.floor(restarts))
  // 2^19 s is far past the cap: no larger powers are worked out.
  const base = Math.min(BACKOFF_FIRST_MS * 2 ** Math.min(n - 1, 19), BACKOFF_MAX_MS)
  const share = Math.min(Math.max(random(), 0), 1)
  return Math.round(base + base * BACKOFF_JITTER * share)
}
