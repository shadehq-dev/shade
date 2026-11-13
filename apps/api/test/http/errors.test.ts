import { assertCan, breakerUnavailable, conflict, OutboundFailure, pluginActor, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { baseContext } from '../../src/http/context.ts'
import { testRuntime } from '../testing/runtime.ts'

const SITE = 'https://www.example.test'

describe.skipIf(!TEST_DATABASE_URL)('the error log over HTTP (decision 0019)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await test.drop()
  })

  /** The real app on the test database, with two routes that fail the way a bug and a refusal do. */
  function app(overrides: Record<string, unknown> = {}) {
    const runtime = testRuntime({}, { redis })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => ({ plugins: [], routes: new Map(), hooks: { run: async () => {} }, schedules: [] }), ...overrides })
    const app = createApp(runtime)
    app.post('/test/boom', async (c) => {
      await c.req.json()
      throw new Error('Saving failed')
    })
    app.post('/test/refuse', (c) => {
      const ctx: ServiceContext = { ...baseContext(runtime, 'admin'), actor: { id: '22222222-2222-4222-8222-222222222222', role: 'editor', name: 'Ed' } }
      c.set('ctx', ctx)
      assertCan(ctx.actor, 'settings.update')
      return c.text('never')
    })
    app.post('/test/refuse-plugin', (c) => {
      const ctx: ServiceContext = { ...baseContext(runtime, 'api'), actor: pluginActor('shop') }
      c.set('ctx', ctx)
      assertCan(ctx.actor, 'collections.posts.publish' as never)
      return c.text('never')
    })
    // As the plugin route dispatcher does: the matched plugin is set before its handler runs.
    app.post('/test/plugin-boom', (c) => {
      c.set('pluginAnswer', { auth: 'public', method: 'POST', plugin: 'shop' })
      throw new Error('The shipping provider answered 502')
    })
    // As a plugin's public route does: its context is its own, not the request's.
    app.post('/test/keyed', () => {
      throw conflict({ key: 'team.errors.roleTaken', params: { key: 'blog' } }, 'A role "blog" already exists')
    })
    // An outside service's open breaker (decision 0019 point 13), as a plugin's code meets it and as a core service answers it.
    const open = () => new OutboundFailure('open', 'api.mollie.com', 'SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:32 UTC', Date.now() + 90_000)
    app.post('/test/open', () => {
      throw new Error('The shop could not reach its provider', { cause: open() })
    })
    app.post('/test/unavailable', () => {
      throw breakerUnavailable(open(), { key: 'payments.errors.unavailable', message: 'Payments are not available just now. Try again in a few minutes.' })
    })
    app.post('/test/refuse-plugin-bare', () => {
      assertCan(pluginActor('shop'), 'collections.posts.publish' as never)
      return new Response('never')
    })
    return app
  }
  const report = (body: unknown, headers: Record<string, string> = { origin: SITE }, ip = '203.0.113.30') => app().request('/api/v1/user/errors', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'text/plain', 'x-forwarded-for': ip, ...headers }
  })

  it('records a 500 with the request id, method and path, never the body, its query string or the address', async () => {
    const res = await app().request('/test/boom?email=ann@example.org', {
      method: 'POST',
      body: JSON.stringify({ email: 'ann@example.org', password: 'geheim-wachtwoord' }),
      headers: { 'content-type': 'application/json', 'cookie': 'shade.session_token=abc', 'x-forwarded-for': '203.0.113.31' }
    })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error', key: 'common.errors.internal' } })
    // Recorded after the answer (not waited for).
    const rows = await vi.waitFor(async () => {
      const found = await test.db.select().from(tables.errorLog)
      expect(found).toMatchObject([{ source: 'api', name: 'Error', message: 'Saving failed', method: 'POST', path: '/test/boom', requestId: expect.any(String), count: 1 }])
      return found
    })
    const stored = JSON.stringify(rows)
    for (const secret of ['ann@example.org', 'geheim-wachtwoord', 'session_token', '203.0.113.31']) expect(stored).not.toContain(secret)
  })

  it('records the error of a plugin route as the plugin\'s, so it counts in its health (decision 0010 point 23)', async () => {
    expect((await app().request('/test/plugin-boom', { method: 'POST' })).status).toBe(500)
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', plugin: 'shop', message: 'The shipping provider answered 502', path: '/test/plugin-boom' }]))
  })

  it('answers an open breaker 503 with when to try again, and records no error (decision 0019 point 13)', async () => {
    const raw = await app().request('/test/open', { method: 'POST' })
    expect(raw.status).toBe(503)
    expect(Number(raw.headers.get('retry-after'))).toBeGreaterThanOrEqual(89)
    expect(await raw.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'The shop could not reach its provider', key: 'common.errors.outsideServiceOpen', params: { host: 'api.mollie.com' } } })
    const keyed = await app().request('/test/unavailable', { method: 'POST' })
    expect(keyed.status).toBe(503)
    expect(Number(keyed.headers.get('retry-after'))).toBeGreaterThanOrEqual(89)
    expect(await keyed.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'Payments are not available just now. Try again in a few minutes.', key: 'payments.errors.unavailable', params: { host: 'api.mollie.com' } } })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(await test.db.select().from(tables.errorLog)).toEqual([])
  })

  it('sends an error\'s key and values beside its message (decision 0004 point 19)', async () => {
    const res = await app().request('/test/keyed', { method: 'POST' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: { code: 'CONFLICT', message: 'A role "blog" already exists', key: 'team.errors.roleTaken', params: { key: 'blog' } } })
  })

  it('counts a permission refusal for the actor, and records no error for it', async () => {
    // Refusals are counted per hour: the clock is pinned half an hour in, so both land in one hour whenever this runs.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-18T10:30:00Z'))
    try {
      const res = await app().request('/test/refuse', { method: 'POST' })
      expect(res.status).toBe(403)
      await app().request('/test/refuse', { method: 'POST' })
      await vi.waitFor(async () => expect(await test.db.select().from(tables.permissionRefusals)).toMatchObject([{ actorId: '22222222-2222-4222-8222-222222222222', count: 2, lastAction: 'settings.update', hour: new Date('2026-10-18T10:00:00Z') }]))
      expect(await test.db.select().from(tables.errorLog)).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts a refusal of a plugin acting as itself for the plugin, never for the accounts’ alert (decision 0008)', async () => {
    const res = await app().request('/test/refuse-plugin', { method: 'POST' })
    expect(res.status).toBe(403)
    await app().request('/test/refuse-plugin', { method: 'POST' })
    await vi.waitFor(async () => expect(await test.db.select({ plugin: tables.pluginRefusals.plugin, count: tables.pluginRefusals.count, lastAction: tables.pluginRefusals.lastAction }).from(tables.pluginRefusals))
      .toEqual([{ plugin: 'shop', count: 2, lastAction: 'collections.posts.publish' }]))
    // An account's refusal after it is counted, so the plugin's would have been by then.
    await app().request('/test/refuse', { method: 'POST' })
    await vi.waitFor(async () => expect(await test.db.select().from(tables.permissionRefusals)).toHaveLength(1))
    expect(await test.db.select({ actorId: tables.permissionRefusals.actorId }).from(tables.permissionRefusals)).toEqual([{ actorId: '22222222-2222-4222-8222-222222222222' }])
    // And the plugin is counted however its route set the context: here none at all.
    await app().request('/test/refuse-plugin-bare', { method: 'POST' })
    await vi.waitFor(async () => expect((await test.db.select({ count: tables.pluginRefusals.count }).from(tables.pluginRefusals))[0]?.count).toBe(3))
  })

  it('answers a 500 and a refusal at once, without waiting for the error log', async () => {
    let calls = 0
    const hung = app({ reportError: () => {
      calls++
      return new Promise<void>(() => {})
    }, db: { insert: () => {
      calls++
      return { values: () => ({ onConflictDoUpdate: () => new Promise(() => {}) }) }
    } } })
    const started = Date.now()
    expect((await hung.request('/test/boom', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(500)
    expect((await hung.request('/test/refuse', { method: 'POST' })).status).toBe(403)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(calls).toBe(2)
  })

  it('takes a site error from the site\'s origin only, and keeps the page\'s path only', async () => {
    const error = { name: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at buy (https://www.example.test/_astro/shop.js:1:20)', path: '/winkel?email=ann@example.org' }
    expect((await report(error, {})).status).toBe(403)
    expect((await report(error, { origin: 'https://evil.example' })).status).toBe(403)
    expect(await test.db.select().from(tables.errorLog)).toEqual([])

    const accepted = await report(error)
    expect(accepted.status).toBe(204)
    expect(accepted.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'site', name: 'TypeError', path: '/winkel', method: null, requestId: null }])
    expect(JSON.stringify(await test.db.select().from(tables.errorLog))).not.toContain('ann@example.org')
  })

  it('refuses a report that is too large or malformed, and more than 30 from one address in ten minutes', async () => {
    expect((await report({ message: 'x', path: '/', stack: 'y'.repeat(20 * 1024) })).status).toBe(422)
    expect((await report('{not json')).status).toBe(422)
    expect((await report({ message: 'x', path: 'no-slash' })).status).toBe(422)
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await report({ message: `error ${i}`, path: '/' }, { origin: SITE }, '203.0.113.40')).status)
    expect(statuses.slice(0, 30).every(status => status === 204)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
    // Another address is not affected.
    expect((await report({ message: 'other', path: '/' }, { origin: SITE }, '198.51.100.9')).status).toBe(204)
  })

  it('serves the Errors screen\'s routes to signed-in admins only', async () => {
    expect((await app().request('/api/errors')).status).toBe(401)
    expect((await app().request('/api/errors/alerts')).status).toBe(401)
    const changed = await app().request('/api/errors/alert-rules', { method: 'PATCH', body: JSON.stringify({ rules: { 'new-error': false } }), headers: { 'content-type': 'application/json' } })
    expect(changed.status).toBe(401)
    // Nothing was switched off.
    expect(await test.db.select().from(tables.providerSettings)).toEqual([])
  })
})
