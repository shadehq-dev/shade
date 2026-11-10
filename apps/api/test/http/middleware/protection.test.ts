import { createHmac } from 'node:crypto'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { applyWebhookSignature, rateLimit, withIdempotency } from '../../../src/http/middleware/protection.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'

describe.skipIf(!TEST_DATABASE_URL)('request protection', () => {
  let test: TestDatabase
  let calls: number
  /** The instance's Redis, on the test Valkey, and one container's connections to it. */
  let redis: TestRedis
  let ports: RedisPorts

  beforeEach(async () => {
    test = await createTestDatabase()
    redis = testRedis()
    ports = redis.connect()
    calls = 0
  })
  afterEach(async () => {
    await redis.close()
    await test.drop()
  })

  /** A small app with the runtime pieces protection uses (database, Redis, APP_SECRET). */
  function app() {
    const runtime = { db: test.db, redis: ports, config: { APP_SECRET: 'x'.repeat(32) } } as unknown as Runtime
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .onError(onError)
      .post('/limited', rateLimit({ name: 'test', key: 'ip', limit: 2, windowMs: 60_000 }), c => c.json({ ok: true }))
      .post('/pay', async (c) => {
        const raw = await c.req.text()
        return withIdempotency(c, raw, async () => {
          calls++
          if (raw.includes('boom')) return c.json({ error: 'down' }, 503)
          return c.json({ order: `VS-${calls}` }, 201)
        })
      })
      .post('/hook', async (c) => {
        const raw = await c.req.text()
        applyWebhookSignature(c, raw, 'x-signature', 'hook-secret')
        return c.json({ ok: true })
      })
  }

  const post = (path: string, body: string, headers: Record<string, string> = {}) =>
    app().request(path, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...headers } })

  it('rate limits per client with headers and a 429 body', async () => {
    const first = await post('/limited', '{}')
    expect(first.status).toBe(200)
    expect(first.headers.get('ratelimit-limit')).toBe('2')
    expect(first.headers.get('ratelimit-remaining')).toBe('1')
    await post('/limited', '{}')
    const third = await post('/limited', '{}')
    expect(third.status).toBe(429)
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await third.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect((await post('/limited', '{}', { 'x-forwarded-for': '198.51.100.1' })).status).toBe(200) // another IP
  })

  it('counts an IPv6 /64 as one client, so changing the address does not reset the budget', async () => {
    const from = (ip: string) => post('/limited', '{}', { 'x-forwarded-for': ip })
    expect((await from('2001:db8:1:2::a')).status).toBe(200)
    expect((await from('2001:db8:1:2::b')).status).toBe(200)
    expect((await from('2001:db8:1:2:ffff::c')).status).toBe(429)
    expect((await from('2001:db8:1:3::a')).status).toBe(200) // another /64
  })

  it('limits one account however many addresses ask for it', async () => {
    const limited = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', { db: test.db, redis: ports, config: { APP_SECRET: 'x'.repeat(32) } } as unknown as Runtime)
        await next()
      })
      .post('/login', rateLimit({ name: 'login', key: { account: 'Ann@Example.org' }, limit: 1, windowMs: 60_000 }), c => c.json({ ok: true }))
      .onError(onError)
    const from = (ip: string) => limited.request('/login', { method: 'POST', headers: { 'x-forwarded-for': ip } })
    expect((await from('203.0.113.7')).status).toBe(200)
    expect((await from('198.51.100.1')).status).toBe(429)
  })

  it('replays a keyed request instead of running it twice', async () => {
    const key = { 'idempotency-key': 'checkout-0001' }
    const first = await post('/pay', '{"cart":1}', key)
    expect(first.status).toBe(201)
    const again = await post('/pay', '{"cart":1}', key)
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await again.json()).toEqual({ order: 'VS-1' })
    expect(calls).toBe(1)

    expect((await post('/pay', '{"cart":2}', key)).status).toBe(422)
    expect((await post('/pay', '{"cart":1}')).status).toBe(422) // no key
    expect((await post('/pay', '{"cart":1}', { 'idempotency-key': 'short' })).status).toBe(422)
  })

  it('lets a client retry with the same key after a server error', async () => {
    const key = { 'idempotency-key': 'checkout-0002' }
    expect((await post('/pay', '{"boom":true}', key)).status).toBe(503)
    expect((await post('/pay', '{"boom":true}', key)).status).toBe(503)
    expect(calls).toBe(2)
  })

  it('accepts only correctly signed webhooks', async () => {
    const body = '{"id":"tr_1"}'
    const signature = createHmac('sha256', 'hook-secret').update(body).digest('hex')
    expect((await post('/hook', body, { 'x-signature': signature })).status).toBe(200)
    expect((await post('/hook', body, { 'x-signature': 'bad' })).status).toBe(401)
    expect((await post('/hook', `${body} `, { 'x-signature': signature })).status).toBe(401)
  })
})
