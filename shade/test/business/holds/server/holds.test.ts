import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { confirmHold, extendGroup, groupHolds, heldCount, heldCounts, heldRanges, hold, holdsTopic, releaseGroup, releaseHold } from '../../../../modules/business/holds/server/holds.ts'
import { sweepHolds } from '../../../../modules/business/holds/server/sweep.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { isShadeError } from '../../../../kernel/errors.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('holds (decision 0002 point 21.5)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.holds)
  })

  const core = (): ServiceContext => testContext(test.db, { actor: testActor('admin', 'Admin') })
  const ctx = (plugin = 'shop'): ServiceContext => forModule(core(), plugin)

  const now = new Date('2026-11-18T10:00:00Z')
  const later = new Date('2026-11-18T10:30:00Z')
  const refusal = async (promise: Promise<unknown>): Promise<string | undefined> => {
    try {
      await promise
    } catch (error) {
      if (isShadeError(error)) return error.key
      throw error
    }
    return undefined
  }

  it('holds up to the capacity and refuses one more, saying how many are left', async () => {
    await hold(ctx(), { resource: 'sku:A', quantity: 2, capacity: 3, expiresAt: later }, now)
    expect(await heldCount(ctx(), 'sku:A', { at: now })).toBe(2)
    const error = await hold(ctx(), { resource: 'sku:A', quantity: 2, capacity: 3, expiresAt: later }, now).catch((caught: unknown) => caught)
    expect(isShadeError(error) && { key: error.key, params: error.params }).toEqual({ key: 'holds.errors.full', params: { available: 1 } })
    await hold(ctx(), { resource: 'sku:A', capacity: 3, expiresAt: later }, now)
    expect(await heldCount(ctx(), 'sku:A', { at: now })).toBe(3)
    expect(await heldCounts(ctx(), ['sku:A', 'sku:B'], { at: now })).toEqual(new Map([['sku:A', 3], ['sku:B', 0]]))
  })

  it('never holds the last place twice when callers race', async () => {
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => hold(ctx(), { resource: 'seat', capacity: 3, expiresAt: later }, now)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(3)
    expect(await heldCount(ctx(), 'seat', { at: now })).toBe(3)
  })

  it('stops counting a held hold at its expiry, and refuses to confirm it after', async () => {
    const held = await hold(ctx(), { resource: 'sku:A', capacity: 1, expiresAt: later }, now)
    const after = new Date(later.getTime() + 1000)
    expect(await heldCount(ctx(), 'sku:A', { at: after })).toBe(0)
    expect(await confirmHold(ctx(), held.id, {}, after)).toBeNull()
    await hold(ctx(), { resource: 'sku:A', capacity: 1, expiresAt: new Date(after.getTime() + 60_000) }, after)
  })

  it('keeps counting a confirmed hold, and stops counting a taken one', async () => {
    const seat = await hold(ctx(), { resource: 'seat', expiresAt: later }, now)
    expect(await confirmHold(ctx(), seat.id, {}, now)).toMatchObject({ status: 'confirmed', expiresAt: null })
    expect(await heldCount(ctx(), 'seat', { at: new Date('2027-01-01T00:00:00Z') })).toBe(1)

    const stock = await hold(ctx(), { resource: 'sku:A', quantity: 2, holders: ['contact:1'], expiresAt: later }, now)
    expect(await confirmHold(ctx(), stock.id, { taken: true }, now)).toMatchObject({ status: 'taken', holders: [] })
    expect(await heldCount(ctx(), 'sku:A', { at: now })).toBe(0)
    expect(await confirmHold(ctx(), stock.id, { taken: true }, now)).toBeNull()
  })

  it('releases one hold, or a group, and counts them no more', async () => {
    const one = await hold(ctx(), { resource: 'sku:A', group: 'order:1', expiresAt: later }, now)
    await hold(ctx(), { resource: 'sku:B', quantity: 3, group: 'order:1', expiresAt: later }, now)
    await hold(ctx(), { resource: 'sku:B', group: 'order:2', expiresAt: later }, now)
    expect(await releaseHold(ctx(), one.id, now)).toMatchObject({ status: 'released' })
    expect(await releaseHold(ctx(), one.id, now)).toBeNull()
    expect(await releaseGroup(ctx(), 'order:1', now)).toHaveLength(1)
    expect(await heldCount(ctx(), 'sku:B', { at: now })).toBe(1)
    expect((await groupHolds(ctx(), 'order:1')).map(entry => [entry.resource, entry.status])).toEqual([['sku:A', 'released'], ['sku:B', 'released']])
  })

  it('moves the expiry of a group\'s running holds, never of one that ended', async () => {
    const running = await hold(ctx(), { resource: 'sku:A', group: 'order:3', expiresAt: later }, now)
    const gone = await hold(ctx(), { resource: 'sku:B', group: 'order:3', expiresAt: later }, now)
    await releaseHold(ctx(), gone.id, now)
    const longer = new Date(later.getTime() + 3_600_000)
    expect((await extendGroup(ctx(), 'order:3', longer, now)).map(entry => entry.id)).toEqual([running.id])
    expect(await heldCount(ctx(), 'sku:A', { at: new Date(later.getTime() + 1000) })).toBe(1)
    expect(await extendGroup(ctx('other'), 'order:3', longer, now)).toEqual([])
    await expect(extendGroup(ctx(), 'order:3', now, now)).rejects.toThrow(/in the future/)
  })

  it('refuses a time range that overlaps a held or confirmed one beyond the capacity, buffer included', async () => {
    const range = (from: string, to: string) => ({ start: new Date(`2026-11-20T${from}:00Z`), end: new Date(`2026-11-20T${to}:00Z`) })
    const first = await hold(ctx(), { resource: 'calendar:default', capacity: 1, during: range('09:00', '09:30'), expiresAt: later }, now)
    await confirmHold(ctx(), first.id, {}, now)
    // Touching ends don't overlap; a buffer of 15 minutes makes them.
    await hold(ctx(), { resource: 'calendar:default', capacity: 1, during: range('09:30', '10:00'), expiresAt: later }, now)
    expect(await refusal(hold(ctx(), { resource: 'calendar:default', capacity: 1, during: range('10:00', '10:30'), bufferMinutes: 15, expiresAt: later }, now))).toBe('holds.errors.full')
    expect(await refusal(hold(ctx(), { resource: 'calendar:default', capacity: 1, during: range('09:15', '09:45'), expiresAt: later }, now))).toBe('holds.errors.full')
    // Capacity 2: a second hold overlapping the first fits.
    await hold(ctx(), { resource: 'calendar:default', capacity: 2, during: range('09:00', '09:20'), expiresAt: later }, now)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('09:00', '09:20'), at: now })).toBe(2)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('11:00', '12:00'), at: now })).toBe(0)
    expect((await heldRanges(ctx(), 'calendar:default', { during: range('09:40', '11:00'), at: now })).map(held => [held.start.toISOString(), held.quantity])).toEqual([['2026-11-20T09:30:00.000Z', 1]])
  })

  it('counts a time range by the most held at one moment, not the sum of every overlapping hold', async () => {
    const range = (from: string, to: string) => ({ start: new Date(`2026-11-20T${from}:00Z`), end: new Date(`2026-11-20T${to}:00Z`) })
    const two = { resource: 'calendar:default', capacity: 2, expiresAt: later }
    // 09:00–09:30 and 09:30–10:00 follow each other: one place in use at any moment, so a 90-minute hold fits beside them.
    await hold(ctx(), { ...two, during: range('09:00', '09:30') }, now)
    await hold(ctx(), { ...two, during: range('09:30', '10:00') }, now)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('09:00', '10:30'), at: now })).toBe(1)
    await hold(ctx(), { ...two, during: range('09:00', '10:30') }, now)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('09:00', '10:30'), at: now })).toBe(2)
    // Now two are held from 09:00 to 10:00: anything there is refused, and right after 10:00 one place is left.
    expect(await refusal(hold(ctx(), { ...two, during: range('09:45', '10:15') }, now))).toBe('holds.errors.full')
    await hold(ctx(), { ...two, during: range('10:00', '10:30') }, now)
    expect(await refusal(hold(ctx(), { ...two, during: range('10:15', '10:45') }, now))).toBe('holds.errors.full')
    // Touching ends don't overlap: 10:30 is free again for both places; a buffer of 15 minutes reaches back into them.
    await hold(ctx(), { ...two, during: range('10:30', '11:00') }, now)
    await hold(ctx(), { ...two, during: range('10:30', '11:00') }, now)
    expect(await refusal(hold(ctx(), { ...two, during: range('11:00', '11:30') }, now))).toBeUndefined()
    expect(await heldCount(ctx(), 'calendar:default', { during: range('11:10', '11:40'), at: now })).toBe(1)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('11:10', '11:40'), bufferMinutes: 15, at: now })).toBe(2)
    expect(await refusal(hold(ctx(), { ...two, during: range('11:10', '11:40'), bufferMinutes: 15 }, now))).toBe('holds.errors.full')
  })

  it('refuses a time range where three would overlap at one moment with two places', async () => {
    const range = (from: string, to: string) => ({ start: new Date(`2026-11-20T${from}:00Z`), end: new Date(`2026-11-20T${to}:00Z`) })
    const two = { resource: 'calendar:default', capacity: 2, expiresAt: later }
    await hold(ctx(), { ...two, during: range('09:00', '10:00') }, now)
    await hold(ctx(), { ...two, during: range('09:30', '10:30') }, now)
    const error = await hold(ctx(), { ...two, during: range('09:45', '09:50') }, now).catch((caught: unknown) => caught)
    expect(isShadeError(error) && { key: error.key, params: error.params }).toEqual({ key: 'holds.errors.full', params: { available: 0 } })
    // Before 09:30 only one is held.
    await hold(ctx(), { ...two, during: range('08:30', '09:30') }, now)
  })

  it('never takes the last place at one moment twice when callers race for a time range', async () => {
    const range = (from: string, to: string) => ({ start: new Date(`2026-11-20T${from}:00Z`), end: new Date(`2026-11-20T${to}:00Z`) })
    const two = { resource: 'calendar:default', capacity: 2, expiresAt: later }
    await hold(ctx(), { ...two, during: range('09:00', '09:30') }, now)
    await hold(ctx(), { ...two, during: range('09:30', '10:00') }, now)
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => hold(ctx(), { ...two, during: range('09:00', '10:30') }, now)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await heldCount(ctx(), 'calendar:default', { during: range('09:00', '10:30'), at: now })).toBe(2)
  })

  it('limits running holds per holder with a quota, each holder apart', async () => {
    const order = (holders: string[]) => hold(ctx(), { resource: 'orders', holders, quota: 2, expiresAt: later }, now)
    await order(['contact:1', 'ip:a'])
    const second = await order(['contact:1', 'ip:b'])
    expect(await refusal(order(['contact:1', 'ip:c']))).toBe('holds.errors.quota')
    expect(await refusal(order(['contact:2', 'ip:a']))).toBeUndefined()
    expect(await refusal(order(['contact:3', 'ip:a']))).toBe('holds.errors.quota')
    // Ended holds keep nobody's key, and count no more.
    await releaseHold(ctx(), second.id, now)
    await order(['contact:1', 'ip:c'])
  })

  it('keeps each plugin to its own holds', async () => {
    const mine = await hold(ctx('shop'), { resource: 'sku:A', capacity: 1, group: 'g', expiresAt: later }, now)
    await hold(ctx('tickets'), { resource: 'sku:A', capacity: 1, expiresAt: later }, now)
    expect(await releaseHold(ctx('tickets'), mine.id, now)).toBeNull()
    expect(await confirmHold(ctx('tickets'), mine.id, {}, now)).toBeNull()
    expect(await groupHolds(ctx('tickets'), 'g')).toEqual([])
    await expect(hold(core(), { resource: 'sku:A', expiresAt: later }, now)).rejects.toThrow(/context SHADE gave/)
  })

  it('rolls a hold back with its transaction', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await hold(tx, { resource: 'sku:A', capacity: 1, expiresAt: later }, now)
      throw new Error('checkout failed')
    })).rejects.toThrow('checkout failed')
    expect(await heldCount(ctx(), 'sku:A', { at: now })).toBe(0)
  })

  it('refuses programming errors plainly', async () => {
    await expect(hold(ctx(), { resource: '', expiresAt: later }, now)).rejects.toThrow(/resource/)
    await expect(hold(ctx(), { resource: 'a', quantity: 0, expiresAt: later }, now)).rejects.toThrow(/quantity/)
    await expect(hold(ctx(), { resource: 'a', expiresAt: now }, now)).rejects.toThrow(/expires after now/)
    await expect(hold(ctx(), { resource: 'a', quota: 1, expiresAt: later }, now)).rejects.toThrow(/holders/)
    await expect(hold(ctx(), { resource: 'a', during: { start: later, end: now }, expiresAt: later }, now)).rejects.toThrow(/ends after/)
  })

  it('sweeps expired holds and deletes ended ones after a week', async () => {
    const held = await hold(ctx(), { resource: 'sku:A', holders: ['contact:1'], expiresAt: later }, now)
    const after = new Date(later.getTime() + 1000)
    expect(await sweepHolds(core(), after)).toEqual({ expired: 1, lapsed: 0, deleted: 0 })
    const [row] = await test.owner.select().from(tables.holds)
    expect(row).toMatchObject({ id: held.id, status: 'expired', holders: [] })
    expect(await sweepHolds(core(), new Date(after.getTime() + 8 * 24 * 60 * 60_000))).toEqual({ expired: 0, lapsed: 0, deleted: 1 })
  })

  it('names a realtime topic for every resource', () => {
    expect(holdsTopic('sku:A-1')).toBe('holds:sku:A-1')
    expect(holdsTopic('sku:een paar')).toMatch(/^holds:~[0-9a-f]{32}$/)
  })
})
