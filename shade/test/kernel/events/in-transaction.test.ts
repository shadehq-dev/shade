import { count } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { inTransaction, systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { log } from '../../../kernel/log.ts'
import { defineModule, type ShadeModule } from '../../../kernel/modules/define.ts'
import { validateModule } from '../../../kernel/modules/loader.ts'
import {
  AUDIT_RECORD,
  defineEvent,
  emitEvent,
  IN_TRANSACTION_SUBSCRIBERS,
  recordAudit,
  subscribe,
  subscribeAll,
  subscribersOf,
  unsubscribe,
  type ModuleSubscription
} from '../../../kernel/events/index.ts'
// The audit module: its in-transaction subscriber writes the audit record to `audit_log`.
import { subscribeAudit } from '../../../modules/audit/audit/server/audit.ts'
import { db as auditDb } from '../../../modules/audit/audit/server/data.ts'
import { testActor, testContext } from '../../testing/context.ts'

/*
 * The third kind of delivery (decision 0019 point 9, amending decision 0014 point 4): an in-transaction subscriber runs
 * by `emitEvent` inside the caller's transaction, before it returns, in registration order, before the durable
 * deliveries are written; a failure throws and the change rolls back. Only the kernel's `IN_TRANSACTION_SUBSCRIBERS`
 * (holding `audit`) may register one. The audit record itself is such a message: not written to `events`, no durable
 * or immediate subscriber, no webhook, and refused when no subscriber is registered.
 */

defineEvent({ name: 'probe.parcel.sent', source: 'probe', description: 'A parcel was sent' })
defineEvent({ name: 'probe.parcel.wired', source: 'probe', description: 'A parcel was wired to a durable subscriber' })

describe('in-transaction delivery (decision 0019 point 9)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.queueOutbox, tables.events, tables.auditLog]) await test.owner.delete(table)
  })
  afterEach(() => {
    // A test that unsubscribed the audit module's subscriber puts it back.
    if (!subscribersOf(AUDIT_RECORD).some(subscriber => subscriber.key === 'audit')) subscribeAudit()
  })

  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli', log } as unknown as ServiceContext, 'probe')
  const by = (): Pick<ServiceContext, 'actor' | 'via'> => ({ actor: testActor('admin', 'CLI'), via: 'admin' })
  const parcel = { type: 'parcel', id: 'P-1' }
  const entry = { action: 'probe.parcel.kept', targetType: 'parcel', targetId: 'P-1', summary: 'Kept a parcel', meta: { weight: 2 } }
  const auditRows = () => test.owner.select().from(tables.auditLog)

  it('commits an audited change and its entry together; the record is not stored as an event', async () => {
    await inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.sent', parcel, { weight: 2 })
      await recordAudit(tx, by(), entry)
    })
    expect(await test.owner.select().from(tables.events)).toHaveLength(1)
    expect(await auditRows()).toEqual([expect.objectContaining({
      actorId: null, // SYSTEM_ACTOR_ID is not a real row
      actorName: 'CLI',
      actorModule: null,
      action: 'probe.parcel.kept',
      targetType: 'parcel',
      targetId: 'P-1',
      summary: 'Kept a parcel',
      meta: { weight: 2 },
      via: 'admin'
    })])
  })

  it('rolls the change back when the audit insert fails, leaving no entry and no event', async () => {
    // A member id that is in no team: the audit_log row's foreign key refuses the insert.
    const ghost = { actor: { id: '00000000-0000-4000-8000-00000000dead', role: 'admin' as const, name: 'Ghost' }, via: 'admin' as const }
    await expect(inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.sent', parcel, { weight: 2 })
      await recordAudit(tx, ghost, entry)
    })).rejects.toThrow()
    expect(await auditRows()).toEqual([])
    expect(await test.owner.select().from(tables.events)).toEqual([])
    expect(await test.owner.select().from(tables.queueOutbox)).toEqual([])
  })

  it('leaves no entry when the change rolls back after the record', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await recordAudit(tx, by(), entry)
      throw new Error('The parcel was not kept')
    })).rejects.toThrow('The parcel was not kept')
    expect(await auditRows()).toEqual([])
  })

  it('writes the entry before any durable delivery row', async () => {
    let seenAtDelivery = -1
    subscribeAll('probe.wire', declaration => declaration.name === 'probe.parcel.wired', async () => {}, {
      wants: async (db) => {
        // Asked in the emitting transaction, when the durable delivery row is written: the entry is already there.
        const [row] = await auditDb({ db }).select({ n: count() }).from(tables.auditLog)
        seenAtDelivery = Number(row?.n ?? 0)
        return true
      }
    })
    try {
      await inTransaction(ctx(), async (tx) => {
        await recordAudit(tx, by(), entry)
        await emitEvent(tx, 'probe.parcel.wired', parcel, { weight: 2 })
      })
      expect(seenAtDelivery).toBe(1)
      const deliveries = await test.owner.select().from(tables.queueOutbox)
      expect(deliveries.map(row => [row.queue, row.eventId])).toEqual([['events:probe.wire', (await test.owner.select().from(tables.events))[0]!.id]])
      expect(await auditRows()).toHaveLength(1)
    } finally {
      // `subscribeAll` registers under `*#probe.wire`.
      unsubscribe('*', 'probe.wire')
    }
  })

  it('refuses an in-transaction subscriber from anyone but the kernel\'s list, at start', () => {
    const handler = async () => {}
    expect(() => subscribe('probe.parcel.sent', 'probe.hook', handler, { delivery: 'transaction' }))
      .toThrow(`only the kernel's list IN_TRANSACTION_SUBSCRIBERS (${IN_TRANSACTION_SUBSCRIBERS.join(', ')}) may register one`)
    expect(() => subscribe(AUDIT_RECORD, 'probe.hook', handler, { delivery: 'transaction' }))
      .toThrow(`only the kernel's list IN_TRANSACTION_SUBSCRIBERS (${IN_TRANSACTION_SUBSCRIBERS.join(', ')}) may register one`)
    // A module's or module's own registration, through the manifest part `on`, is refused at start.
    expect(() => subscribe(AUDIT_RECORD, 'package:hooked:on:probe.parcel.sent', handler, {
      delivery: 'transaction',
      plugin: { name: 'hooked', from: 'catalog' }
    } as unknown as { delivery: 'transaction' })).toThrow('a module or plugin may not register one')
    const hooked = defineModule({
      name: 'hooked',
      version: '1.0.0',
      description: 'Wants to hear in the transaction',
      capabilities: { subscribe: {} },
      on: { 'probe.parcel.sent': { handler, delivery: 'transaction' } as unknown as ModuleSubscription }
    }) as ShadeModule
    expect(() => validateModule(hooked)).toThrow('no module may register')
    // Nothing was registered.
    expect(subscribersOf('probe.parcel.sent').filter(subscriber => subscriber.delivery === 'transaction')).toEqual([])
  })

  it('refuses an audit record with no subscriber, never drops it', async () => {
    unsubscribe(AUDIT_RECORD, 'audit')
    await expect(inTransaction(ctx(), tx => recordAudit(tx, by(), entry))).rejects.toThrow('no in-transaction subscriber')
    expect(await auditRows()).toEqual([])
    expect(await test.owner.select().from(tables.events)).toEqual([])
    subscribeAudit()
    await inTransaction(ctx(), tx => recordAudit(tx, by(), entry))
    expect(await auditRows()).toHaveLength(1)
  })

  it('still refuses an audit entry outside a transaction, and a malformed action', async () => {
    await expect(recordAudit(testContext(test.db), by(), entry)).rejects.toThrow('outside a transaction')
    await expect(inTransaction(ctx(), tx => recordAudit(tx, by(), { ...entry, action: 'Not An Action' }))).rejects.toThrow('Invalid audit action')
    expect(await auditRows()).toEqual([])
  })
})
