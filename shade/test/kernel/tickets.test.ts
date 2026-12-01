import { describe, expect, it } from 'vitest'
import { manualClock, memoryCoordination } from '../../kernel/coordination/memory.ts'
import { oneTimeTickets, whenStreamEnds } from '../../kernel/tickets.ts'

describe('oneTimeTickets', () => {
  it('gives a ticket once, for what it was bound to, until it expires', async () => {
    const clock = manualClock()
    const { cache } = memoryCoordination(clock)
    const tickets = oneTimeTickets<{ memberId: string }>('test:ticket', 60_000)
    const first = await tickets.issue(cache, { memberId: 'm1' })
    expect(first.ticket).toMatch(/^[\w-]{43}$/)
    expect(await tickets.take(cache, first.ticket)).toEqual({ memberId: 'm1' })
    expect(await tickets.take(cache, first.ticket)).toBeNull()

    const second = await tickets.issue(cache, { memberId: 'm1' })
    await clock.advance(60_000)
    expect(await tickets.take(cache, second.ticket)).toBeNull()
  })

  it('keeps only a hash of the ticket in the cache', async () => {
    const { cache } = memoryCoordination()
    const tickets = oneTimeTickets<{ memberId: string }>('test:ticket', 60_000)
    const { ticket } = await tickets.issue(cache, { memberId: 'm1' })
    expect(await cache.get(`test:ticket:${ticket}`)).toBeNull()
  })
})

describe('whenStreamEnds', () => {
  async function* parts(fail: boolean) {
    yield new Uint8Array([1])
    if (fail) throw new Error('broken')
    yield new Uint8Array([2])
  }

  it('calls done when the body ends, fails or is dropped', async () => {
    let done = 0
    for await (const _ of whenStreamEnds(parts(false), () => done++)) { /* read it all */ }
    expect(done).toBe(1)

    const readAll = async () => {
      for await (const _ of whenStreamEnds(parts(true), () => done++)) { /* read it all */ }
    }
    await expect(readAll()).rejects.toThrow('broken')
    expect(done).toBe(2)

    for await (const _ of whenStreamEnds(parts(false), () => done++)) break
    expect(done).toBe(3)
  })

  it('calls done once when the stream is cancelled before the first read, and not twice when it also ends', async () => {
    let done = 0
    const stream = whenStreamEnds(parts(false), () => done++)[Symbol.asyncIterator]()
    await stream.return?.()
    expect(done).toBe(1)
    await stream.return?.()
    expect(done).toBe(1)
  })
})
