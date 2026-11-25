// Every feature's manifest part, and with them the capabilities' definitions (decision 0008).
import '../../../../exports/manifest-parts.ts'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../../../testing/fixtures/outbound-tls.ts'
import { networkRefusal } from '../../../../kernel/plugins/capabilities/index.ts'
import { definePlugin, loadPlugins } from '../../../../kernel/plugins/index.ts'
import { OutboundFailure } from '../../../../kernel/outbound.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { useOutboundCounters } from '../../../../kernel/outbound-limit.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { listOutboundCalls, outboundLimitOf, setOutboundLimit } from '../../../../features/plugin-manager/server/outbound-limits.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { isDeclaredHost, networkVerdict, pluginFetch, providerUrl, stubPluginNetwork } from '../../../../features/plugin-manager/server/network.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * `pluginFetch` for trusted plugins (decision 0008 point 3; plugin platform design §4.9): only what the plugin's
 * `network` capability names, over https, never into the server's own network, each refusal counted for the plugin.
 * A local https server stands in for the internet (its own certificate for *.example.test); names resolve through a
 * stub, and checked addresses dial the local server.
 */

const PUBLIC = '8.8.8.8'

describe('the network rules for one address (decision 0008 point 3)', () => {
  const rules = { hosts: ['api.example.test', '*.cdn.example.test'], origins: ['https://hooks.example.test:8443', 'http://shade-site:8081'] }
  const verdict = (url: string, hop = 0, allowInternal?: 'rebuild') => networkVerdict(new URL(url), hop, { ...rules, allowInternal })

  it('allows a declared host over https on the default port, a wildcard\'s subdomains, and a setting\'s origin', () => {
    expect(verdict('https://api.example.test/v1')).toEqual({ allow: true })
    expect(verdict('https://img.cdn.example.test/a.png')).toEqual({ allow: true })
    expect(verdict('https://a.b.cdn.example.test/')).toEqual({ allow: true })
    expect(verdict('https://hooks.example.test:8443/deploy')).toEqual({ allow: true })
    expect(isDeclaredHost('cdn.example.test', rules.hosts)).toBe(false)
    expect(isDeclaredHost('evilcdn.example.test', rules.hosts)).toBe(false)
  })

  it('refuses another host, another port, http, and a setting\'s host on another port', () => {
    expect(verdict('https://evil.example.test/')).toEqual({ allow: false, reason: 'host' })
    expect(verdict('https://api.example.test.evil.example/')).toEqual({ allow: false, reason: 'host' })
    expect(verdict('https://api.example.test:8443/')).toEqual({ allow: false, reason: 'port' })
    expect(verdict('http://api.example.test/')).toEqual({ allow: false, reason: 'scheme' })
    expect(verdict('https://hooks.example.test/deploy')).toEqual({ allow: false, reason: 'host' })
  })

  it('lets the site runner\'s /rebuild from a setting be internal and http, only when asked, and never after a redirect', () => {
    expect(verdict('http://shade-site:8081/rebuild', 0, 'rebuild')).toEqual({ allow: true, internal: true })
    expect(verdict('http://shade-site:8081/rebuild')).toEqual({ allow: false, reason: 'scheme' })
    expect(verdict('http://shade-site:8081/rebuild', 1, 'rebuild')).toEqual({ allow: false, reason: 'scheme' })
    expect(verdict('http://shade-site:8081/admin', 0, 'rebuild')).toEqual({ allow: false, reason: 'scheme' })
    // Not from a setting: a declared host is never internal.
    expect(verdict('https://api.example.test/rebuild', 0, 'rebuild')).toEqual({ allow: true })
  })

  it('lets the operator\'s address for one of the plugin\'s providers be http and internal, at any hop (decision 0010 point 6)', () => {
    const withProvider = { ...rules, providers: ['http://localhost:4343'] }
    expect(networkVerdict(new URL('http://localhost:4343/v2/payments'), 0, withProvider)).toEqual({ allow: true, internal: true })
    expect(networkVerdict(new URL('http://localhost:4343/v2/payments/tr_1'), 2, withProvider)).toEqual({ allow: true, internal: true })
    // Another port or scheme of the same host is another origin.
    expect(networkVerdict(new URL('http://localhost:4344/'), 0, withProvider)).toEqual({ allow: false, reason: 'scheme' })
    expect(networkVerdict(new URL('https://localhost:4343/'), 0, withProvider)).toEqual({ allow: false, reason: 'host' })
  })

  it('words a refusal as the capability refusal, with the scheme and host only', () => {
    expect(networkRefusal('website', 'https://evil.example', 'host')).toBe('The website plugin does not have the network capability for https://evil.example (not a declared host)')
    expect(networkRefusal('website', 'https://10.0.0.5', 'internal')).toBe('The website plugin does not have the network capability for https://10.0.0.5 (it points into the server\'s own network)')
  })
})

describe('pluginFetch (decision 0008 point 3)', () => {
  let test: TestDatabase
  let server: Server
  let port = 0
  const vault = createVault('network-test-secret-0123456789abcdef-01234')
  const seen: string[] = []
  let restore = () => {}

  const fetcher = definePlugin({
    name: 'fetcher',
    version: '1.0.0',
    description: 'Calls out',
    settings: { fields: [{ kind: 'text', name: 'hookUrl', label: 'Hook' }], secrets: ['hookUrl'] },
    capabilities: { network: { hosts: ['api.example.test', '*.cdn.example.test'], fromSettings: ['hookUrl'] } }
  })
  const limited = definePlugin({ name: 'limited', version: '1.0.0', description: 'Calls out, little', capabilities: { network: { hosts: ['api.example.test'], callsPerMinute: 2 } } })
  const quiet = definePlugin({ name: 'quiet', version: '1.0.0', description: 'Calls nothing', capabilities: {} })
  const maybe = definePlugin({ name: 'maybe', version: '1.0.0', description: 'Calls out if allowed', capabilities: { network: { need: 'optional', hosts: ['api.example.test'] } } })

  /** Names resolve to `answers` (a public address by default); every checked address dials the local server. */
  let answers: (host: string) => string[] = () => [PUBLIC]

  beforeAll(async () => {
    test = await createTestDatabase()
    server = createServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (request, response) => {
      const url = new URL(request.url ?? '/', `https://${request.headers.host}`)
      seen.push(url.href)
      if (url.pathname === '/redirect') {
        response.writeHead(302, { location: url.searchParams.get('to')! })
        response.end()
      } else if (url.pathname === '/large') {
        response.writeHead(200)
        for (let index = 0; index < 6; index++) response.write(Buffer.alloc(1024 * 1024))
        response.end()
      } else if (url.pathname === '/silent') {
        // Never answers.
      } else {
        response.end('fine')
      }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
    restore = stubPluginNetwork({ resolve: async host => answers(host), dial: () => ({ host: '127.0.0.1', port }), ca: TEST_TLS_CERT })
    await loadPlugins([fetcher, limited, quiet, maybe], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    restore()
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await test.drop()
  })
  beforeEach(async () => {
    useOutboundCounters(memoryCoordination().counters)
    answers = () => [PUBLIC]
    seen.length = 0
    for (const table of [tables.plugins, tables.pluginCapabilities, tables.pluginRefusals, tables.pluginOutboundLimits]) await test.db.delete(table)
  })

  const as = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    vault
  })
  const own = (plugin = 'fetcher') => asPlugin(as(), plugin)
  const refusals = async (plugin = 'fetcher') =>
    (await test.db.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, plugin)))[0]?.count ?? 0
  /** The hook setting, as an admin sets it on the Plugins page (a secret, sealed). */
  const setHook = async (url: string) => {
    await test.db.insert(tables.plugins).values({ name: 'fetcher', enabled: true, settings: {}, secrets: { hookUrl: vault.seal(url) } } as never)
      .onConflictDoUpdate({ target: tables.plugins.name, set: { secrets: { hookUrl: vault.seal(url) } } as never })
  }
  const refused = (message: string) => ({ code: 'FORBIDDEN', message })

  it('calls a declared host over https and a wildcard\'s subdomain, and answers like fetch', async () => {
    const answer = await pluginFetch(own(), 'https://api.example.test/v1/items?page=2')
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('fine')
    expect((await pluginFetch(own(), 'https://img.cdn.example.test/a.png')).status).toBe(200)
    expect(seen).toEqual(['https://api.example.test/v1/items?page=2', 'https://img.cdn.example.test/a.png'])
    expect(await refusals()).toBe(0)
  })

  it('refuses an undeclared host, http and another port, counted for the plugin', async () => {
    await expect(pluginFetch(own(), 'https://evil.example.test/steal')).rejects.toMatchObject(refused('The fetcher plugin does not have the network capability for https://evil.example.test (not a declared host)'))
    await expect(pluginFetch(own(), 'http://api.example.test/')).rejects.toMatchObject(refused('The fetcher plugin does not have the network capability for http://api.example.test (https only)'))
    await expect(pluginFetch(own(), 'https://api.example.test:8443/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(seen).toEqual([])
    expect(await refusals()).toBe(3)
  })

  it('refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside', async () => {
    // Literal addresses are no declared host either; from a setting, the address check is what refuses them.
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://2130706433/', 'https://0177.0.0.1/', 'https://169.254.169.254/', 'https://[fd00:ec2::254]/']) {
      await setHook(`${url}hook`)
      await expect(pluginFetch(own(), `${url}hook`), url).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/\(it points into the server's own network\)$/) })
    }
    answers = () => ['10.0.0.5']
    await expect(pluginFetch(own(), 'https://api.example.test/')).rejects.toMatchObject(refused('The fetcher plugin does not have the network capability for https://api.example.test (it points into the server\'s own network)'))
    answers = () => [PUBLIC, '::ffff:a9fe:a9fe']
    await expect(pluginFetch(own(), 'https://api.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(seen).toEqual([])
    expect(await refusals()).toBe(9)
  })

  it('follows a redirect only to what it may call, checking every hop', async () => {
    const via = (to: string) => `https://api.example.test/redirect?to=${encodeURIComponent(to)}`
    expect(await (await pluginFetch(own(), via('https://img.cdn.example.test/ok'))).text()).toBe('fine')
    await expect(pluginFetch(own(), via('https://evil.example.test/'))).rejects.toMatchObject(refused('The fetcher plugin does not have the network capability for https://evil.example.test (not a declared host)'))
    answers = host => (host === 'inside.cdn.example.test' ? ['192.168.1.10'] : [PUBLIC])
    await expect(pluginFetch(own(), via('https://inside.cdn.example.test/'))).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('own network') })
    await expect(pluginFetch(own(), via('http://169.254.169.254/latest/meta-data'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // With redirect: 'manual' the redirect is the answer.
    expect((await pluginFetch(own(), via('https://evil.example.test/'), { redirect: 'manual' })).status).toBe(302)
    expect(await refusals()).toBe(3)
  })

  it('allows a setting\'s host at call time, as the admin changes it', async () => {
    await expect(pluginFetch(own(), 'https://hooks.example.test/deploy')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await setHook('https://hooks.example.test/deploy?token=geheim')
    expect((await pluginFetch(own(), 'https://hooks.example.test/deploy?token=geheim', { method: 'POST' })).status).toBe(200)
    await setHook('https://other-hooks.example.test/deploy')
    await expect(pluginFetch(own(), 'https://hooks.example.test/deploy')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('calls the operator\'s address for the plugin\'s own provider inside the network, never for another plugin, and never from an admin\'s setting (decision 0010 point 6)', async () => {
    answers = () => ['172.18.0.4']
    const withUrls = (urls: Record<string, string>): ServiceContext => Object.create(as(), { providerUrls: { value: urls } }) as ServiceContext
    const operator = (plugin: string) => asPlugin(withUrls({ 'fetcher.stand-in': 'https://stand-in.example.test/v2' }), plugin)
    expect(providerUrl(operator('fetcher'), 'stand-in')).toBe('https://stand-in.example.test/v2')
    expect((await pluginFetch(operator('fetcher'), 'https://stand-in.example.test/v2/items')).status).toBe(200)
    // Named for the fetcher only: another plugin with the network capability gets neither the address nor the call.
    expect(providerUrl(operator('limited'), 'stand-in')).toBeUndefined()
    await expect(pluginFetch(operator('limited'), 'https://stand-in.example.test/v2/items')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An admin's setting naming the same internal address is a setting's origin, never the operator's: refused.
    await setHook('https://stand-in.example.test/v2')
    await expect(pluginFetch(own(), 'https://stand-in.example.test/v2/items')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Code that is no plugin's has no provider.
    expect(providerUrl(withUrls({ 'fetcher.stand-in': 'https://stand-in.example.test' }), 'stand-in')).toBeUndefined()
    expect(seen).toEqual(['https://stand-in.example.test/v2/items'])
  })

  it('lets only the site runner\'s /rebuild from a setting be internal, when asked', async () => {
    answers = () => ['172.18.0.4']
    await setHook('https://shade-site.example.test/rebuild')
    expect((await pluginFetch(own(), 'https://shade-site.example.test/rebuild', { method: 'POST', allowInternal: 'rebuild' })).status).toBe(200)
    await expect(pluginFetch(own(), 'https://shade-site.example.test/rebuild', { method: 'POST' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(pluginFetch(own(), 'https://shade-site.example.test/admin', { allowInternal: 'rebuild' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses a plugin without the network capability, or with it switched off, counted; and any context core did not make for a plugin', async () => {
    await expect(pluginFetch(own('quiet'), 'https://api.example.test/')).rejects.toMatchObject(refused('The quiet plugin does not have the network capability (not declared)'))
    await expect(pluginFetch(own('maybe'), 'https://api.example.test/')).rejects.toMatchObject(refused('The maybe plugin does not have the network capability (skipped: switched off by an admin)'))
    expect(await refusals('quiet')).toBe(1)
    expect(await refusals('maybe')).toBe(1)
    await expect(pluginFetch({ ...own(), plugin: 'fetcher' } as ServiceContext, 'https://api.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(pluginFetch(as(), 'https://api.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('gives up on an answer over 5 MB or after 10 seconds, without counting a refusal', async () => {
    await expect(pluginFetch(own(), 'https://api.example.test/large')).rejects.toBeInstanceOf(OutboundFailure)
    await expect(pluginFetch(own(), 'https://api.example.test/large')).rejects.toMatchObject({ reason: 'size', message: 'The answer from https://api.example.test is larger than 5 MB' })
    // On a fake clock: still waiting a millisecond before 10 seconds, given up at 10.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const silent = pluginFetch(own(), 'https://api.example.test/silent')
      const settled = vi.fn()
      silent.then(settled, settled)
      // Until the call is out (vi.waitFor would move the fake clock); the test's own timeout ends the loop.
      while (!seen.includes('https://api.example.test/silent')) await new Promise(resolve => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(9_999)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await expect(silent).rejects.toMatchObject({ reason: 'timeout', message: 'The request to https://api.example.test took longer than 10 seconds' })
    } finally {
      vi.useRealTimers()
    }
    expect(await refusals()).toBe(0)
  })

  it('refuses a call at once over the plugin\'s limit, never sends it, and counts no refusal (decision 0008 point 3)', async () => {
    expect(await outboundLimitOf(test.db, 'fetcher')).toBe(120)
    expect(await outboundLimitOf(test.db, 'limited')).toBe(2)
    await pluginFetch(own('limited'), 'https://api.example.test/1')
    await pluginFetch(own('limited'), 'https://api.example.test/2')
    const error = await pluginFetch(own('limited'), 'https://api.example.test/3').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OutboundFailure)
    expect(error).toMatchObject({ reason: 'throttled', target: 'api.example.test' })
    expect(seen).toHaveLength(2)
    expect(await refusals('limited')).toBe(0)
    // Its own counter: another plugin calling the same host is not held back.
    expect((await pluginFetch(own('fetcher'), 'https://api.example.test/1')).status).toBe(200)
  })

  it('lets an admin lower a limit, never raise it, and reads it at the next call; it shows on the page with the use', async () => {
    const admin = as()
    await expect(setOutboundLimit(admin, { plugin: 'fetcher', callsPerMinute: 121 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(setOutboundLimit(admin, { plugin: 'nobody', callsPerMinute: 5 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setOutboundLimit({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eve' }, via: 'admin' } as ServiceContext, { plugin: 'fetcher', callsPerMinute: 5 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await setOutboundLimit(admin, { plugin: 'fetcher', callsPerMinute: 1 })
    // A plugin that declared 2 and an admin who said 1: the lowest holds; an admin's 50 would not raise a declared 2.
    await setOutboundLimit(admin, { plugin: 'limited', callsPerMinute: 50 })
    expect(await outboundLimitOf(test.db, 'fetcher')).toBe(1)
    expect(await outboundLimitOf(test.db, 'limited')).toBe(2)
    await pluginFetch(own('fetcher'), 'https://api.example.test/1')
    await expect(pluginFetch(own('fetcher'), 'https://api.example.test/2')).rejects.toMatchObject({ reason: 'throttled' })
    const page = await listOutboundCalls(admin)
    expect(page.calls).toEqual([{ plugin: 'fetcher', host: 'api.example.test', calls: 2, throttled: 1, limit: 1 }])
    expect(page.limits.find(entry => entry.plugin === 'fetcher')).toEqual({ plugin: 'fetcher', limit: 1, declared: null, admin: 1 })
    expect(page.limits.find(entry => entry.plugin === 'limited')).toEqual({ plugin: 'limited', limit: 2, declared: 2, admin: 50 })
    expect((await test.db.select().from(tables.auditLog)).filter(row => row.action === 'plugins.outbound-limit')).toHaveLength(2)
    await setOutboundLimit(admin, { plugin: 'fetcher', callsPerMinute: null })
    expect(await outboundLimitOf(test.db, 'fetcher')).toBe(120)
  })
})
