import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { loadModules } from '../../../../exports/installed-all.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { systemActor, moduleActor } from '../../../../kernel/actor.ts'
import { asModule, inTransaction, systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { MAIN_TENANT, scopedDb } from '../../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { defineModule } from '../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../kernel/modules/loader.ts'
import { defineEvent, emit, emitEvent, emitEvents, EVENT_CHAIN_MAX, eventDeclaration, eventInView, principalOf, runInEvent, subscribe, unsubscribe, type ShadeEvent } from '../../../../features/events/server/index.ts'
import { setLimits } from '../../../../features/limits/server/index.ts'
// The queued-jobs count: the queue part registers it about the kernel's outbox, as core's entry loads it.
import '../../../../features/queue/server/limit-counts.ts'

/*
 * One event bus (decision 0014 points 1–3 and 8): an event is written in the transaction of its change, declared once
 * in the catalog with its views, and refused outside a transaction, undeclared, over 64 KB or past a chain of 8.
 */

defineEvent({
  name: 'probe.thing.happened',
  source: 'probe',
  description: 'Something happened to a thing',
  data: z.strictObject({ size: z.number(), owner: z.string() }),
  full: async (_ctx, event) => ({ ...event.data as object, read: true }),
  external: z.object({ size: z.number() })
})
defineEvent({ name: 'probe.thing.trimmed', source: 'probe', description: 'A thing with a schema that strips unknown keys', data: z.object({ size: z.number() }) })
defineEvent({ name: 'probe.thing.kept', source: 'probe', description: 'A thing was kept' })

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order events',
  emits: {
    'order.paid': { description: 'An order was paid', data: z.object({ order: z.string() }), external: z.object({ order: z.string() }), personal: true },
    'order.refunded': { description: 'An order was refunded', external: true }
  },
  capabilities: { webhooks: {} }
})

describe('emitting an event (decision 0014)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([shop], { db: test.db, migrate: false, modulesDir: '.' })
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.events)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli' } as unknown as ServiceContext, 'probe')
  const thing = { type: 'thing', id: 't-1' }
  const stored = () => test.owner.select().from(tables.events)

  it('writes the event in the change\'s transaction, with who caused it and its request', async () => {
    const event = await inTransaction(Object.create(ctx(), { requestId: { value: 'req-1' } }) as ServiceContext, tx => emitEvent(tx, 'probe.thing.happened', thing, { size: 3, owner: 'Voorbeeld' }))
    expect(event).toEqual({
      id: expect.any(String),
      name: 'probe.thing.happened',
      source: 'probe',
      subject: thing,
      at: expect.any(String),
      causedBy: { kind: 'system', id: 'system: probe' },
      requestId: 'req-1',
      data: { size: 3, owner: 'Voorbeeld' }
    })
    expect(await stored()).toEqual([expect.objectContaining({ id: event.id, name: 'probe.thing.happened', subjectType: 'thing', subjectId: 't-1', parentId: null, depth: 0, data: { size: 3, owner: 'Voorbeeld' } })])
  })

  it('leaves no event when the change rolls back', async () => {
    await expect(inTransaction(ctx(), async (tx) => {
      await emitEvent(tx, 'probe.thing.kept', thing, {})
      throw new Error('The thing could not be kept')
    })).rejects.toThrow('The thing could not be kept')
    expect(await stored()).toEqual([])
  })

  it('stores and sends the data as its schema parsed it: keys the schema strips never reach a subscriber', async () => {
    const event = await inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.trimmed', thing, { size: 1, secret: 'token' }))
    expect(event.data).toEqual({ size: 1 })
    expect((await stored())[0]).toMatchObject({ data: { size: 1 } })
  })

  it('is refused outside a transaction, undeclared, with data that doesn\'t fit, and over 64 KB', async () => {
    await expect(emitEvent(ctx(), 'probe.thing.kept', thing, {})).rejects.toThrow('outside a transaction')
    await expect(inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.lost', thing, {}))).rejects.toThrow('is not declared')
    await expect(inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.happened', thing, { size: 'big' }))).rejects.toThrow('does not fit its declaration')
    await expect(inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.kept', thing, { text: 'x'.repeat(64 * 1024) }))).rejects.toThrow('over 64 KB')
    // Just under the limit is fine.
    await inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.kept', thing, { text: 'x'.repeat(64 * 1024 - 20) }))
    expect(await stored()).toHaveLength(1)
  })

  it('refuses the ninth event of a chain, each emitted while handling the one before (a loop)', async () => {
    let parent = { id: '', depth: -1 }
    const emitted: number[] = []
    const next = (): Promise<void> => inTransaction(ctx(), async (tx) => {
      const event = await emitEvent(tx, 'probe.thing.kept', thing, {})
      const [row] = await scopedDb(tx.db, { owner: 'events', tenant: MAIN_TENANT }).select({ depth: tables.events.depth, parentId: tables.events.parentId }).from(tables.events).where(eq(tables.events.id, event.id))
      expect(row!.parentId).toBe(parent.id || null)
      emitted.push(row!.depth)
      parent = { id: event.id, depth: row!.depth }
    })
    const chain = async (): Promise<void> => {
      await (parent.depth < 0 ? next() : runInEvent(parent, next))
      await chain()
    }
    await expect(chain()).rejects.toThrow(`more than ${EVENT_CHAIN_MAX}`)
    expect(emitted).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('names who caused it as 0010\'s principals', () => {
    expect(principalOf(null)).toBeNull()
    expect(principalOf(systemActor('retention'))).toEqual({ kind: 'system', id: 'system: retention' })
    expect(principalOf(moduleActor('shop'))).toEqual({ kind: 'package', id: 'shop' })
    const member = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Voorbeeld' } as const
    expect(principalOf(member)).toEqual({ kind: 'member', id: member.id })
    expect(principalOf({ ...member, token: { kind: 'read', actions: [] } })).toEqual({ kind: 'token', id: member.id })
    expect(principalOf({ ...member, token: { kind: 'automation', actions: ['collections.posts.read'] } })).toEqual({ kind: 'token', id: member.id })
    expect(principalOf({ id: member.id, role: 'program', name: 'program:crm', program: 'crm' })).toEqual({ kind: 'program', id: 'crm' })
  })

  it('offers each audience its view: full as declared, ids without data, external in its public shape', async () => {
    const event = await inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.happened', thing, { size: 3, owner: 'Voorbeeld' }))
    expect((await eventInView(ctx(), event, 'full'))!.data).toEqual({ size: 3, owner: 'Voorbeeld', read: true })
    expect(await eventInView(ctx(), event, 'ids')).toEqual({ ...event, data: null })
    expect((await eventInView(ctx(), event, 'external'))!.data).toEqual({ size: 3 })
    const kept: ShadeEvent = await inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.kept', thing, { note: 'x' }))
    expect(await eventInView(ctx(), kept, 'full')).toEqual(kept)
    expect(await eventInView(ctx(), kept, 'external')).toBeNull()
  })

  // Read and publish speed RP4: an operation that emits many events (the paths follow, 53 of them) writes them together.
  describe('several at once (emitEvents)', () => {
    const things = (count: number) => Array.from({ length: count }, (_, size) => ({ name: 'probe.thing.happened', subject: { type: 'thing', id: `t-${size}` }, data: { size, owner: 'Voorbeeld' } }))
    /** The statements on events and the outbox while `work` runs. */
    async function statements(work: () => Promise<unknown>): Promise<string[]> {
      const seen: string[] = []
      const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
      client.options.debug = (_connection, query) => {
        if (/"(events|queue_outbox)"/.test(query)) seen.push(query.trim().split(' ').slice(0, 3).join(' '))
      }
      try {
        await work()
      } finally {
        client.options.debug = undefined
      }
      return seen
    }

    it('writes every event and one delivery per durable subscriber and event, in a few statements however many', async () => {
      subscribe('probe.thing.happened', 'probe-batch-a', async () => {})
      subscribe('probe.thing.happened', 'probe-batch-b', async () => {})
      try {
        let emitted: ShadeEvent[] = []
        const seen = await statements(() => inTransaction(ctx(), async (tx) => {
          emitted = await emitEvents(tx, things(53))
        }))
        // One insert of the events, and per subscriber one update and one insert of the deliveries.
        expect(seen).toHaveLength(5)
        expect(emitted.map(event => (event.data as { size: number }).size)).toEqual([...Array(53).keys()])
        expect(emitted.map(event => event.subject.id)).toEqual(things(53).map(item => item.subject.id))
        const rows = await stored()
        expect(new Set(rows.map(row => row.id))).toEqual(new Set(emitted.map(event => event.id)))
        for (const key of ['probe-batch-a', 'probe-batch-b']) {
          const deliveries = await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, `events:${key}`))
          expect(deliveries.map(row => row.eventId).sort()).toEqual(emitted.map(event => event.id).sort())
          expect(deliveries.every(row => row.key === row.eventId)).toBe(true)
        }
      } finally {
        unsubscribe('probe.thing.happened', 'probe-batch-a')
        unsubscribe('probe.thing.happened', 'probe-batch-b')
      }
    })

    it('runs each immediate subscriber once per event, in order, after the commit', async () => {
      const heard: number[] = []
      let committed = false
      subscribe('probe.thing.happened', 'probe-batch-now', async (_ctx, event) => void heard.push(committed ? (event.data as { size: number }).size : -1), { delivery: 'immediate', repair: 'nothing: a test' })
      try {
        await inTransaction(ctx(), async (tx) => {
          await emitEvents(tx, things(3))
          expect(heard).toEqual([])
          committed = true
        })
        expect(heard).toEqual([0, 1, 2])
      } finally {
        unsubscribe('probe.thing.happened', 'probe-batch-now')
      }
    })

    it('puts what an immediate subscriber emits in the chain of the event it heard', async () => {
      subscribe('probe.thing.happened', 'probe-chain-now', async () => {
        await inTransaction(ctx(), tx => emitEvent(tx, 'probe.thing.kept', thing, {}))
      }, { delivery: 'immediate', repair: 'nothing: a test' })
      try {
        const [first] = await inTransaction(ctx(), tx => emitEvents(tx, things(1)))
        const kept = (await stored()).find(row => row.name === 'probe.thing.kept')
        expect(kept).toMatchObject({ parentId: first!.id, depth: 1 })
      } finally {
        unsubscribe('probe.thing.happened', 'probe-chain-now')
      }
    })

    it('refuses the whole list when one does not fit, writing none of them', async () => {
      await expect(inTransaction(ctx(), tx => emitEvents(tx, [...things(2), { name: 'probe.thing.happened', subject: thing, data: { size: 'big' } }])))
        .rejects.toThrow(/does not fit its declaration/)
      expect(await stored()).toEqual([])
      expect(await inTransaction(ctx(), tx => emitEvents(tx, []))).toEqual([])
    })
  })

  describe('a plugin\'s events (the manifest part emits)', () => {
    it('counts its deliveries toward the instance\'s queued-jobs limit (decision 0014 point 8)', async () => {
      subscribe('shop.order.paid', 'probe.bookkeeping', async () => {})
      try {
        // One job waits already, and one is the most.
        await test.owner.insert(tables.queueOutbox).values({ queue: 'probe.waiting', payload: {} })
        setLimits({ 'queued-jobs': 1 })
        await expect(inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1' }))).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.queued-jobs' })
        expect(await stored()).toEqual([])
        // An event with no durable subscriber queues nothing, and goes.
        await inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.refunded', { type: 'order', id: 'A-1' }, {}))
      } finally {
        setLimits()
        unsubscribe('shop.order.paid', 'probe.bookkeeping')
        await test.owner.delete(tables.queueOutbox)
      }
    })

    it('emits its own declared events under its name', async () => {
      const paid = await inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1' }))
      expect(paid).toMatchObject({ name: 'shop.order.paid', source: 'shop', causedBy: { kind: 'package', id: 'shop' } })
      expect((await eventInView(ctx(), paid, 'external'))!.data).toEqual({ order: 'A-1' })
      expect(eventDeclaration('shop.order.paid')).toMatchObject({ personal: true })
      const refunded = await inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.refunded', { type: 'order', id: 'A-1' }, { order: 'A-1', email: 'klant@example.org' }))
      expect(eventDeclaration('shop.order.refunded')).toMatchObject({ source: 'shop', description: 'An order was refunded' })
      expect((await eventInView(ctx(), refunded, 'external'))!.data).toEqual({ order: 'A-1', email: 'klant@example.org' })
    })

    it('is FORBIDDEN outside a plugin\'s context, and refused for an event it doesn\'t declare or another\'s', async () => {
      await expect(inTransaction(ctx(), tx => emit(tx, 'order.paid', thing, { order: 'A-1' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.lost', thing, {}))).rejects.toThrow('does not declare the event order.lost')
      await expect(inTransaction(asModule(ctx(), 'stock'), tx => emit(tx, 'order.paid', thing, {}))).rejects.toThrow('does not declare')
    })

    it('refuses odd declarations, and events listed in the webhooks capability', () => {
      const plugin = (emits: unknown, capabilities: object = {}) => ({ name: 'odd', version: '1.0.0', description: 'Odd sender', capabilities, emits }) as never
      for (const [emits, capabilities, problem] of [
        [{ paid: { description: 'Paid' } }, {}, 'is not an event\'s name'],
        [{ 'order.paid': 'Paid' }, {}, 'must be { description'],
        [{ 'order.paid': {} }, {}, 'needs a description'],
        [{ 'order.paid': { description: 'Paid', data: { order: 'string' } } }, {}, 'data must be a zod schema'],
        [{ 'order.paid': { description: 'Paid', external: 'all' } }, {}, 'external must be a zod schema or true'],
        [{ 'order.paid': { description: 'Paid', views: ['full'] } }, {}, 'keys SHADE does not know: views'],
        [{ 'order.paid': { description: 'Paid' } }, { webhooks: { events: { 'order.paid': 'Paid' } } }, 'Unrecognized key']
      ] as const) {
        expect(() => validateModule(plugin(emits, capabilities)), problem).toThrow(problem)
      }
    })

    it('is refused for an untrusted plugin', () => {
      expect(() => validateModule({ name: 'odd', version: '1.0.0', description: 'Odd sender', emits: { 'order.paid': { description: 'Paid' } } } as never, 'untrusted')).toThrow('may not have emits')
    })
  })
})
