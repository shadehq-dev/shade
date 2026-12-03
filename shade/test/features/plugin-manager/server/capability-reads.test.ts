// Every feature's manifest part, and with them the capabilities' definitions (decision 0011).
import '../../../../exports/manifest-parts.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { asPlugin, bindPrincipal, closeStep, inTransaction, openStep, type ServiceContext } from '../../../../kernel/context.ts'
import { capabilityDefinition, capabilityNames } from '../../../../kernel/plugins/capabilities/registry.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { definePlugin, loadPlugins } from '../../../../kernel/plugins/index.ts'
import { useOutboundCounters } from '../../../../kernel/outbound-limit.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { activeCapabilityParams, hasCapability, setOptionalCapability } from '../../../../features/plugin-manager/server/capabilities.ts'
import { outboundLimitOf, setOutboundLimit } from '../../../../features/plugin-manager/server/outbound-limits.ts'
import { pluginFetch, stubPluginNetwork } from '../../../../features/plugin-manager/server/network.ts'
import { testActor, testContext } from '../../../testing/context.ts'

/*
 * What a plugin's capability check reads (decision 0019 point 8.3): its state in one statement, kept for the request or
 * job step it is made in, and forgotten when the plugin manager changes it in that request. Counted statement by
 * statement on the test database (before: two for a check and four for an outbound call here, three and six in
 * `pnpm perf`, which also reads whether accounts are on for every check).
 */

describe('what a capability check reads (decision 0019 point 8.3)', () => {
  let test: TestDatabase
  let restore = () => {}
  const shop = definePlugin({
    name: 'shop',
    version: '1.0.0',
    description: 'Sells',
    capabilities: { content: {}, network: { hosts: ['api.example.test'], callsPerMinute: 30 }, kv: { need: 'optional', data: { purpose: 'Its carts', personal: 'none' } } }
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    restore = stubPluginNetwork({ resolve: async () => ['93.184.216.34'], send: async () => new Response('ok') })
    await loadPlugins([shop], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    restore()
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    useOutboundCounters(memoryCoordination().counters)
    for (const table of [tables.pluginCapabilities, tables.pluginOutboundLimits, tables.pluginRefusals]) await test.db.delete(table)
  })

  /** The statements sent to Postgres while `work` runs. */
  async function statements(work: () => Promise<unknown>): Promise<string[]> {
    const seen: string[] = []
    const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
    client.options.debug = (_connection, query) => {
      seen.push(query)
    }
    try {
      await work()
    } finally {
      client.options.debug = undefined
    }
    return seen
  }

  /** A request as the API makes it: its own step, an admin signed in. */
  const request = (): ServiceContext => bindPrincipal(openStep(testContext(test.db)), testActor('admin'))
  const own = (ctx: ServiceContext = request()) => asPlugin(ctx, 'shop')

  it('reads one statement for a check, and none for the next in the same request', async () => {
    const ctx = own()
    expect(await statements(() => hasCapability(ctx, 'content'))).toHaveLength(1)
    expect(await statements(() => hasCapability(ctx, 'network'))).toHaveLength(0)
    expect(await statements(() => activeCapabilityParams(asPlugin(ctx, 'shop'), 'network'))).toHaveLength(0)
    // Outside a request (a process, a long-lived connection) every check reads again, one statement each.
    const process = asPlugin(testContext(test.db), 'shop')
    expect(await statements(() => hasCapability(process, 'content'))).toHaveLength(1)
    expect(await statements(() => hasCapability(process, 'content'))).toHaveLength(1)
  })

  it('makes an outbound call with one statement, and none more in the same request', async () => {
    const outside = asPlugin(testContext(test.db), 'shop')
    expect(await statements(() => pluginFetch(outside, 'https://api.example.test/a').then(answer => answer.text()))).toHaveLength(1)
    const ctx = own()
    expect(await statements(() => pluginFetch(ctx, 'https://api.example.test/a').then(answer => answer.text()))).toHaveLength(1)
    expect(await statements(() => pluginFetch(ctx, 'https://api.example.test/b').then(answer => answer.text()))).toHaveLength(0)
    expect(await outboundLimitOf(test.db, 'shop')).toBe(30)
  })

  it('refuses a capability switched off on the next request, and at once in the request that switched it', async () => {
    await setOptionalCapability(request(), 'shop', 'kv', { on: true })
    const before = own()
    expect(await hasCapability(before, 'kv')).toBe(true)
    // Another request switches it off: the one in flight finishes with what it read, the next one is refused.
    await setOptionalCapability(request(), 'shop', 'kv', { on: false })
    expect(await hasCapability(before, 'kv')).toBe(true)
    expect(await hasCapability(own(), 'kv')).toBe(false)
    // The request that switches it reads it again at once: switched and used in one request.
    const admin = request()
    expect(await hasCapability(own(admin), 'kv')).toBe(false)
    await setOptionalCapability(admin, 'shop', 'kv', { on: true })
    expect(await hasCapability(own(admin), 'kv')).toBe(true)
    await setOptionalCapability(admin, 'shop', 'kv', { on: false })
    expect(await hasCapability(own(admin), 'kv')).toBe(false)
  })

  it('reads again in a context kept past its request or job try, after a switch-off', async () => {
    await setOptionalCapability(request(), 'shop', 'kv', { on: true })
    const kept = request()
    expect(await hasCapability(own(kept), 'kv')).toBe(true)
    // Answered (or the try ended), and the context kept by work left running (a timer, a body still streaming).
    closeStep(kept)
    await setOptionalCapability(request(), 'shop', 'kv', { on: false })
    expect(await hasCapability(own(kept), 'kv')).toBe(false)
    expect(await statements(() => hasCapability(own(kept), 'kv'))).toHaveLength(1)
    expect(await statements(() => hasCapability(own(kept), 'kv'))).toHaveLength(1)
  })

  it('reads live inside a transaction: a switch made in it counts at once, and what the request kept is not used', async () => {
    await setOptionalCapability(request(), 'shop', 'kv', { on: false })
    const admin = request()
    expect(await hasCapability(own(admin), 'kv')).toBe(false)
    await inTransaction(admin, async (tx) => {
      await setOptionalCapability(tx, 'shop', 'kv', { on: true })
      expect(await hasCapability(own(tx), 'kv')).toBe(true)
      expect(await statements(() => hasCapability(own(tx), 'kv'))).toHaveLength(1)
    })
    // Forgotten in the request after it: read again, as committed.
    expect(await hasCapability(own(admin), 'kv')).toBe(true)
  })

  it('reads whether accounts are on only for the accounts capability: no other depends on the instance', () => {
    const others = capabilityNames().filter(name => name !== 'accounts')
    expect(others.length).toBeGreaterThan(5)
    for (const name of others) {
      const definition = capabilityDefinition(name)!
      expect(definition.available({ accountsOn: false }), name).toBe(definition.available({ accountsOn: true }))
    }
  })

  it('takes an admin\'s outbound limit in the request that sets it', async () => {
    const admin = request()
    expect(await statements(() => pluginFetch(own(admin), 'https://api.example.test/a').then(answer => answer.text()))).toHaveLength(1)
    // One call made: with a limit of one a minute, the next is not sent.
    await setOutboundLimit(admin, { plugin: 'shop', callsPerMinute: 1 })
    await expect(pluginFetch(own(admin), 'https://api.example.test/a')).rejects.toMatchObject({ reason: 'throttled' })
  })
})
