import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { inTransaction, systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { defineModule } from '../../../kernel/module.ts'
import { registerModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { log } from '../../../kernel/log.ts'
import { SYSTEM_ACTOR_ID } from '../../../modules/audit/audit/server/audit.ts'
import { defineEvent, deliveriesUnfinished, DELIVERY_RETRIES, emitEvent, subscribe, type ShadeEvent } from '../../../kernel/events/index.ts'
import { listFailedEventDeliveries, resendFailedEventDelivery } from '../../../modules/errors/errors/server/index.ts'
import { runQueuedJobs } from '../../../kernel/queue/queue.ts'
import { setLimits } from '../../../modules/operations/limits/server/index.ts'
import { purgeExpired } from '../../../features/retention/server/retention.ts'

// The parts these tests tag are the parts of switchable modules of the same name.
registerModules([defineModule({ name: 'search', parts: ['search'], always: false, switch: true })])

/*
 * Delivery (decision 0014 point 4): a durable subscriber's delivery is a job written with the event, run after the
 * commit, at least once, retried, recorded and resent; an immediate one runs right after the commit, at most once.
 */

defineEvent({ name: 'probe.parcel.sent', source: 'probe', description: 'A parcel was sent', full: async (_ctx, event) => ({ ...event.data as object, full: true }) })
defineEvent({ name: 'probe.parcel.lost', source: 'probe', description: 'A parcel was lost' })

const heard: { key: string, event: ShadeEvent, actor?: string | undefined }[] = []
let failing = 0
subscribe('probe.parcel.sent', 'probe.ledger', async (ctx, event) => {
  if (failing > 0) {
    failing--
    throw new Error('The ledger is locked')
  }
  heard.push({ key: 'probe.ledger', event, actor: ctx.actor?.name })
})
// A feature an admin may switch off: its deliveries wait.
subscribe('probe.parcel.sent', 'probe.tracking', async (_ctx, event) => void heard.push({ key: 'probe.tracking', event }), { feature: 'search' })
subscribe('probe.parcel.sent', 'probe.screen', (_ctx, event) => void heard.push({ key: 'probe.screen', event }), { delivery: 'immediate', repair: 'the screen reads it again at its next look' })
// A subscriber that emits while it handles an event: its event is the first one's child.
subscribe('probe.parcel.lost', 'probe.claims', async (ctx, event) => {
  await inTransaction(ctx, tx => emitEvent(tx, 'probe.parcel.sent', event.subject, { by: 'claims' }))
})

describe('delivering events (decision 0014)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setModuleSwitch([])
    setLimits()
    await test.drop()
  })
  beforeEach(async () => {
    heard.length = 0
    failing = 0
    setModuleSwitch([])
    for (const table of [tables.queueOutbox, tables.events, tables.auditLog]) await test.owner.delete(table)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli', log } as unknown as ServiceContext, 'probe')
  const admin = (): ServiceContext => ({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'admin', log } as unknown as ServiceContext)
  const parcel = { type: 'parcel', id: 'P-1' }
  const send = (data: object = { weight: 2 }) => inTransaction(ctx(), tx => emitEvent(tx, 'probe.parcel.sent', parcel, data))
  const deliveries = () => test.owner.select().from(tables.queueOutbox).orderBy(tables.queueOutbox.queue)

  it('writes one delivery per durable subscriber with the event, and runs the immediate one once it committed', async () => {
    const event = await send()
    expect((await deliveries()).map(row => [row.queue, row.eventId, row.finishedAt])).toEqual([
      ['events:probe.ledger', event.id, null],
      ['events:probe.tracking', event.id, null]
    ])
    // Immediate: at once, with the event as stored.
    expect(heard).toEqual([{ key: 'probe.screen', event }])
  })

  it('writes neither the deliveries nor runs the immediate subscriber when the change rolls back', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.parcel.sent', parcel, {})
      throw new Error('The parcel was not sent')
    })).rejects.toThrow('The parcel was not sent')
    expect(await deliveries()).toEqual([])
    expect(heard).toEqual([])
  })

  it('delivers after a crash between the commit and the delivery: the job waits in the outbox, and runs once', async () => {
    const event = await send()
    heard.length = 0
    // The process that committed is gone: nothing delivered the event. A worker finds its jobs.
    expect(await runQueuedJobs(ctx())).toEqual(['events:probe.ledger', 'events:probe.tracking'])
    expect(heard.map(entry => [entry.key, entry.event.data, entry.actor])).toEqual([
      ['probe.ledger', { weight: 2, full: true }, 'system: probe'],
      ['probe.tracking', { weight: 2, full: true }, undefined]
    ])
    // Given again (Redis gave a job twice): each subscriber still hears it once.
    expect(await runQueuedJobs(ctx())).toEqual([])
    expect(heard).toHaveLength(2)
    // The delivery records: done, with their tries, and the event's id kept.
    expect((await deliveries()).map(row => [row.outcome, row.attempts, row.eventId])).toEqual([['done', 1, event.id], ['done', 1, event.id]])
  })

  it('lets the deliveries of a feature an admin switched off wait, and runs them when it is on again', async () => {
    await send()
    setModuleSwitch(['search'])
    expect(await runQueuedJobs(ctx())).toEqual(['events:probe.ledger'])
    setModuleSwitch([])
    expect(await runQueuedJobs(ctx())).toEqual(['events:probe.tracking'])
  })

  it('retries a failing subscriber, records the delivery that gave up, and sends it again for an admin', async () => {
    const event = await send()
    failing = DELIVERY_RETRIES + 1
    for (let attempt = 1; attempt <= DELIVERY_RETRIES + 1; attempt++) await runQueuedJobs(ctx(), attempt)
    const page = await listFailedEventDeliveries(admin())
    expect(page).toMatchObject({ total: 1, items: [{ eventId: event.id, event: { name: 'probe.parcel.sent', subject: parcel }, subscriber: 'probe.ledger', attempts: DELIVERY_RETRIES + 1, error: 'The ledger is locked' }] })

    await resendFailedEventDelivery(admin(), page.items[0]!.id)
    await expect(resendFailedEventDelivery(admin(), page.items[0]!.id)).rejects.toMatchObject({ code: 'CONFLICT', key: 'events.errors.notFailed' })
    expect((await listFailedEventDeliveries(admin())).total).toBe(0)
    heard.length = 0
    await runQueuedJobs(ctx())
    expect(heard.map(entry => entry.key)).toEqual(['probe.ledger'])
    expect(await test.owner.select({ action: tables.auditLog.action, targetId: tables.auditLog.targetId }).from(tables.auditLog)).toEqual([{ action: 'events.resend', targetId: event.id }])
  })

  it('refuses to send again a delivery whose event was purged, and lists it without its event', async () => {
    failing = DELIVERY_RETRIES + 1
    const event = await send()
    for (let attempt = 1; attempt <= DELIVERY_RETRIES + 1; attempt++) await runQueuedJobs(ctx(), attempt)
    await test.owner.delete(tables.events).where(eq(tables.events.id, event.id))
    const [failed] = (await listFailedEventDeliveries(admin())).items
    expect(failed).toMatchObject({ event: null, subscriber: 'probe.ledger' })
    await expect(resendFailedEventDelivery(admin(), failed!.id)).rejects.toMatchObject({ code: 'CONFLICT', key: 'events.errors.eventGone' })
  })

  it('keeps the failed deliveries for those who may read the error log, and resending for those who manage it', async () => {
    const editor = (): ServiceContext => ({ ...admin(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Redacteur' } }) as ServiceContext
    await expect(listFailedEventDeliveries(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(resendFailedEventDelivery(editor(), '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('makes an event emitted by a subscriber the child of the one it handles', async () => {
    const lost = await inTransaction(ctx(), tx => emitEvent(tx, 'probe.parcel.lost', parcel, {}))
    await runQueuedJobs(ctx())
    const [child] = await test.owner.select().from(tables.events).where(eq(tables.events.name, 'probe.parcel.sent'))
    expect(child).toMatchObject({ parentId: lost.id, depth: 1, data: { by: 'claims' } })
  })

  it('keeps an event past its retention while one of its deliveries still waits', async () => {
    await send()
    setModuleSwitch(['search'])
    await runQueuedJobs(ctx())
    const later = new Date(Date.now() + 8 * 24 * 3600_000)
    expect((await purgeExpired(admin(), later)).events).toBeUndefined()
    setModuleSwitch([])
    await runQueuedJobs(ctx())
    expect((await purgeExpired(admin(), later)).events).toBe(1)
  })

  // More waiting events than one statement takes parameters (65,535): the purge and the rebuild's wait pass them as one.
  it('purges and waits with more events waiting than a statement takes parameters', async () => {
    await test.owner.execute(sql`insert into queue_outbox (queue, payload, event_id) select 'probe.backlog', '{}'::jsonb, gen_random_uuid() from generate_series(1, 70000)`)
    const at = new Date(Date.now() - 30 * 24 * 3600_000)
    const old = (subjectId: string) => ({ name: 'probe.parcel.sent', source: 'probe', subjectType: 'parcel', subjectId, data: {}, at })
    const [waiting] = await test.owner.insert(tables.events).values([old('waiting'), old('done')]).returning({ id: tables.events.id })
    await test.owner.insert(tables.queueOutbox).values({ queue: 'probe.backlog', payload: {}, eventId: waiting!.id })
    try {
      expect((await purgeExpired(admin(), new Date())).events).toBe(1)
      expect((await test.owner.select({ subjectId: tables.events.subjectId }).from(tables.events)).map(row => row.subjectId)).toEqual(['waiting'])
      expect(await deliveriesUnfinished(ctx(), ['probe.parcel.sent'])).toBe(true)
      expect(await deliveriesUnfinished(ctx(), ['probe.parcel.lost'])).toBe(false)
    } finally {
      await test.owner.delete(tables.queueOutbox)
    }
  })

  it('refuses an immediate subscription that names no repair', () => {
    expect(() => subscribe('probe.parcel.sent', 'probe.careless', () => {}, { delivery: 'immediate', repair: ' ' })).toThrow('must name its repair')
  })

  it('counts a plugin\'s deliveries toward the queued-jobs limit, never core\'s', async () => {
    setLimits({ 'queued-jobs': 0 })
    // Core's own event still goes: its deliveries are core's work.
    await send()
    expect(await deliveries()).toHaveLength(2)
    setLimits()
  })
})
