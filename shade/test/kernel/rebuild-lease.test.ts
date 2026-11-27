import { describe, expect, it } from 'vitest'
import { manualClock, memoryCoordination } from '../../kernel/coordination/memory.ts'
import type { RebuildTrigger } from '../../kernel/ports.ts'
import { buildsHere, keepRebuildLease, REBUILD_LEASE, REBUILD_LEASE_TTL_MS } from '../../kernel/rebuild-lease.ts'

/* The rebuild lease: one worker's trigger hears the entries' events. */

const trigger = (): RebuildTrigger => ({ request: () => {}, flush: async () => {} })

describe('the rebuild lease', () => {
  it('builds everywhere without the lease', async () => {
    expect(await buildsHere(trigger())).toBe(true)
  })

  it('builds on the first worker that asks, which keeps it renewed', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    const [w1, w2] = [trigger(), trigger()]
    keepRebuildLease(w1, { leases, holder: 'w1' })
    keepRebuildLease(w2, { leases, holder: 'w2' })
    // Asked together, as two deliveries running at once: one try, one answer.
    expect(await Promise.all([buildsHere(w1), buildsHere(w1)])).toEqual([true, true])
    expect(await buildsHere(w2)).toBe(false)
    // Kept, renewed, past its first term.
    await clock.advance(REBUILD_LEASE_TTL_MS * 2)
    expect(await buildsHere(w2)).toBe(false)
    expect((await leases.holderOf(REBUILD_LEASE))?.holder).toBe('w1')
  })
})
