import { eq, sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { defineLifecycle } from '../../../../business/lifecycle/server/lifecycle.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forPlugin, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/** A plugin's table with a status, as a shop's orders. */
const parcels = pgTable('lifecycle_parcels', { id: text('id').primaryKey(), status: text('status').notNull(), note: text('note') })
type Status = 'packed' | 'sent' | 'delivered' | 'lost'
const lifecycle = defineLifecycle<Status, typeof parcels>(parcels, { packed: ['sent', 'lost'], sent: ['delivered', 'lost'], delivered: [], lost: [] })

describe('the lifecycle guard (decision 0055 point 7.10)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await test.db.execute(sql`create table lifecycle_parcels (id text primary key, status text not null, note text)`)
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.execute(sql`delete from lifecycle_parcels`)
    await test.db.delete(tables.auditLog)
    await test.db.insert(parcels).values({ id: 'p1', status: 'packed' })
  })

  const ctx = (): ServiceContext => forPlugin({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  }, 'shop')
  const status = async () => (await test.db.select().from(parcels).where(eq(parcels.id, 'p1')))[0]!

  it('knows where each status may go, and refuses a jump', () => {
    expect(lifecycle.canMove('packed', 'sent')).toBe(true)
    expect(lifecycle.canMove('packed', 'delivered')).toBe(false)
    expect(lifecycle.sourcesOf('lost')).toEqual(['packed', 'sent'])
    expect(() => lifecycle.assertMove('delivered', 'sent')).toThrow(expect.objectContaining({ code: 'CONFLICT' }))
    expect(() => defineLifecycle(parcels, { packed: ['gone'] } as never)).toThrow('not one of its statuses')
  })

  it('moves only from a source status, with its other columns and its audit entry, in the transaction', async () => {
    const moved = await inTransaction(ctx(), tx => lifecycle.move(tx, eq(parcels.id, 'p1'), 'sent', {
      set: { note: 'PostNL' },
      audit: row => ({ action: 'shop.parcels.send', targetType: 'parcel', targetId: row.id, summary: `Parcel ${row.id} sent` })
    }))
    expect(moved).toEqual({ id: 'p1', status: 'sent', note: 'PostNL' })
    expect((await test.db.select().from(tables.auditLog)).map(entry => entry.summary)).toEqual(['Parcel p1 sent'])
    // Delivered from sent; never back.
    expect(await inTransaction(ctx(), tx => lifecycle.move(tx, eq(parcels.id, 'p1'), 'delivered'))).toMatchObject({ status: 'delivered' })
    expect(await inTransaction(ctx(), tx => lifecycle.move(tx, eq(parcels.id, 'p1'), 'lost', { audit: { action: 'shop.parcels.lose', targetType: 'parcel', summary: 'never' } }))).toBeNull()
    expect((await status()).status).toBe('delivered')
    expect(await test.db.select().from(tables.auditLog)).toHaveLength(1)
  })

  it('lets one of two changes at the same moment win, and tells the other', async () => {
    const [a, b] = await Promise.all([
      inTransaction(ctx(), tx => lifecycle.move(tx, eq(parcels.id, 'p1'), 'sent')),
      inTransaction(ctx(), tx => lifecycle.move(tx, eq(parcels.id, 'p1'), 'sent'))
    ])
    // Sent twice: the second finds it sent already, which is no source of sent.
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect((await status()).status).toBe('sent')
  })

  it('writes nothing when the change rolls back, and needs a transaction', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await lifecycle.move(tx, eq(parcels.id, 'p1'), 'sent', { audit: { action: 'shop.parcels.send', targetType: 'parcel', summary: 'sent' } })
      throw new Error('the label failed')
    })).rejects.toThrow('the label failed')
    expect((await status()).status).toBe('packed')
    expect(await test.db.select().from(tables.auditLog)).toEqual([])
    await expect(lifecycle.move(ctx(), eq(parcels.id, 'p1'), 'sent')).rejects.toThrow(/transaction/)
  })
})
