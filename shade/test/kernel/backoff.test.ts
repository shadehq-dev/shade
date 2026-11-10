import { describe, expect, it } from 'vitest'
import { BACKOFF_MAX_MS, backoffDelay } from '../../kernel/backoff.ts'

/* The process supervisor's backoff (decision 0010 point 16; plugin platform design §4.4, §8). */

describe('backoffDelay', () => {
  it('waits 1, 2, 4 … seconds, capped at five minutes, with at most 20 % jitter', () => {
    const none = () => 0
    expect(Array.from({ length: 11 }, (_, index) => backoffDelay(index + 1, none) / 1000)).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300])
    // Far past the cap it stays five minutes.
    expect(backoffDelay(1_000, none)).toBe(BACKOFF_MAX_MS)
    // The jitter adds up to a fifth of the wait, never less than the wait, never more than a fifth.
    expect(backoffDelay(1, () => 0.5)).toBe(1_100)
    expect(backoffDelay(3, () => 0.999_999)).toBe(4_800)
    expect(backoffDelay(10, () => 0.999_999)).toBe(360_000)
    for (let restarts = 1; restarts <= 12; restarts++) {
      const base = backoffDelay(restarts, none)
      const jittered = backoffDelay(restarts, Math.random)
      expect(jittered).toBeGreaterThanOrEqual(base)
      expect(jittered).toBeLessThanOrEqual(base * 1.2)
    }
  })
})
