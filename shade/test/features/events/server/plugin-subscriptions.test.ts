import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { asPlugin, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { permissionRefused } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import { setCapabilityCheck } from '../../../../kernel/plugins/capabilities/index.ts'
import { definePlugin, type ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { setUntrustedPlugins, validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, deleteEntry, publishEntry } from '../../../../features/entries/server/collections.ts'
import { emit, PLUGIN_SUBSCRIPTION_MAX, subscribersOf } from '../../../../features/events/server/index.ts'
import { activeCapabilityParams } from '../../../../features/plugin-manager/server/capabilities.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Plugins' subscriptions (decision 0051 point 5): `on` hears core's and other plugins' events. Each is durable: written with the change, run on the worker as the plugin's own actor (never the
 * rights of whoever caused it), waiting while the plugin is off.
 */

const heard: { what: string, actor: string | undefined, payload: unknown }[] = []
const shop = definePlugin({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order events',
  emits: { 'order.paid': { description: 'An order was paid' } }
})
const ledger = definePlugin({
  name: 'ledger',
  version: '1.0.0',
  description: 'Hears pages and orders',
  capabilities: { subscribe: {} },
  on: {
    'entries.entry.saved': async (ctx, event) => void heard.push({ what: 'saved', actor: ctx.actor?.name, payload: event.data }),
    'entries.entry.published': async (ctx, event) => void heard.push({ what: 'published', actor: ctx.actor?.name, payload: event.data }),
    'entries.entry.deleted': async (ctx, event) => void heard.push({ what: 'deleted', actor: ctx.actor?.name, payload: { collection: (event.data as { collection: string }).collection, id: event.subject.id } }),
    'shop.order.paid': async (ctx, event) => void heard.push({ what: 'paid', actor: ctx.actor?.name, payload: { source: event.source, data: event.data } }),
    // A sender that is not installed: quiet.
    'tickets.ticket.sold': async () => {}
  }
})

describe('plugins\' subscriptions (decision 0051)', () => {
  let test: TestDatabase
  afterAll(() => {
    setUntrustedPlugins([])
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    heard.length = 0
    await loadEntryProbe(test.db, { plugins: [shop, ledger] })
  })
  afterEach(async () => {
    await test.drop()
  })
  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role === 'admin' ? 'CLI' : 'Redacteur' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const deliver = () => runQueuedJobs(context())

  it('delivers core\'s events to `on`, as the plugin, after the change, in their full view', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(context(), PAGES, page.id, {})
    // Nothing in the request: the worker delivers.
    expect(heard).toEqual([])
    await deliver()
    expect(heard.map(entry => [entry.what, entry.actor])).toEqual([
      ['saved', 'plugin:ledger'],
      ['published', 'plugin:ledger']
    ])
    expect(heard[0]!.payload).toMatchObject({ collection: PAGES, entry: { id: page.id, data: { title: 'Over ons' } } })
    expect(heard[1]!.payload).toMatchObject({ collection: PAGES, entry: { id: page.id, meta: { status: 'published' } } })

    heard.length = 0
    await deleteEntry(context(), PAGES, page.id)
    await deliver()
    expect(heard).toEqual([{ what: 'deleted', actor: 'plugin:ledger', payload: { collection: PAGES, id: page.id } }])
  })

  it('runs as the plugin whatever the caller may do (a durable subscription never acts with the caller\'s rights)', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Prijzen', slug: 'prijzen' } })
    // The caller is gone or demoted by the time the worker delivers; the plugin acts as itself.
    await deliver()
    expect(heard.map(entry => entry.actor)).toEqual(['plugin:ledger'])
    expect(heard[0]!.payload).toMatchObject({ entry: { id: page.id } })
  })

  it('delivers another plugin\'s event, and never the sender its own', async () => {
    await inTransaction(asPlugin(context(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1' }))
    await deliver()
    expect(heard).toEqual([{ what: 'paid', actor: 'plugin:ledger', payload: { source: 'shop', data: { order: 'A-1' } } }])
  })

  it('lets the deliveries wait while the plugin is off, and delivers them when it is on again', async () => {
    setPluginSwitch(['entry-probe', 'shop', 'ledger'], ['entry-probe', 'shop'])
    await createEntry(context(), PAGES, { data: { title: 'Later', slug: 'later' } })
    await deliver()
    expect(heard).toEqual([])
    setPluginSwitch(['entry-probe', 'shop', 'ledger'], ['entry-probe', 'shop', 'ledger'])
    await deliver()
    expect(heard.map(entry => entry.what)).toEqual(['saved'])
    const [delivery] = await test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'plugin:ledger:on:entries.entry.saved'))
    expect(delivery).toMatchObject({ outcome: 'done', attempts: 1 })
  })

  it('hears nothing while subscribe is refused, and tries again when the check itself fails', async () => {
    const savedOn = () => test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'plugin:ledger:on:entries.entry.saved'))
    try {
      // An optional subscribe an admin left off: the capability's own refusal, so the delivery is done unheard.
      setCapabilityCheck(async (ctx, capability) => {
        if (capability === 'subscribe') throw permissionRefused('capability.subscribe', 'The ledger plugin does not have the subscribe capability (left off)', { plugin: 'ledger' })
        return activeCapabilityParams(ctx, capability)
      })
      await createEntry(context(), PAGES, { data: { title: 'Uit', slug: 'uit' } })
      await deliver()
      expect(heard).toEqual([])
      expect(await savedOn()).toMatchObject([{ outcome: 'done' }])

      // The check fails for another reason (its database): never taken for "hears nothing", the delivery stays to be
      // tried again.
      setCapabilityCheck(async () => {
        throw new Error('the database went away')
      })
      await createEntry(context(), PAGES, { data: { title: 'Storing', slug: 'storing' } })
      await deliver()
      expect(heard).toEqual([])
      expect((await savedOn()).filter(row => row.finishedAt === null)).toHaveLength(1)

      setCapabilityCheck(activeCapabilityParams)
      await deliver()
      expect(heard.map(entry => (entry.payload as { entry: { data: { title: string } } }).entry.data.title)).toEqual(['Storing'])
    } finally {
      setCapabilityCheck(activeCapabilityParams)
    }
  })

  it('subscribes untrusted plugins\' on, so their sandbox hears the events it lists', () => {
    const sandboxed = { name: 'sandboxed', version: '1.0.0', description: 'Untrusted', sandbox: {}, capabilities: { subscribe: {} }, on: { 'entries.entry.published': async () => {} } } as unknown as ShadePlugin
    setUntrustedPlugins([sandboxed])
    expect(subscribersOf('entries.entry.published').map(subscriber => subscriber.key)).toContain('plugin:sandboxed:on:entries.entry.published')
    setUntrustedPlugins([])
    expect(subscribersOf('entries.entry.published').map(subscriber => subscriber.key)).not.toContain('plugin:sandboxed:on:entries.entry.published')
  })

  it('refuses its own events, hearing without the capability, odd entries, an immediate one without a repair, too many, and hooks', () => {
    const plugin = (parts: Partial<ShadePlugin>) => ({ name: 'odd', version: '1.0.0', description: 'Odd listener', capabilities: { subscribe: {} }, ...parts }) as ShadePlugin
    const fn = async () => {}
    for (const [parts, problem] of [
      [{ on: { 'odd.thing.done': fn } }, 'the plugin\'s own event'],
      [{ on: { 'shop.order.paid': fn }, capabilities: {} }, 'needs the subscribe capability'],
      [{ on: { orderPaid: fn } }, 'not an event\'s full name'],
      [{ on: { 'shop.order.paid': 'points' } }, 'must be a function'],
      [{ on: { 'shop.order.paid': { handler: fn, delivery: 'immediate' } } }, 'names its repair'],
      [{ on: Object.fromEntries(Array.from({ length: PLUGIN_SUBSCRIPTION_MAX + 1 }, (_, index) => [`shop.order.step${index}`, fn])) }, `at most ${PLUGIN_SUBSCRIPTION_MAX} events`],
      // The hooks were aliases of these events until batch K2 (decision 0051): a plugin hears them in on.
      [{ hooks: { onEntrySave: fn } } as Partial<ShadePlugin>, '"hooks" is not a part SHADE knows']
    ] as [Partial<ShadePlugin>, string][]) {
      expect(() => validatePlugin(plugin(parts)), problem).toThrow(problem)
    }
    expect(() => validatePlugin(plugin({ on: { 'shop.order.paid': { handler: fn, delivery: 'immediate', repair: 'reads the order again' } } }))).not.toThrow()
  })

  it('gives each subscriber the event once, however often its job is given', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Eens', slug: 'eens' } })
    await deliver()
    await deliver()
    expect(heard.filter(entry => (entry.payload as { entry?: { id: string } }).entry?.id === page.id)).toHaveLength(1)
  })
})
