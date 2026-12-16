import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { inTransaction, systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { log } from '../../../kernel/log.ts'
import { defineEvent, emitEvent, emitEvents, recordAudit, type EventAuditLine } from '../../../kernel/events/index.ts'
import { forgetModuleEvents, registerModuleEvent } from '../../../kernel/events/catalog.ts'
// The audit module: its in-transaction subscriber writes the audit record to `audit_log`.
import { testActor, testContext } from '../../testing/context.ts'

/*
 * An event's audit line (decision 0019 point 9, RS4c): an event declared with `audit` is audited by the bus when it
 * is emitted — one entry in the change's transaction, as `recordAudit` writes it, so the emitter needs no second
 * call. Emitted in parts about one subject, it is audited once.
 */

defineEvent({
  name: 'probe.parcel.audited',
  source: 'probe',
  description: 'A parcel with an audit line',
  data: { safeParse: (value: unknown) => ({ success: true, data: value }) },
  audit: {
    action: data => `probe.parcel.${(data as { verb: string }).verb}`,
    summary: data => `Did ${(data as { verb: string }).verb} the parcel "${(data as { title: string }).title}"`
  }
})
defineEvent({ name: 'probe.parcel.plain', source: 'probe', description: 'A parcel without an audit line' })
defineEvent({ name: 'probe.parcel.off', source: 'probe', description: 'A parcel deliberately unaudited', audit: false })

describe('an event’s audit line (RS4c)', () => {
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
    forgetModuleEvents()
  })

  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: testActor('admin', 'CLI'), via: 'admin', log } as unknown as ServiceContext, 'probe')
  const parcel = { type: 'parcel', id: 'P-1' }
  const auditRows = () => test.owner.select().from(tables.auditLog)

  it('audits an emitted event in the change’s transaction: one entry, the subject as its target', async () => {
    await inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.audited', parcel, { verb: 'kept', title: 'Heavy' })
    })
    expect(await test.owner.select().from(tables.events)).toHaveLength(1)
    expect(await auditRows()).toEqual([expect.objectContaining({
      action: 'probe.parcel.kept',
      targetType: 'parcel',
      targetId: 'P-1',
      summary: 'Did kept the parcel "Heavy"',
      actorName: 'system: probe',
      via: 'cli'
    })])
  })

  it('rolls the entry back with the change, and records one entry for an event emitted in parts', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.audited', parcel, { verb: 'kept', title: 'Heavy' })
      throw new Error('The parcel was not kept')
    })).rejects.toThrow('The parcel was not kept')
    expect(await auditRows()).toEqual([])

    await inTransaction(ctx(), async (tx) => {
      await emitEvents(tx, [
        { name: 'probe.parcel.audited', subject: parcel, data: { verb: 'kept', title: 'Heavy' } },
        { name: 'probe.parcel.audited', subject: parcel, data: { verb: 'kept', title: 'Heavy' } }
      ])
    })
    expect(await test.owner.select().from(tables.events)).toHaveLength(2)
    expect(await auditRows()).toHaveLength(1)
  })

  it('records no entry for an event without a line, or with `false`', async () => {
    await inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.plain', parcel, {})
      await emitEvent(tx, 'probe.parcel.off', parcel, {})
    })
    expect(await test.owner.select().from(tables.events)).toHaveLength(2)
    expect(await auditRows()).toEqual([])
  })

  it('audits a module’s declared event the same way (the manifest part `emits`, experimental)', async () => {
    registerModuleEvent({
      name: 'shop.order.audited',
      source: 'shop',
      description: 'An order with an audit line',
      audit: { action: 'orders.place', summary: data => `Placed order ${(data as { id: string }).id}` } satisfies EventAuditLine as EventAuditLine
    })
    await inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'shop.order.audited', { type: 'order', id: 'O-1' }, { id: 'O-1' })
    })
    expect(await auditRows()).toEqual([expect.objectContaining({ action: 'orders.place', targetType: 'order', targetId: 'O-1', summary: 'Placed order O-1' })])
  })

  it('still refuses an audit entry outside a transaction, and a malformed line action', async () => {
    await expect(recordAudit(testContext(test.db), { actor: null, via: 'admin' }, { action: 'probe.parcel.kept', targetType: 'parcel', summary: 'Kept' })).rejects.toThrow('outside a transaction')
    defineEvent({
      name: 'probe.parcel.bad',
      source: 'probe',
      description: 'An audit line that makes a malformed action',
      audit: { action: () => 'Not An Action', summary: () => 'Bad' }
    })
    await expect(inTransaction(ctx(), tx => emitEvent(tx, 'probe.parcel.bad', parcel, {}))).rejects.toThrow('Invalid audit action')
    expect(await auditRows()).toEqual([])
    expect(await test.owner.select().from(tables.events).where(eq(tables.events.name, 'probe.parcel.bad'))).toEqual([])
  })
})
