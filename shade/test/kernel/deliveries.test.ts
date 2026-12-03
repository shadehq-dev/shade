import { eq, sql } from 'drizzle-orm'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../kernel/db/testing.ts'
import { claimDelivery, deliveryPage, giveUpDelivery, SENDING_CUT_OFF_MS, settleDelivery, settleTry, shownStatus, sweepDeliveries } from '../../kernel/deliveries.ts'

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
    await test.owner.execute(sql`create table test_deliveries (id text primary key, status text not null, attempts integer not null, error text)`)
  })
  afterEach(async () => {
    await test.drop()
  })

  const row = async (id: string) => (await test.owner.select().from(deliveries).where(eq(deliveries.id, id)))[0]
  const add = (id: string, status: string, attempts: number) => test.owner.insert(deliveries).values({ id, status, attempts })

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

/** A delivery table as webhooks and channels keep one: also the last answer, when it was made and when it last changed. */
const tried = pgTable('test_tried_deliveries', {
  id: text('id').primaryKey(),
  owner: text('owner').notNull(),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  responseStatus: integer('response_status'),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
})

describe('the tries of a delivery sent over the network', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`create table test_tried_deliveries (id text primary key, owner text not null, status text not null, attempts integer not null default 0, response_status integer, error text, created_at timestamptz not null default now(), at timestamptz not null default now())`)
  })
  afterEach(async () => {
    await test.drop()
  })

  const row = async (id: string) => (await test.owner.select().from(tried).where(eq(tried.id, id)))[0]
  const add = (id: string, status: string, values: Partial<typeof tried.$inferInsert> = {}) => test.owner.insert(tried).values({ id, owner: 'a', status, ...values })
  const cutOff = () => new Date(Date.now() - SENDING_CUT_OFF_MS - 1000)

  it('claims a delivery in one of the given statuses, or cut off while sending, and counts the try', async () => {
    await add('queued', 'queued')
    await add('retrying', 'retrying', { attempts: 2 })
    await add('cut-off', 'sending', { attempts: 1, at: cutOff() })
    const claimed = await claimDelivery(test.db, tried, 'queued', ['queued'])
    expect(claimed).toMatchObject({ id: 'queued', owner: 'a', status: 'sending', attempts: 1 })
    expect(await claimDelivery(test.db, tried, 'retrying', ['queued', 'retrying'])).toMatchObject({ status: 'sending', attempts: 3 })
    expect(await claimDelivery(test.db, tried, 'cut-off', ['queued'])).toMatchObject({ status: 'sending', attempts: 2 })
  })

  it('does not claim a delivery sending now, delivered, failed or gone', async () => {
    await add('sending', 'sending', { attempts: 1 })
    await add('delivered', 'delivered', { attempts: 1 })
    await add('failed', 'failed', { attempts: 6 })
    for (const id of ['sending', 'delivered', 'failed', 'gone']) expect(await claimDelivery(test.db, tried, id, ['queued'])).toBeNull()
    expect(await row('sending')).toMatchObject({ status: 'sending', attempts: 1 })
    expect(await row('failed')).toMatchObject({ status: 'failed', attempts: 6 })
  })

  it('shows a delivery cut off while sending as queued', async () => {
    expect(shownStatus({ status: 'sending', at: cutOff() })).toBe('queued')
    expect(shownStatus({ status: 'sending', at: new Date() })).toBe('sending')
    expect(shownStatus({ status: 'failed', at: cutOff() })).toBe('failed')
  })

  it('settles a try: delivered, queued for the next try, or failed on the last', async () => {
    await add('ok', 'sending', { attempts: 1 })
    await add('again', 'sending', { attempts: 1 })
    await add('last', 'sending', { attempts: 6 })
    expect(await settleTry(test.db, tried, { id: 'ok', attempts: 1 }, { ok: true, status: 200, error: 'ignored' }, false)).toBe('delivered')
    expect(await settleTry(test.db, tried, { id: 'again', attempts: 1 }, { ok: false, status: 500, error: 'Server error' }, false)).toBe('queued')
    expect(await settleTry(test.db, tried, { id: 'last', attempts: 6 }, { ok: false, status: null, error: 'Timed out' }, true)).toBe('failed')
    expect(await row('ok')).toMatchObject({ status: 'delivered', responseStatus: 200, error: null })
    expect(await row('again')).toMatchObject({ status: 'queued', responseStatus: 500, error: 'Server error' })
    expect(await row('last')).toMatchObject({ status: 'failed', responseStatus: null, error: 'Timed out' })
  })

  it('settles nothing for a try cut off and claimed again', async () => {
    await add('a', 'sending', { attempts: 2 })
    expect(await settleTry(test.db, tried, { id: 'a', attempts: 1 }, { ok: false, status: null, error: 'late' }, true)).toBeNull()
    expect(await row('a')).toMatchObject({ status: 'sending', attempts: 2, error: null })
  })

  it('gives up a delivery that was not delivered, with the error\'s message', async () => {
    await add('sending', 'sending', { attempts: 6 })
    await add('queued', 'queued', { attempts: 3 })
    await add('delivered', 'delivered', { attempts: 1 })
    expect(await giveUpDelivery(test.db, tried, 'sending', new Error('Timed out'))).toMatchObject({ id: 'sending', owner: 'a', status: 'failed', error: 'Timed out' })
    expect(await giveUpDelivery(test.db, tried, 'queued', 'not an error')).toMatchObject({ status: 'failed', error: 'It stopped part way' })
    expect(await giveUpDelivery(test.db, tried, 'delivered', new Error('Timed out'))).toBeNull()
    expect(await giveUpDelivery(test.db, tried, 'gone', new Error('Timed out'))).toBeNull()
    expect(await row('delivered')).toMatchObject({ status: 'delivered', error: null })
  })

  it('gives a page of one owner\'s deliveries, newest first, with how many there are', async () => {
    for (let i = 1; i <= 5; i++) await add(`a${i}`, 'delivered', { createdAt: new Date(Date.UTC(2026, 0, i)) })
    await add('b1', 'delivered', { owner: 'b' })
    const of = eq(tried.owner, 'a')
    const first = await deliveryPage(test.db, tried, test.owner.select().from(tried).$dynamic(), of, 1, 2)
    expect(first.rows.map(item => item.id)).toEqual(['a5', 'a4'])
    expect(first.total).toBe(5)
    expect((await deliveryPage(test.db, tried, test.owner.select().from(tried).$dynamic(), of, 3, 2)).rows.map(item => item.id)).toEqual(['a1'])
    // A page below 1 or not whole is read as the page it rounds down to, at least the first.
    expect((await deliveryPage(test.db, tried, test.owner.select().from(tried).$dynamic(), of, 0, 2)).rows.map(item => item.id)).toEqual(['a5', 'a4'])
    expect((await deliveryPage(test.db, tried, test.owner.select().from(tried).$dynamic(), of, 2.7, 2)).rows.map(item => item.id)).toEqual(['a3', 'a2'])
  })
})
