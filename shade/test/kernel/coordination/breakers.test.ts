import { describe, expect, it } from 'vitest'
import { BREAKER_FIRST_OPEN_MS, BREAKER_KEEP_MS, BREAKER_MAX_OPEN_MS, BREAKER_WINDOW_MS, memoryBreakers, openTime } from '../../../kernel/coordination/breakers.ts'
import { manualClock } from '../../../kernel/coordination/memory.ts'

/*
 * A breaker's open, half-open and closed states over time (decision 0019 point 13.5), on a test clock. What both
 * implementations share is in the coordination contract; this is what takes minutes on a real clock.
 */

const fail = { ok: false, probe: false, note: '503' }

async function opened(breakers: ReturnType<typeof memoryBreakers>, key = 'payments:api.mollie.com') {
  let view = await breakers.record(key, fail)
  for (let i = 1; i < 5; i++) view = await breakers.record(key, fail)
  return view
}

describe('a breaker over time (decision 0019 point 13)', () => {
  it('works out the open time: 30 seconds doubling to 5 minutes, up to 20 % jitter, a longer 429 wait', () => {
    expect([1, 2, 3, 4, 5, 6].map(opens => openTime(opens, 0))).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000])
    expect(openTime(1, 0.999)).toBe(Math.round(30_000 * 1.1998))
    expect(openTime(1, 0, 90_000)).toBe(90_000)
    expect(openTime(1, 0, 10 * 60_000)).toBe(BREAKER_MAX_OPEN_MS)
  })

  it('lets one probe out after its time, closes on its success and opens again, longer, on its failure', async () => {
    const clock = manualClock()
    const breakers = memoryBreakers(clock, () => 0)
    const first = await opened(breakers)
    expect(first).toMatchObject({ state: 'open', retryAt: clock.now() + BREAKER_FIRST_OPEN_MS, since: clock.now() })

    await clock.advance(BREAKER_FIRST_OPEN_MS)
    expect(await breakers.admit('payments:api.mollie.com', 10_000)).toEqual({ allowed: true, probe: true })
    // One probe at a time: the next call waits for the probe's turn.
    expect(await breakers.admit('payments:api.mollie.com', 10_000)).toEqual({ allowed: false, retryAt: clock.now() + 10_000 })
    const again = await breakers.record('payments:api.mollie.com', { ...fail, probe: true })
    // Open again for twice as long, the stretch still counted from the first open.
    expect(again).toEqual({ state: 'open', retryAt: clock.now() + 2 * BREAKER_FIRST_OPEN_MS, since: first.since, opened: false })

    await clock.advance(2 * BREAKER_FIRST_OPEN_MS)
    expect(await breakers.admit('payments:api.mollie.com', 10_000)).toEqual({ allowed: true, probe: true })
    expect(await breakers.record('payments:api.mollie.com', { ok: true, probe: true })).toEqual({ state: 'closed', retryAt: null, since: null, opened: false })
    // Closed with its counts cleared: one failure does not open it.
    expect(await breakers.record('payments:api.mollie.com', fail)).toMatchObject({ state: 'closed' })
  })

  it('gives the probe\'s turn to another call when the probe never came back', async () => {
    const clock = manualClock()
    const breakers = memoryBreakers(clock, () => 0)
    await opened(breakers)
    await clock.advance(BREAKER_FIRST_OPEN_MS)
    expect((await breakers.admit('payments:api.mollie.com', 10_000)).allowed).toBe(true)
    await clock.advance(10_000)
    expect(await breakers.admit('payments:api.mollie.com', 10_000)).toEqual({ allowed: true, probe: true })
  })

  it('counts in a fixed window: failures a minute apart never open it', async () => {
    const clock = manualClock()
    const breakers = memoryBreakers(clock)
    for (let i = 0; i < 10; i++) {
      expect(await breakers.record('email:api.brevo.com', fail)).toMatchObject({ state: 'closed' })
      if (i % 4 === 3) await clock.advance(BREAKER_WINDOW_MS)
    }
  })

  it('forgets a quiet breaker: a closed one with its window, an open one a while after its time', async () => {
    const clock = manualClock()
    const breakers = memoryBreakers(clock, () => 0)
    await opened(breakers)
    await clock.advance(BREAKER_FIRST_OPEN_MS + BREAKER_KEEP_MS)
    expect(await breakers.admit('payments:api.mollie.com', 10_000)).toEqual({ allowed: true, probe: false })
  })
})
