import { afterEach, describe, expect, it } from 'vitest'
import { manualClock, memoryCoordination } from '../../kernel/coordination/memory.ts'
import type { Lease, Leases, RebuildTrigger } from '../../kernel/ports.ts'
import { buildsHere, keepRebuildLease, REBUILD_LEASE, REBUILD_LEASE_TTL_MS, releaseRebuildLease } from '../../kernel/rebuild-lease.ts'

/* The rebuild lease: one worker's trigger hears the entries' events. */

const made: RebuildTrigger[] = []
/** A trigger with the lease, as a worker's: its renewals stop at the end of each test. */
function worker(leases: Leases, holder: string): RebuildTrigger {
  const trigger: RebuildTrigger = { request: () => {}, flush: async () => {} }
  keepRebuildLease(trigger, { leases, holder })
  made.push(trigger)
  return trigger
}
/** Leases whose `hold` takes the lease and never renews it: a holder that stopped answering. */
const neverRenewing = (leases: Leases): Leases => ({ ...leases, hold: (name, ttlMs, holder) => leases.acquire(name, ttlMs, holder) })

describe('the rebuild lease', () => {
  afterEach(() => {
    for (const trigger of made.splice(0)) releaseRebuildLease(trigger)
  })

  it('builds everywhere without the lease', async () => {
    expect(await buildsHere({ request: () => {}, flush: async () => {} })).toBe(true)
  })

  it('builds on the first worker that asks, which keeps it renewed', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    const [w1, w2] = [worker(leases, 'w1'), worker(leases, 'w2')]
    // Asked together, as two deliveries running at once: one try, one answer.
    expect(await Promise.all([buildsHere(w1), buildsHere(w1)])).toEqual([true, true])
    expect(await buildsHere(w2)).toBe(false)
    await clock.advance(REBUILD_LEASE_TTL_MS * 2)
    expect(await buildsHere(w2)).toBe(false)
    expect((await leases.holderOf(REBUILD_LEASE))?.holder).toBe('w1')
  })

  it('goes to another worker once its holder stops renewing and the lease runs out', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    const [w1, w2] = [worker(neverRenewing(leases), 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    await clock.advance(REBUILD_LEASE_TTL_MS - 1)
    expect(await buildsHere(w2)).toBe(false)
    await clock.advance(1)
    expect(await buildsHere(w2)).toBe(true)
    expect(await buildsHere(w1)).toBe(false)
  })

  it('is taken again by a holder that lost it to a Redis that kept nothing', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    const w1 = worker(ports.leases, 'w1')
    expect(await buildsHere(w1)).toBe(true)
    const first = await ports.leases.holderOf(REBUILD_LEASE)
    ports.restart()
    // Its next renewal finds the key gone: lost, and taken again when it is next asked.
    await clock.advance(REBUILD_LEASE_TTL_MS)
    expect(await buildsHere(w1)).toBe(true)
    expect((await ports.leases.holderOf(REBUILD_LEASE))?.holder).toBe('w1')
    expect(first).not.toBeNull()
  })

  it('keeps claiming after a renewal that failed while the key still names it, and locks nobody out after', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    // A renewal that failed (Redis did not answer): the lease says lost, the key still holds w1.
    const lost = new AbortController()
    const failing: Leases = { ...leases, hold: async (name, ttlMs, holder) => {
      const lease = await leases.acquire(name, ttlMs, holder)
      return lease && ({ ...lease, lost: lost.signal } as Lease)
    } }
    const [w1, w2] = [worker(failing, 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    lost.abort()
    expect(await buildsHere(w1)).toBe(true)
    expect(await buildsHere(w2)).toBe(false)
    // Once the key runs out, whoever asks first takes it.
    await clock.advance(REBUILD_LEASE_TTL_MS)
    expect(await buildsHere(w2)).toBe(true)
    expect(await buildsHere(w1)).toBe(false)
  })

  it('is given back as its process stops, and not taken again', async () => {
    const { leases } = memoryCoordination(manualClock())
    const [w1, w2] = [worker(leases, 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    releaseRebuildLease(w1)
    await Promise.resolve()
    expect(await leases.holderOf(REBUILD_LEASE)).toBeNull()
    expect(await buildsHere(w1)).toBe(false)
    expect(await buildsHere(w2)).toBe(true)
  })
})
