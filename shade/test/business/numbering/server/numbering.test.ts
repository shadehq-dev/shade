import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { nextNumber } from '../../../../modules/business/numbering/server/numbering.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forModule, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { testActor, testContext } from '../../../testing/context.ts'

describe('numbering (decision 0002 point 21.7)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.numberSeries)
  })

  const ctx = (plugin = 'shop'): ServiceContext => forModule(testContext(test.db, { actor: testActor('admin', 'Admin') }), plugin)

  const take = (series: string, options: Parameters<typeof nextNumber>[2] = {}, plugin = 'shop') =>
    inTransaction(ctx(plugin), tx => nextNumber(tx, series, options))

  it('numbers a series 1, 2, 3 within the year, padded to its digits', async () => {
    const at = new Date('2026-05-01T12:00:00Z')
    expect(await take('invoices', { at })).toEqual({ number: '2026-0001', year: 2026, sequence: 1 })
    expect((await take('invoices', { at })).number).toBe('2026-0002')
    expect((await take('orders', { at, digits: 6 })).number).toBe('2026-000001')
  })

  it('starts again each year, in the site time zone', async () => {
    expect((await take('invoices', { at: new Date('2026-12-31T12:00:00Z') })).number).toBe('2026-0001')
    // 23:30 UTC on 31 December is already 1 January in Amsterdam.
    expect((await take('invoices', { at: new Date('2026-12-31T23:30:00Z') })).number).toBe('2027-0001')
  })

  it('keeps each plugin to its own series', async () => {
    const at = new Date('2026-05-01T12:00:00Z')
    await take('invoices', { at }, 'shop')
    expect((await take('invoices', { at }, 'tickets')).number).toBe('2026-0001')
  })

  it('gives a number back when its transaction rolls back: no gap', async () => {
    const at = new Date('2026-05-01T12:00:00Z')
    await take('invoices', { at })
    await expect(inTransaction(ctx(), async (tx) => {
      await nextNumber(tx, 'invoices', { at })
      throw new Error('the order failed')
    })).rejects.toThrow('the order failed')
    expect((await take('invoices', { at })).number).toBe('2026-0002')
  })

  it('never gives one number twice to callers at the same time, and leaves no gap', async () => {
    const at = new Date('2026-05-01T12:00:00Z')
    const numbers = await Promise.all(Array.from({ length: 12 }, () => take('invoices', { at })))
    expect(numbers.map(taken => taken.sequence).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
  })

  it('refuses outside a transaction, for a context no plugin was given, and a malformed series', async () => {
    await expect(nextNumber(ctx(), 'invoices')).rejects.toThrow(/transaction/)
    await expect(inTransaction({ ...ctx() }, tx => nextNumber(tx, 'invoices'))).rejects.toThrow(/context SHADE gave/)
    await expect(take('Invoices!')).rejects.toThrow(/small letters/)
    expect(await test.owner.select().from(tables.numberSeries)).toEqual([])
  })

  it('starts a new series at its first number, as a country rule may set it (decision 0019 point 2.5)', async () => {
    const at = new Date('2026-05-01T12:00:00Z')
    expect((await take('invoices', { at, firstNumber: 100 })).number).toBe('2026-0100')
    // The next number follows; a new year starts at the first number again.
    expect((await take('invoices', { at })).number).toBe('2026-0101')
    expect((await take('invoices', { at: new Date('2027-01-02T12:00:00Z'), firstNumber: 100 })).number).toBe('2027-0100')
    await expect(take('invoices', { at, firstNumber: 0 })).rejects.toThrow(/first number/)
  })
})
