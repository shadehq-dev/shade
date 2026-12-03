import { useBreakers, useOutboundCounters } from '@shadestack/core/services'
import { eq } from 'drizzle-orm'
import type { Counters } from '@shadestack/core/services'
import { memoryCoordination } from '@shadestack/core/testing'
import * as tables from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testRedis } from '../testing/redis.ts'
import { createBridge, egressVerdict } from '../../src/sandbox/bridge.ts'

/*
 * The sandbox's `/egress` (decision 0011 point 7; decision 0011 point 13): an untrusted plugin's `fetch` under the same
 * rules as a trusted plugin's `pluginFetch`. Its declared hosts over https on the default port; every address a host
 * resolves to public, and the connection to the address checked; redirects followed here, each hop checked, at most
 * five; 10 seconds and 5 MB. Refusals are counted for the plugin. The outgoing connection is a stand-in: nothing here
 * leaves the machine.
 */

describe('egressVerdict', () => {
  it('allows only a declared host, over https, on the default port; no wildcards for untrusted plugins', () => {
    const hosts = ['api.example.test']
    expect(egressVerdict(new URL('https://api.example.test/x'), hosts)).toEqual({ allow: true })
    expect(egressVerdict(new URL('http://api.example.test/x'), hosts)).toEqual({ allow: false, reason: 'scheme' })
    expect(egressVerdict(new URL('https://api.example.test:8443/x'), hosts)).toEqual({ allow: false, reason: 'port' })
    expect(egressVerdict(new URL('https://sub.api.example.test/x'), hosts)).toEqual({ allow: false, reason: 'host' })
  })
})

describe('the sandbox\'s egress (decision 0011 point 13)', () => {
  let test: TestDatabase
  const sent: string[] = []
  /** What the stand-in internet answers, by path. */
  const answers: Record<string, () => Response> = {
    '/ok': () => new Response('fine', { headers: { 'content-type': 'text/plain' } }),
    '/large': () => new Response(new Uint8Array(6 * 1024 * 1024)),
    '/silent': () => new Response(new ReadableStream({ start() {} })),
    '/down': () => new Response('busy', { status: 503 })
  }
  let resolveTo: (host: string) => string[] = () => ['8.8.8.8']
  /** The instance's counters, the call limit's (in memory unless a case says otherwise). */
  let counters: Counters | undefined

  beforeAll(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.untrustedPlugins).values({
      name: 'counter',
      version: '1.0.0',
      code: 'export default {}',
      manifest: { format: 1, formatVersion: 2, name: 'counter', version: '1.0.0', description: 'Counts', capabilities: { kv: { data: { personal: 'none', purpose: 'Its counts' } }, network: { hosts: ['api.example.test', 'other.example.test'] } }, routes: [], on: [], schedules: [], adminPages: [], settings: { fields: [], secrets: [] } }
    })
    await test.owner.insert(tables.plugins).values({ name: 'counter', enabled: true, settings: {} })
  })
  afterAll(async () => {
    await test?.drop()
  })
  beforeEach(async () => {
    useBreakers(null)
    useOutboundCounters(memoryCoordination().counters)
    sent.length = 0
    resolveTo = () => ['8.8.8.8']
    counters = memoryCoordination().counters
    await test.owner.delete(tables.pluginRefusals)
    await test.owner.delete(tables.pluginOutboundLimits)
  })

  const bridge = () => createBridge({
    ctx: { db: test.db, counters } as never,
    tokens: () => new Map([['token', 'counter']]),
    fetch: async (target, init) => {
      const url = new URL(String(target))
      sent.push(url.href)
      const redirect = url.searchParams.get('to')
      if (url.pathname === '/redirect' && redirect) return new Response(null, { status: 302, headers: { location: redirect } })
      const chain = /^\/chain\/(\d+)$/.exec(url.pathname)
      if (chain) return new Response(null, { status: 302, headers: { location: Number(chain[1]) > 0 ? `/chain/${Number(chain[1]) - 1}` : '/ok' } })
      if (url.pathname === '/refused') throw new TypeError('fetch failed')
      if (url.pathname === '/silent') {
        // Answers nothing until the egress gives up.
        await new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))
      }
      return (answers[url.pathname] ?? answers['/ok']!)()
    },
    resolve: async host => resolveTo(host)
  })
  const egress = (target: string) => bridge().request('/egress', { headers: { 'x-shade-token': 'token', 'x-shade-target': target } })
  const refusals = async () => (await test.owner.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, 'counter')))[0]?.count ?? 0
  const message = async (response: Response) => ((await response.json()) as { error: { message: string } }).error.message

  it('answers 503 with when to try again once the host\'s breaker opens, and calls it no more (decision 0018 point 13)', async () => {
    for (let i = 0; i < 5; i++) expect((await egress('https://api.example.test/down')).status).toBe(503)
    const calls = sent.length
    const answer = await egress('https://api.example.test/ok')
    expect(answer.status).toBe(503)
    expect(Number(answer.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await answer.json()).toMatchObject({ error: { code: 'UNAVAILABLE', reason: 'open', retryAt: expect.any(String), message: expect.stringMatching(/^SHADE stopped calling api\.example\.test after repeated failures/) } })
    expect(sent.length).toBe(calls)
    // Not a refusal: nothing counted against the plugin.
    expect(await refusals()).toBe(0)
  })

  it('answers 429 with when to try again once the plugin is over its limit for a host, and sends nothing more (decision 0011 point 13)', async () => {
    await test.owner.insert(tables.pluginOutboundLimits).values({ plugin: 'counter', callsPerMinute: 2 })
    expect((await egress('https://api.example.test/ok')).status).toBe(200)
    expect((await egress('https://api.example.test/ok')).status).toBe(200)
    const answer = await egress('https://api.example.test/ok')
    expect(answer.status).toBe(429)
    expect(Number(answer.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await answer.json()).toMatchObject({ error: { code: 'UNAVAILABLE', reason: 'throttled', retryAt: expect.any(String) } })
    expect(sent).toHaveLength(2)
    // Another host has its own count; and nothing is counted as a refusal against the plugin.
    expect((await egress('https://other.example.test/ok')).status).toBe(200)
    expect(await refusals()).toBe(0)
  })

  it('answers SHADE’s own failure on a call with 503, never as the plugin’s mistake (a 4xx)', async () => {
    const broken = createBridge({
      // Postgres away: every query throws.
      ctx: { db: { select: () => { throw new Error('connection refused') } }, counters } as never,
      tokens: () => new Map([['token', 'counter']])
    })
    const answer = await broken.request('/rpc', { method: 'POST', headers: { 'x-shade-token': 'token', 'content-type': 'application/json' }, body: JSON.stringify({ method: 'kv.get', params: { key: 'x' } }) })
    expect(answer.status).toBe(503)
    expect(await answer.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'SHADE could not answer the call' } })
  })

  it('calls a declared host over https', async () => {
    const answer = await egress('https://api.example.test/ok')
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('fine')
    expect(sent).toEqual(['https://api.example.test/ok'])
  })

  it('refuses an undeclared host, http and other ports, counted for the plugin', async () => {
    for (const target of ['https://evil.example.test/', 'http://api.example.test/ok', 'https://api.example.test:8443/ok']) {
      expect((await egress(target)).status, target).toBe(403)
    }
    expect(await message(await egress('https://evil.example.test/steal'))).toBe('The counter plugin does not have the network capability for https://evil.example.test (not a declared host)')
    expect(sent).toEqual([])
    expect(await refusals()).toBe(4)
  })

  it('refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included', async () => {
    for (const inside of [['127.0.0.1'], ['10.0.0.5'], ['169.254.169.254'], ['::1'], ['::ffff:127.0.0.1'], ['::ffff:7f00:1'], ['fd00:ec2::254'], ['8.8.8.8', '192.168.1.1']]) {
      resolveTo = () => inside
      const answer = await egress('https://api.example.test/ok')
      expect(answer.status, inside.join()).toBe(403)
      expect(await message(answer)).toBe('The counter plugin does not have the network capability for https://api.example.test (it points into the server\'s own network)')
    }
    expect(sent).toEqual([])
    expect(await refusals()).toBe(8)
  })

  it('follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused', async () => {
    const via = (to: string) => `https://api.example.test/redirect?to=${encodeURIComponent(to)}`
    expect(await (await egress(via('https://other.example.test/ok'))).text()).toBe('fine')
    expect(sent).toEqual([via('https://other.example.test/ok'), 'https://other.example.test/ok'])
    for (const to of ['https://evil.example.test/', 'http://api.example.test/ok', 'https://127.0.0.1/', 'https://[::ffff:169.254.169.254]/latest', 'https://2130706433/']) {
      expect((await egress(via(to))).status, to).toBe(403)
    }
    resolveTo = host => (host === 'other.example.test' ? ['10.1.2.3'] : ['8.8.8.8'])
    expect((await egress(via('https://other.example.test/ok'))).status).toBe(403)
    expect(await refusals()).toBe(6)
  })

  it('follows at most five redirects, and refuses the sixth', async () => {
    expect((await egress('https://api.example.test/chain/4')).status).toBe(200)
    expect((await egress('https://api.example.test/chain/5')).status).toBe(403)
  })

  it('refuses an answer over 5 MB and gives up after 10 seconds', async () => {
    const large = await egress('https://api.example.test/large')
    expect(large.status).toBe(422)
    expect(await message(large)).toBe('The answer is larger than 5 MB')
    // On a fake clock: still waiting a millisecond before 10 seconds, given up at 10.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let silent: Response
    try {
      const answer = Promise.resolve(egress('https://api.example.test/silent'))
      const settled = vi.fn()
      answer.then(settled, settled)
      // Until the call is out (vi.waitFor would move the fake clock); the test's own timeout ends the loop.
      while (!sent.includes('https://api.example.test/silent')) await new Promise(resolve => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(9_999)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      silent = await answer
    } finally {
      vi.useRealTimers()
    }
    // The outside host's failure, not the plugin's: a 5xx, as for a plugin that does not answer.
    expect(silent.status).toBe(504)
    expect(await silent.json()).toEqual({ error: { code: 'BAD_GATEWAY', message: 'The request took longer than 10 seconds' } })
    const refused = await egress('https://api.example.test/refused')
    expect(refused.status).toBe(502)
    expect(await refused.json()).toEqual({ error: { code: 'BAD_GATEWAY', message: 'The request failed' } })
    expect(await refusals()).toBe(0)
  })

  /*
   * The call limit (decision 0011; decision 0007 point 3): 600 calls and requests per plugin a minute, counted in Redis
   * since the rate-limits pull request (plugin platform design §7.1 item 13), so it holds across every container
   * rather than in each process. Two bridges on one Valkey stand for two containers.
   */
  it('limits an untrusted plugin to 600 calls a minute across containers, on one Valkey', async () => {
    const redis = testRedis()
    try {
      const [one, two] = [redis.connect('container-a'), redis.connect('container-b')]
      const call = (ports: typeof one, path: string) => {
        counters = ports.ports.counters
        return bridge().request(path, { method: 'POST', headers: { 'x-shade-token': 'token', 'content-type': 'application/json' }, body: JSON.stringify({ method: 'nothing' }) })
      }
      // 300 calls on each container: 600 in all, every one let through to the call itself (an unknown method).
      for (let i = 0; i < 300; i++) {
        expect((await call(one, '/rpc')).status).not.toBe(429)
        expect((await call(two, '/rpc')).status).not.toBe(429)
      }
      const refused = await call(one, '/rpc')
      expect(refused.status).toBe(429)
      expect(await message(refused)).toBe('Too many calls')
      // The egress shares the budget.
      counters = two.ports.counters
      const egressRefused = await egress('https://api.example.test/ok')
      expect(egressRefused.status).toBe(429)
      expect(await message(egressRefused)).toBe('Too many requests')
      expect(sent).toEqual([])
      expect(await redis.keys()).toEqual([`${redis.prefix}counter:sandbox.calls:counter`])
    } finally {
      await redis.close()
    }
  }, 60_000)

  it('refuses every call with 503 while the counters do not answer: never an uncounted call', async () => {
    counters = {
      hit: async () => { throw new Error('Redis is not connected (reconnecting)') },
      peek: async () => 0,
      reset: async () => {},
      keys: async () => []
    }
    const answer = await egress('https://api.example.test/ok')
    expect(answer.status).toBe(503)
    expect(await message(answer)).toBe('Requests cannot be counted just now. Try again shortly.')
    expect(sent).toEqual([])
    counters = undefined
    expect((await egress('https://api.example.test/ok')).status).toBe(503)
  })
})
