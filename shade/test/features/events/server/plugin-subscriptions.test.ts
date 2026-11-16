import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { asPlugin, inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { definePlugin, type ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { setUntrustedPlugins, validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, deleteEntry, publishEntry } from '../../../../features/entries/server/collections.ts'
import { PLUGIN_SUBSCRIPTION_MAX, subscribersOf } from '../../../../features/events/server/index.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { sendWebhookEvent } from '../../../../features/webhooks/server/webhooks.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Plugins' subscriptions (decision 0051 point 5): `on` hears core's and other plugins' events, and the hooks are their
 * aliases until 0.1.0. Each is durable: written with the change, run on the worker as the plugin's own actor (never the
 * rights of whoever caused it), waiting while the plugin is off.
 */

const heard: { what: string, actor: string | undefined, payload: unknown }[] = []
const shop = definePlugin({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order events',
  capabilities: { webhooks: { events: { 'order.paid': 'An order was paid' } } }
})
const ledger = definePlugin({
  name: 'ledger',
  version: '1.0.0',
  description: 'Hears pages and orders',
  capabilities: { subscribe: {} },
  on: {
    'entries.entry.published': async (ctx, event) => void heard.push({ what: 'published', actor: ctx.actor?.name, payload: event.data }),
    'shop.order.paid': async (ctx, event) => void heard.push({ what: 'paid', actor: ctx.actor?.name, payload: { source: event.source, data: event.data } }),
    // A sender that is not installed: quiet.
    'tickets.ticket.sold': async () => {}
  },
  hooks: {
    onEntrySave: async (ctx, payload) => void heard.push({ what: 'onEntrySave', actor: ctx.actor?.name, payload }),
    onEntryDelete: async (ctx, payload) => void heard.push({ what: 'onEntryDelete', actor: ctx.actor?.name, payload })
  }
})

describe.skipIf(!TEST_DATABASE_URL)('plugins\' subscriptions (decision 0051)', () => {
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
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: { run: async () => {} }
  })
  const deliver = () => runQueuedJobs(context())

  it('delivers core\'s events to `on` and to the hooks, as the plugin, after the change, with the hooks\' payloads', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(context(), PAGES, page.id, {})
    // Nothing in the request: the worker delivers.
    expect(heard).toEqual([])
    await deliver()
    expect(heard.map(entry => [entry.what, entry.actor])).toEqual([
      ['onEntrySave', 'plugin:ledger'],
      ['published', 'plugin:ledger']
    ])
    expect(heard[0]!.payload).toMatchObject({ collection: PAGES, entry: { id: page.id, data: { title: 'Over ons' } } })
    expect(heard[1]!.payload).toMatchObject({ collection: PAGES, entry: { id: page.id, meta: { status: 'published' } } })

    heard.length = 0
    await deleteEntry(context(), PAGES, page.id)
    await deliver()
    expect(heard).toEqual([{ what: 'onEntryDelete', actor: 'plugin:ledger', payload: { collection: PAGES, id: page.id } }])
  })

  it('runs as the plugin whatever the caller may do (a durable hook never acts with the caller\'s rights)', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Prijzen', slug: 'prijzen' } })
    // The caller is gone or demoted by the time the worker delivers; the plugin acts as itself.
    await deliver()
    expect(heard.map(entry => entry.actor)).toEqual(['plugin:ledger'])
    expect(heard[0]!.payload).toMatchObject({ entry: { id: page.id } })
  })

  it('delivers another plugin\'s event, sent with sendWebhookEvent, and never the sender its own', async () => {
    await inTransaction(asPlugin(context(), 'shop'), tx => sendWebhookEvent(tx, 'order.paid', { order: 'A-1' }))
    await deliver()
    expect(heard).toEqual([{ what: 'paid', actor: 'plugin:ledger', payload: { source: 'shop', data: { order: 'A-1' } } }])
    // Outside a transaction, as it always could be called: it opens its own.
    heard.length = 0
    await sendWebhookEvent(asPlugin(context(), 'shop'), 'order.paid', { order: 'B-2' })
    await deliver()
    expect(heard).toEqual([{ what: 'paid', actor: 'plugin:ledger', payload: { source: 'shop', data: { order: 'B-2' } } }])
  })

  it('lets the deliveries wait while the plugin is off, and delivers them when it is on again', async () => {
    setPluginSwitch(['entry-probe', 'shop', 'ledger'], ['entry-probe', 'shop'])
    await createEntry(context(), PAGES, { data: { title: 'Later', slug: 'later' } })
    await deliver()
    expect(heard).toEqual([])
    setPluginSwitch(['entry-probe', 'shop', 'ledger'], ['entry-probe', 'shop', 'ledger'])
    await deliver()
    expect(heard.map(entry => entry.what)).toEqual(['onEntrySave'])
    const [delivery] = await test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'plugin:ledger:on:entries.entry.saved'))
    expect(delivery).toMatchObject({ outcome: 'done', attempts: 1 })
  })

  it('subscribes untrusted plugins\' hooks, so their sandbox hears entries as before', () => {
    const sandboxed = { name: 'sandboxed', version: '1.0.0', description: 'Untrusted', sandbox: {}, hooks: { onEntryPublish: async () => {} } } as unknown as ShadePlugin
    setUntrustedPlugins([sandboxed])
    expect(subscribersOf('entries.entry.published').map(subscriber => subscriber.key)).toContain('plugin:sandboxed:on:entries.entry.published')
    setUntrustedPlugins([])
    expect(subscribersOf('entries.entry.published').map(subscriber => subscriber.key)).not.toContain('plugin:sandboxed:on:entries.entry.published')
  })

  it('refuses its own events, hearing without the capability, odd entries, an immediate one without a repair, the same event twice and too many', () => {
    const plugin = (parts: Partial<ShadePlugin>) => ({ name: 'odd', version: '1.0.0', description: 'Odd listener', capabilities: { subscribe: {} }, ...parts }) as ShadePlugin
    const fn = async () => {}
    for (const [parts, problem] of [
      [{ on: { 'odd.thing.done': fn } }, 'the plugin\'s own event'],
      [{ on: { 'shop.order.paid': fn }, capabilities: {} }, 'needs the subscribe capability'],
      [{ on: { orderPaid: fn } }, 'not an event\'s full name'],
      [{ on: { 'shop.order.paid': 'points' } }, 'must be a function'],
      [{ on: { 'shop.order.paid': { handler: fn, delivery: 'immediate' } } }, 'names its repair'],
      [{ on: { 'entries.entry.saved': fn }, hooks: { onEntrySave: fn } }, 'entries.entry.saved is heard twice'],
      [{ on: Object.fromEntries(Array.from({ length: PLUGIN_SUBSCRIPTION_MAX + 1 }, (_, index) => [`shop.order.step${index}`, fn])) }, `at most ${PLUGIN_SUBSCRIPTION_MAX} events`]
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
