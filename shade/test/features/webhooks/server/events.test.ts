// The capability check the API runs, as the plugin manager registers it.
import '../../../../features/plugin-manager/server/capabilities.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadPlugins } from '../../../../exports/plugins.ts'
import * as tables from '../../../../exports/tables.ts'
import { asPlugin, inTransaction, systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { EVENT_RETRIES, type PluginEvent } from '../../../../features/webhooks/server/events.ts'
import { sendWebhookEvent } from '../../../../features/webhooks/server/webhooks.ts'

/*
 * Events between plugins (decision 0010 point 27): a plugin's declared webhook events reach the plugins that listen (`on`, the
 * `events` capability) through the queue, after the sender's change commits, as each listener's own actor.
 */

const heard: { actor: string | undefined, event: PluginEvent }[] = []
let failing = false
const shop = definePlugin({
  name: 'shop',
  version: '1.0.0',
  description: 'Sends order events',
  capabilities: { webhooks: { events: { 'order.paid': 'An order was paid', 'order.refunded': 'An order was refunded' } } }
})
const points = definePlugin({
  name: 'points',
  version: '1.0.0',
  description: 'Gives points for paid orders',
  capabilities: { subscribe: {} },
  on: {
    'shop.order.paid': async (ctx, event) => {
      if (failing) throw new Error('The points table is locked')
      heard.push({ actor: ctx.actor?.name, event })
    },
    // A sender that is not installed: quiet.
    'tickets.sold': async () => {}
  }
})

describe.skipIf(!TEST_DATABASE_URL)('events between plugins (decision 0010 point 27)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([shop, points], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    heard.length = 0
    failing = false
    setPluginSwitch(['shop', 'points'], ['shop', 'points'])
    for (const table of [tables.queueOutbox, tables.errorLog]) await test.db.delete(table)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'cli', hooks: noopHooks } as unknown as ServiceContext, 'queue')
  const pay = (order: string) => inTransaction(asPlugin(ctx(), 'shop'), tx => sendWebhookEvent(tx, 'order.paid', { order }))

  it('reaches a listener after the sender\'s change commits, as the listener, with the sender\'s data only', async () => {
    await pay('A-1')
    // Not an event it listens to.
    await inTransaction(asPlugin(ctx(), 'shop'), tx => sendWebhookEvent(tx, 'order.refunded', { order: 'A-1' }))
    await expect(inTransaction(asPlugin(ctx(), 'shop'), async (tx) => {
      await sendWebhookEvent(tx, 'order.paid', { order: 'B-2' })
      throw new Error('The order did not go through')
    })).rejects.toThrow('The order did not go through')
    expect(heard).toEqual([])
    expect(await runQueuedJobs(ctx())).toEqual(['events.deliver'])
    expect(heard).toEqual([{ actor: 'plugin:points', event: { name: 'shop.order.paid', plugin: 'shop', data: { order: 'A-1' }, at: expect.any(String) } }])
  })

  it('is quiet while the listener is off, and in the error log as the listener\'s after its last try', async () => {
    setPluginSwitch(['shop', 'points'], ['shop'])
    await pay('C-3')
    await runQueuedJobs(ctx())
    expect(heard).toEqual([])

    setPluginSwitch(['shop', 'points'], ['shop', 'points'])
    failing = true
    await pay('D-4')
    for (let attempt = 1; attempt <= EVENT_RETRIES + 1; attempt++) await runQueuedJobs(ctx(), attempt)
    expect(heard).toEqual([])
    expect(await test.db.select({ source: tables.errorLog.source, scope: tables.errorLog.scope }).from(tables.errorLog)).toEqual([{ source: 'plugin:points', scope: 'events' }])
  })

  it('refuses a listener of its own events, one without the capability, and odd listeners', async () => {
    const plugin = (on: unknown, capabilities: object | undefined = { subscribe: {} }) => ({ name: 'odd', version: '1.0.0', description: 'Odd listener', capabilities, on }) as never
    for (const [on, capabilities, problem] of [
      [{ 'odd.thing': async () => {} }, undefined, 'the plugin\'s own event'],
      [{ 'shop.order.paid': async () => {} }, {}, 'needs the subscribe capability'],
      [{ orderPaid: async () => {} }, undefined, 'not an event\'s full name'],
      [{ 'shop.order.paid': 'points' }, undefined, 'must be a function']
    ] as const) {
      await expect(loadPlugins([shop, plugin(on, capabilities)], { db: test.db, migrate: false, pluginsDir: '.' })).rejects.toThrow(problem)
    }
    await loadPlugins([shop, points], { db: test.db, migrate: false, pluginsDir: '.' })
  })
})
