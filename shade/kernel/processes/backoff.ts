/*
 * How long a crashed process waits before it starts again (decision 0010 point 16): 1 s doubling to 5 min, with up to
 * 20 % jitter. Scaffold (plugin platform, Phase 3): nothing calls it yet.
 */

/** The first wait, in milliseconds. */
export const BACKOFF_FIRST_MS = 1_000
/** The longest wait, in milliseconds (five minutes). */
export const BACKOFF_MAX_MS = 300_000
/** The most jitter added, as a share of the wait. */
export const BACKOFF_JITTER = 0.2

/**
 * The wait before restart number `restarts` (1 for the first restart), in milliseconds.
 * @param random a number in [0, 1), `Math.random` in production; injected in tests.
 */
export function backoffDelay(restarts: number, random: () => number): number {
  void [restarts, random]
  // TODO(Dimitri): `min(1000·2^(n−1), 300000)` plus 0–20 % jitter (plugin platform design §4.4, "The numbers").
  throw new Error('Not built yet: backoffDelay')
}
