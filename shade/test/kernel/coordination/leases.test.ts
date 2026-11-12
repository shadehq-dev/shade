import { describe, expect, it } from 'vitest'
import { coordinationContract } from '../../../kernel/coordination/contract.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'

/*
 * The ports' contract (decision 0003 point 3; plugin platform design §4.5, §8) on the memory ports, with a test clock.
 * The same suite runs on the Redis driver in the db project (`apps/api/src/redis/driver.test.ts`).
 */

coordinationContract('the memory ports', () => {
  const clock = manualClock()
  const ports = memoryCoordination(clock)
  return {
    ports,
    wait: ms => clock.advance(ms),
    reconnect: async () => ports.reconnect(),
    restart: async () => ports.restart()
  }
})

describe('the memory ports\' test clock', () => {
  it('renews a held lease on its own clock, every third of its time to live', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    const stop = new AbortController()
    const held = await leases.hold('schedule:alerts', 30_000, 'w1', stop.signal)
    await clock.advance(10 * 60_000)
    expect(held!.lost.aborted).toBe(false)
    expect(held!.expiresAt).toBeGreaterThan(clock.now())
    expect((await leases.holderOf('schedule:alerts'))?.holder).toBe('w1')
    stop.abort()
    await clock.advance(1)
    expect(await leases.holderOf('schedule:alerts')).toBeNull()
  })
})
