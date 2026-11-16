import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { loadPlugins } from '../../../../exports/plugins.ts'
import * as tables from '../../../../exports/tables.ts'
import { systemActor, pluginActor } from '../../../../kernel/actor.ts'
import { asPlugin, inTransaction, systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { defineEvent, emit, emitEvent, EVENT_CHAIN_MAX, eventDeclaration, eventInView, principalOf, runInEvent, subscribe, unsubscribe, type ShadeEvent } from '../../../../features/events/server/index.ts'
import { setLimits } from '../../../../features/limits/server/index.ts'

/*
 * One event bus (decision 0051 points 1–3 and 8): an event is written in the transaction of its change, declared once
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
defineEvent({ name: 'probe.thing.kept', source: 'probe', description: 'A thing was kept' })

const shop = definePlugin({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order events',
  emits: { 'order.paid': { description: 'An order was paid', data: z.object({ order: z.string() }), external: z.object({ order: z.string() }), personal: true } },
  capabilities: { webhooks: { events: { 'order.refunded': 'An order was refunded' } } }
})

describe.skipIf(!TEST_DATABASE_URL)('emitting an event (decision 0051)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([shop], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.events)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli', hooks: noopHooks } as unknown as ServiceContext, 'probe')
  const thing = { type: 'thing', id: 't-1' }
  const stored = () => test.db.select().from(tables.events)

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
      const [row] = await tx.db.select({ depth: tables.events.depth, parentId: tables.events.parentId }).from(tables.events).where(eq(tables.events.id, event.id))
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

  it('names who caused it as 0050\'s principals', () => {
    expect(principalOf(null)).toBeNull()
    expect(principalOf(systemActor('retention'))).toEqual({ kind: 'system', id: 'system: retention' })
    expect(principalOf(pluginActor('shop'))).toEqual({ kind: 'plugin', id: 'shop' })
    const member = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Voorbeeld' } as const
    expect(principalOf(member)).toEqual({ kind: 'member', id: member.id })
    expect(principalOf({ ...member, readOnly: true })).toEqual({ kind: 'token', id: member.id })
    expect(principalOf({ ...member, automation: ['collections.posts.read'] })).toEqual({ kind: 'token', id: member.id })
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

  describe('a plugin\'s events (the manifest part emits)', () => {
    it('counts its deliveries toward the instance\'s queued-jobs limit (decision 0051 point 8)', async () => {
      subscribe('shop.order.paid', 'probe.bookkeeping', async () => {})
      try {
        // One job waits already, and one is the most.
        await test.db.insert(tables.queueOutbox).values({ queue: 'probe.waiting', payload: {} })
        setLimits({ 'queued-jobs': 1 })
        await expect(inTransaction(asPlugin(ctx(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1' }))).rejects.toMatchObject({ code: 'CONFLICT', key: 'limits.errors.queued-jobs' })
        expect(await stored()).toEqual([])
        // An event with no durable subscriber queues nothing, and goes.
        await inTransaction(asPlugin(ctx(), 'shop'), tx => emit(tx, 'order.refunded', { type: 'order', id: 'A-1' }, {}))
      } finally {
        setLimits()
        unsubscribe('shop.order.paid', 'probe.bookkeeping')
        await test.db.delete(tables.queueOutbox)
      }
    })

    it('emits its own declared events under its name, and the webhooks capability\'s events as an alias', async () => {
      const paid = await inTransaction(asPlugin(ctx(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1' }))
      expect(paid).toMatchObject({ name: 'shop.order.paid', source: 'shop', causedBy: { kind: 'plugin', id: 'shop' } })
      expect((await eventInView(ctx(), paid, 'external'))!.data).toEqual({ order: 'A-1' })
      expect(eventDeclaration('shop.order.paid')).toMatchObject({ personal: true })
      const refunded = await inTransaction(asPlugin(ctx(), 'shop'), tx => emit(tx, 'order.refunded', { type: 'order', id: 'A-1' }, { order: 'A-1', email: 'klant@example.org' }))
      expect(eventDeclaration('shop.order.refunded')).toMatchObject({ source: 'shop', description: 'An order was refunded' })
      expect((await eventInView(ctx(), refunded, 'external'))!.data).toEqual({ order: 'A-1', email: 'klant@example.org' })
    })

    it('is FORBIDDEN outside a plugin\'s context, and refused for an event it doesn\'t declare or another\'s', async () => {
      await expect(inTransaction(ctx(), tx => emit(tx, 'order.paid', thing, { order: 'A-1' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(inTransaction(asPlugin(ctx(), 'shop'), tx => emit(tx, 'order.lost', thing, {}))).rejects.toThrow('does not declare the event order.lost')
      await expect(inTransaction(asPlugin(ctx(), 'stock'), tx => emit(tx, 'order.paid', thing, {}))).rejects.toThrow('does not declare')
    })

    it('refuses odd declarations, and one declared in emits and the webhooks capability both', () => {
      const plugin = (emits: unknown, capabilities: object = {}) => ({ name: 'odd', version: '1.0.0', description: 'Odd sender', capabilities, emits }) as never
      for (const [emits, capabilities, problem] of [
        [{ paid: { description: 'Paid' } }, {}, 'is not an event\'s name'],
        [{ 'order.paid': 'Paid' }, {}, 'must be { description'],
        [{ 'order.paid': {} }, {}, 'needs a description'],
        [{ 'order.paid': { description: 'Paid', data: { order: 'string' } } }, {}, 'data must be a zod schema'],
        [{ 'order.paid': { description: 'Paid', external: 'all' } }, {}, 'external must be a zod schema or true'],
        [{ 'order.paid': { description: 'Paid', views: ['full'] } }, {}, 'keys SHADE does not know: views'],
        [{ 'order.paid': { description: 'Paid' } }, { webhooks: { events: { 'order.paid': 'Paid' } } }, 'declared in capabilities.webhooks.events too']
      ] as const) {
        expect(() => validatePlugin(plugin(emits, capabilities)), problem).toThrow(problem)
      }
    })

    it('is refused for an untrusted plugin', () => {
      expect(() => validatePlugin({ name: 'odd', version: '1.0.0', description: 'Odd sender', emits: { 'order.paid': { description: 'Paid' } } } as never, 'untrusted')).toThrow('may not have emits')
    })
  })
})
