import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { moduleHears } from '../../../../kernel/events/index.ts'
import { heldCount, hold, releaseHold } from '../../../../modules/business/holds/server/holds.ts'
import { sweepHolds } from '../../../../modules/business/holds/server/sweep.ts'
import { acceptOffer, claim, groupClaims, offerNext, withdrawClaim } from '../../../../modules/business/holds/server/waitlists.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('waitlists, a feature of holds (decision 0002 point 21.5)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.holdClaims)
    await test.owner.delete(tables.holds)
    await test.owner.delete(tables.events)
  })

  const core = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = (plugin = 'salon'): ServiceContext => forModule(core(), plugin)

  const now = new Date('2026-11-18T10:00:00Z')
  const later = new Date('2026-11-18T10:30:00Z')
  const slot = { start: new Date('2026-11-20T09:00:00Z'), end: new Date('2026-11-20T09:30:00Z') }
  const resource = 'calendar:default'

  it('keeps a line in order, one running claim per holder', async () => {
    const first = await claim(ctx(), { resource, during: slot, holder: 'contact:1', group: 'appointment:1' })
    const second = await claim(ctx(), { resource, during: slot, holder: 'contact:2' })
    expect([first.position, second.position]).toEqual([1, 2])
    expect(await claim(ctx(), { resource, during: slot, holder: 'contact:1' })).toMatchObject({ id: first.id, position: 1 })
    // Another range is another line.
    expect((await claim(ctx(), { resource, during: { ...slot, start: new Date('2026-11-20T08:30:00Z') }, holder: 'contact:2' })).position).toBe(1)
    expect((await groupClaims(ctx(), 'appointment:1')).map(entry => entry.id)).toEqual([first.id])
  })

  it('offers freed room to the first in line, in order, and accepted offers count', async () => {
    const booked = await hold(ctx(), { resource, capacity: 1, during: slot, expiresAt: later }, now)
    const first = await claim(ctx(), { resource, during: slot, holder: 'contact:1', group: 'appointment:1' })
    await claim(ctx(), { resource, during: slot, holder: 'contact:2' })
    // Full: nothing to offer.
    expect(await offerNext(ctx(), resource, { capacity: 1, during: slot, offerMinutes: 30 }, now)).toEqual([])
    await releaseHold(ctx(), booked.id, now)
    const offers = await offerNext(ctx(), resource, { capacity: 1, during: slot, offerMinutes: 30 }, now)
    expect(offers.map(offer => [offer.claim.id, offer.claim.status, offer.hold.holders, offer.hold.group])).toEqual([[first.id, 'offered', ['contact:1'], 'appointment:1']])
    expect(await heldCount(ctx(), resource, { during: slot, at: now })).toBe(1)
    expect(await acceptOffer(ctx(), first.id, now)).toMatchObject({ status: 'confirmed' })
    expect(await acceptOffer(ctx(), first.id, now)).toBeNull()
    expect((await groupClaims(ctx(), 'appointment:1'))[0]).toMatchObject({ status: 'accepted', holder: null })
  })

  it('stops at a first claim that doesn\'t fit rather than letting a smaller one past', async () => {
    await claim(ctx(), { resource: 'seats', quantity: 3, holder: 'contact:1' })
    await claim(ctx(), { resource: 'seats', holder: 'contact:2' })
    expect(await offerNext(ctx(), 'seats', { capacity: 2, offerMinutes: 10 }, now)).toEqual([])
    expect((await offerNext(ctx(), 'seats', { capacity: 4, offerMinutes: 10 }, now)).map(offer => offer.claim.quantity)).toEqual([3, 1])
  })

  it('lapses an offer that runs out, which frees its room for the next in line', async () => {
    const first = await claim(ctx(), { resource, during: slot, holder: 'contact:1', group: 'appointment:1' })
    const second = await claim(ctx(), { resource, during: slot, holder: 'contact:2' })
    await offerNext(ctx(), resource, { capacity: 1, during: slot, offerMinutes: 30 }, now)
    const after = new Date(later.getTime() + 1000)
    expect(await sweepHolds(core(), after)).toMatchObject({ expired: 1, lapsed: 1 })
    expect(await acceptOffer(ctx(), first.id, after)).toBeNull()
    expect((await groupClaims(ctx(), 'appointment:1'))[0]).toMatchObject({ status: 'lapsed', holder: null })
    // The expired offer told the module its room came free: the next claim gets it.
    const freed = await test.owner.select().from(tables.events).where(eq(tables.events.name, 'holds.hold.freed'))
    expect(freed.map(event => event.data)).toEqual([{ owner: 'salon', resource, quantity: 1, start: slot.start.toISOString(), end: slot.end.toISOString() }])
    expect((await offerNext(ctx(), resource, { capacity: 1, during: slot, offerMinutes: 30 }, after)).map(offer => offer.claim.id)).toEqual([second.id])
  })

  it('withdraws a claim and releases its offer; a started range ends its line', async () => {
    const first = await claim(ctx(), { resource, during: slot, holder: 'contact:1' })
    await offerNext(ctx(), resource, { capacity: 1, during: slot, offerMinutes: 30 }, now)
    expect(await withdrawClaim(ctx(), first.id, now)).toMatchObject({ status: 'withdrawn', holder: null })
    expect(await withdrawClaim(ctx(), first.id, now)).toBeNull()
    expect(await heldCount(ctx(), resource, { during: slot, at: now })).toBe(0)
    await claim(ctx(), { resource, during: slot, holder: 'contact:2' })
    expect((await sweepHolds(core(), new Date(slot.start.getTime() + 1000))).lapsed).toBe(1)
  })

  it('tells only the module whose hold was freed', async () => {
    const own = await hold(ctx(), { resource, expiresAt: later }, now)
    await releaseHold(ctx(), own.id, now)
    const [event] = await test.owner.select().from(tables.events).where(eq(tables.events.name, 'holds.hold.freed'))
    const heard = { id: event!.id, name: event!.name, subject: { type: 'hold', id: own.id }, data: event!.data } as Parameters<typeof moduleHears>[0]
    expect([moduleHears(heard, 'salon'), moduleHears(heard, 'shop')]).toEqual([true, false])
  })

  it('keeps each plugin to its own claims', async () => {
    const mine = await claim(ctx('salon'), { resource, holder: 'contact:1', group: 'g' })
    expect(await withdrawClaim(ctx('shop'), mine.id, now)).toBeNull()
    expect(await acceptOffer(ctx('shop'), mine.id, now)).toBeNull()
    expect(await groupClaims(ctx('shop'), 'g')).toEqual([])
    expect(await offerNext(ctx('shop'), resource, { capacity: 5, offerMinutes: 10 }, now)).toEqual([])
  })
})
