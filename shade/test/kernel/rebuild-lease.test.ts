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
  afterEach(async () => {
    await Promise.all(made.splice(0).map(trigger => releaseRebuildLease(trigger)))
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

  it('does not build when the key is gone and another worker takes it between the question and the claim', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    let rival = false
    // The moment this worker claims, w2 has just taken the key: its claim finds it held.
    const leases: Leases = { ...ports.leases, hold: async (name, ttlMs, holder, signal) => {
      if (rival) await ports.leases.hold(name, ttlMs, 'w2', new AbortController().signal)
      return ports.leases.hold(name, ttlMs, holder, signal)
    } }
    const w1 = worker(leases, 'w1')
    expect(await buildsHere(w1)).toBe(true)
    ports.restart()
    rival = true
    expect(await buildsHere(w1)).toBe(false)
    expect((await ports.leases.holderOf(REBUILD_LEASE))?.holder).toBe('w2')
  })

  it('keeps the lease through a renewal that went unanswered, renewing it again while its key still names it', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    // A renewal Redis did not answer: the lease says lost and renews no more, while the key still holds w1's token.
    const lost = new AbortController()
    const blip: Leases = { ...leases, hold: async (name, ttlMs, holder) => {
      const lease = await leases.acquire(name, ttlMs, holder)
      return lease && ({ ...lease, lost: lost.signal } as Lease)
    } }
    const [w1, w2] = [worker(blip, 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    lost.abort()
    // Asked again before the key runs out: held again, and renewed, long past the time the key had left.
    expect(await buildsHere(w1)).toBe(true)
    await clock.advance(REBUILD_LEASE_TTL_MS * 3)
    expect(await buildsHere(w2)).toBe(false)
    expect(await buildsHere(w1)).toBe(true)
    expect((await leases.holderOf(REBUILD_LEASE))?.holder).toBe('w1')
  })

  it('does not resume a lease that ran out meanwhile: whoever asks first takes it', async () => {
    const clock = manualClock()
    const { leases } = memoryCoordination(clock)
    const lost = new AbortController()
    const blip: Leases = { ...leases, hold: async (name, ttlMs, holder) => {
      const lease = await leases.acquire(name, ttlMs, holder)
      return lease && ({ ...lease, lost: lost.signal } as Lease)
    } }
    const [w1, w2] = [worker(blip, 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    lost.abort()
    await clock.advance(REBUILD_LEASE_TTL_MS)
    expect(await buildsHere(w2)).toBe(true)
    expect(await buildsHere(w1)).toBe(false)
  })

  it('is given back as its process stops, and not taken again', async () => {
    const { leases } = memoryCoordination(manualClock())
    const [w1, w2] = [worker(leases, 'w1'), worker(leases, 'w2')]
    expect(await buildsHere(w1)).toBe(true)
    await releaseRebuildLease(w1)
    expect(await leases.holderOf(REBUILD_LEASE)).toBeNull()
    expect(await buildsHere(w1)).toBe(false)
    expect(await buildsHere(w2)).toBe(true)
  })

  it('is given back after a question under way took it', async () => {
    const { leases } = memoryCoordination(manualClock())
    const w1 = worker(leases, 'w1')
    // A delivery asks as the process closes: the lease it takes is given back too.
    const asked = buildsHere(w1)
    await releaseRebuildLease(w1)
    expect(await asked).toBe(true)
    expect(await leases.holderOf(REBUILD_LEASE)).toBeNull()
  })

  it('is given back when its last renewal went unanswered but the key still holds its value', async () => {
    const { leases } = memoryCoordination(manualClock())
    const lost = new AbortController()
    const blip: Leases = { ...leases, hold: async (name, ttlMs, holder) => {
      const lease = await leases.acquire(name, ttlMs, holder)
      // As a lost lease does, its own release no longer drops the key.
      return lease && ({ ...lease, lost: lost.signal, release: async () => lost.signal.aborted ? undefined : lease.release() } as Lease)
    } }
    const w1 = worker(blip, 'w1')
    expect(await buildsHere(w1)).toBe(true)
    lost.abort()
    await releaseRebuildLease(w1)
    expect(await leases.holderOf(REBUILD_LEASE)).toBeNull()
  })
})
