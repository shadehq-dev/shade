import { eq, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { settleDelivery, sweepDeliveries } from '../../kernel/deliveries.ts'

/** A delivery table as webhooks, forms and email keep one: a status and the count of tries. */
const deliveries = pgTable('test_deliveries', {
  id: text('id').primaryKey(),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull(),
  error: text('error')
})

describe('settleDelivery (state machines audit, S2)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.execute(sql`create table test_deliveries (id text primary key, status text not null, attempts integer not null, error text)`)
  })
  afterEach(async () => {
    await test.drop()
  })

  const row = async (id: string) => (await test.db.select().from(deliveries).where(eq(deliveries.id, id)))[0]
  const add = (id: string, status: string, attempts: number) => test.db.insert(deliveries).values({ id, status, attempts })

  it('settles a row still in its claim (sending by default), and only that row', async () => {
    await add('a', 'sending', 1)
    await add('b', 'sending', 1)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'a'), { status: 'delivered' })).toBe(true)
    expect(await row('a')).toMatchObject({ status: 'delivered' })
    expect(await row('b')).toMatchObject({ status: 'sending' })
  })

  it('never writes failed over a row that left the claim: delivered meanwhile, or given back to the queue', async () => {
    await add('done', 'delivered', 2)
    await add('requeued', 'queued', 1)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'done'), { status: 'failed', error: 'timeout' })).toBe(false)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'requeued'), { status: 'failed', error: 'timeout' })).toBe(false)
    expect(await row('done')).toMatchObject({ status: 'delivered', error: null })
    expect(await row('requeued')).toMatchObject({ status: 'queued', error: null })
  })

  it('takes a list of claimed states', async () => {
    await add('a', 'retrying', 1)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'a'), { status: 'sent' }, { status: ['sending', 'retrying'] })).toBe(true)
    expect(await row('a')).toMatchObject({ status: 'sent' })
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'a'), { status: 'failed' }, { status: ['sending', 'retrying'] })).toBe(false)
  })

  it('changes nothing for a try cut off and claimed again: its attempts no longer match', async () => {
    // Try 1 timed out; try 2 claimed the row (attempts 2) and is still sending when try 1 finishes late.
    await add('a', 'sending', 2)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'a'), { status: 'failed', error: 'late' }, { attempts: 1 })).toBe(false)
    expect(await row('a')).toMatchObject({ status: 'sending', attempts: 2, error: null })
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'a'), { status: 'delivered' }, { attempts: 2 })).toBe(true)
    expect(await row('a')).toMatchObject({ status: 'delivered' })
  })

  it('sweeps the rows still in a claim that went stale, and leaves the others as they are', async () => {
    await add('cut-off', 'sending', 1)
    await add('fresh', 'sending', 1)
    await add('done', 'delivered', 1)
    const stale = sql`${deliveries.id} in ('cut-off', 'done')`
    expect(await sweepDeliveries(test.db, deliveries, stale, { status: 'failed', error: 'Interrupted' }, 'sending')).toBe(1)
    expect(await row('cut-off')).toMatchObject({ status: 'failed', error: 'Interrupted' })
    expect(await row('fresh')).toMatchObject({ status: 'sending', error: null })
    expect(await row('done')).toMatchObject({ status: 'delivered', error: null })
    // Settled once: a second sweep finds nothing, and a late try changes nothing either.
    expect(await sweepDeliveries(test.db, deliveries, stale, { status: 'failed' }, ['sending', 'retrying'])).toBe(0)
    expect(await settleDelivery(test.db, deliveries, eq(deliveries.id, 'cut-off'), { status: 'delivered' })).toBe(false)
  })
})
