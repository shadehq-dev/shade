import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { entityActionsOf, validateEntities } from '../../../kernel/entities/index.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { forModule, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { registerActions, resetPermissions } from '../../../kernel/permissions.ts'
import { AUDIT_RECORD, eventCatalog, eventDeclaration, eventInView, subscribersOf, type ShadeEvent } from '../../../kernel/events/index.ts'
// The audit module: its in-transaction subscriber writes the event's audit line to `audit_log`.
import { subscribeAudit } from '../../../modules/audit/audit/server/audit.ts'
import { entityServiceOf, recordService, registerEntityService, unregisterEntityServices } from '../../../modules/content/entries/server/entities.ts'
import { testActor, testContext } from '../../testing/context.ts'
import { createVault } from '../../../kernel/vault.ts'
import { CREATE_GADGETS_TABLE, CREATE_WIDGETS_TABLE, gadgetsEntity, gadgetsTable, widgetsEntity, widgetsTable } from '../../testing/fixtures/entities.ts'
import type { Actor } from '../../../kernel/actor.ts'

/*
 * The events a generated record entity sends (RS5c), on the test entities (`test-entities.widgets`, which asks for no
 * external view, and `test-entities.gadgets`, which does and holds a personal field): every write of the generated
 * service emits the entity's event in the write's transaction, and the event's audit line records the write's audit
 * entry in the same transaction — no `recordAudit` call. A rolled-back write leaves neither. The external view never
 * holds a personal field, and webhooks are offered only the declared external events.
 */

// The system actor: the audit log stores no actor row for it (`teamMemberIdOf` maps it to null).
const admin = (): Actor => testActor('admin', 'Admin')

describe('the generated events of a record entity and their audit line (RS5c)', () => {
  let test: TestDatabase

  // The vault keys the personal-data index's hashes (RS5g): the writes under test run with this test secret.
  const ctx = (actor: Actor | null): ServiceContext => forModule(testContext(test.db, { actor, vault: createVault('a-test-secret-that-is-long-enough-to-use') }), 'test-entities')
  const widgets = () => entityServiceOf('test-entities', 'widgets')!
  const gadgets = () => entityServiceOf('test-entities', 'gadgets')!
  const eventRows = () => test.owner.select().from(tables.events)
  const auditRows = () => test.owner.select().from(tables.auditLog)
  const asEvent = (row: Awaited<ReturnType<typeof eventRows>>[number]): ShadeEvent => ({
    id: row.id,
    name: row.name,
    source: row.source,
    subject: { type: row.subjectType, id: row.subjectId },
    at: row.at.toISOString(),
    causedBy: row.causedBy,
    requestId: row.requestId,
    data: row.data
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`DROP TABLE IF EXISTS test_entity_widgets`)
    await test.owner.execute(sql`DROP TABLE IF EXISTS test_entity_gadgets`)
    await test.owner.execute(sql.raw(CREATE_WIDGETS_TABLE))
    await test.owner.execute(sql.raw(CREATE_GADGETS_TABLE))
    validateEntities([widgetsEntity, gadgetsEntity])
    registerActions('test-entities', entityActionsOf([widgetsEntity, gadgetsEntity]) as never, {
      editor: ['test-entities.widgets.read', 'test-entities.gadgets.read']
    } as never)
    registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))
    registerEntityService(gadgetsEntity, recordService(gadgetsEntity, { table: gadgetsTable, handle: moduleData('test-entities').db }))
    // The audit module's in-transaction subscriber, which writes the audit line's entry.
    if (!subscribersOf(AUDIT_RECORD).some(subscriber => subscriber.key === 'audit')) subscribeAudit()
  })

  afterAll(async () => {
    unregisterEntityServices()
    resetPermissions()
    await test.drop()
  })

  beforeEach(async () => {
    await test.owner.execute(sql`DELETE FROM test_entity_widgets`)
    await test.owner.execute(sql`DELETE FROM test_entity_gadgets`)
    for (const table of [tables.events, tables.auditLog, tables.queueOutbox]) await test.owner.delete(table)
  })

  it('emits one event and records one audit entry per write, in the change’s transaction: create, update, delete', async () => {
    const created = await widgets().create(ctx(admin()), { data: { title: 'Alpha', amount: 10, kind: 'a' } })
    let events = await eventRows()
    expect(events.map(row => row.name)).toEqual(['test-entities.widgets.created'])
    expect(events[0]).toMatchObject({ subjectType: 'widgets', subjectId: created.id, source: 'test-entities' })
    expect(events[0]!.data).toMatchObject({ title: 'Alpha', amount: 10, kind: 'a' })
    expect(await auditRows()).toEqual([expect.objectContaining({
      action: 'test-entities.widgets.create',
      targetType: 'widgets',
      targetId: created.id,
      summary: 'Created the widget'
    })])

    await widgets().update(ctx(admin()), created.id, { data: { title: 'Alpha two' } })
    events = await eventRows()
    expect(events.map(row => row.name)).toEqual(['test-entities.widgets.created', 'test-entities.widgets.updated'])
    expect(events[1]!.data).toMatchObject({ title: 'Alpha two', amount: 10 })
    expect((await auditRows()).map(row => row.action)).toEqual(['test-entities.widgets.create', 'test-entities.widgets.update'])
    expect((await auditRows())[1]).toMatchObject({ targetType: 'widgets', targetId: created.id, summary: 'Updated the widget' })

    // Widgets delete to the trash: the event is about the row as it was, and the audit line says so.
    await widgets().remove(ctx(admin()), created.id)
    events = await eventRows()
    expect(events.map(row => row.name)).toEqual(['test-entities.widgets.created', 'test-entities.widgets.updated', 'test-entities.widgets.deleted'])
    expect(events[2]!.data).toMatchObject({ title: 'Alpha two' })
    expect((await auditRows()).map(row => row.action)).toEqual(['test-entities.widgets.create', 'test-entities.widgets.update', 'test-entities.widgets.delete'])
    expect((await auditRows())[2]).toMatchObject({ targetType: 'widgets', targetId: created.id, summary: 'Moved the widget to the trash' })
  })

  it('leaves no event and no audit entry when the write rolls back', async () => {
    // The module's save check refuses the title "forbidden", after the row was written: the transaction rolls back.
    await expect(widgets().create(ctx(admin()), { data: { title: 'forbidden' } })).rejects.toThrow()
    expect(await eventRows()).toEqual([])
    expect(await auditRows()).toEqual([])
  })

  it('never puts a personal field in the external view, and offers webhooks only the declared external events', async () => {
    const created = await gadgets().create(ctx(admin()), { data: { title: 'G1', note: 'a private note' } })
    const [event] = await eventRows()
    expect(event!.name).toBe('test-entities.gadgets.created')

    // The full view is the data as stored, the personal field included.
    const full = await eventInView(ctx(admin()), asEvent(event!), 'full')
    expect(full!.data).toMatchObject({ title: 'G1', note: 'a private note' })

    // The external view the declaration asked for leaves the personal field out.
    const external = await eventInView(ctx(admin()), asEvent(event!), 'external')
    expect(external).not.toBeNull()
    expect(external!.data).toEqual({ title: 'G1' })

    // The catalog: only the events that declare an external view are offered to webhooks, and the personal flag
    // comes from the fields.
    const offered = eventCatalog().filter(declaration => declaration.external).map(declaration => declaration.name)
    expect(offered).toContain('test-entities.gadgets.created')
    expect(offered).toContain('test-entities.gadgets.updated')
    expect(offered).toContain('test-entities.gadgets.deleted')
    expect(offered).not.toContain('test-entities.widgets.created')
    expect(eventDeclaration('test-entities.gadgets.created')?.personal).toBe(true)
    expect(eventDeclaration('test-entities.widgets.created')?.personal).toBeUndefined()
    expect(eventDeclaration('test-entities.widgets.created')?.external).toBeUndefined()
    // The write was audited as well, with the declared permission's action.
    expect(await auditRows()).toEqual([expect.objectContaining({
      action: 'test-entities.gadgets.create',
      targetType: 'gadgets',
      targetId: created.id,
      summary: 'Created the gadget'
    })])
  })
})
