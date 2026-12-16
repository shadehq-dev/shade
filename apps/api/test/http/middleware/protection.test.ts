import { createHmac } from 'node:crypto'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { sql } from 'drizzle-orm'
import * as tables from '@shadestack/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import { applyWebhook, rateLimit, withDelivery, withIdempotency } from '../../../src/http/middleware/protection.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'
import { captureLog } from '../../testing/log.ts'

const STANDARD_SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
const STANDARD_PREVIOUS = 'whsec_bmV3IHNlY3JldCBvZiB0aGUgcHJvdmlkZXI='

/** A Standard Webhooks request's headers, signed as the specification says. */
function webhookHeaders(secret: string, id: string, body: string, now: number): Record<string, string> {
  const timestamp = Math.floor(now / 1000)
  const signature = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')
  return { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${signature}` }
}

describe('request protection', () => {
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
    vi.useRealTimers()
    await redis.close()
    await test.drop()
  })

  /** What the app reported to the error log. */
  let reported: unknown[] = []

  /** A small app with the runtime pieces protection uses (database, Redis, APP_SECRET). */
  function app() {
    reported = []
    const runtime = { db: test.db, redis: ports, config: { APP_SECRET: 'x'.repeat(32) }, reportError: async (error: unknown) => void reported.push(error) } as unknown as Runtime
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .onError(onError)
      .post('/limited', rateLimit({ name: 'test', key: 'ip', limit: 2, windowMs: 60_000 }), c => c.json({ ok: true }))
      .post('/audited', rateLimit({ name: 'audited', key: 'ip', limit: 2, windowMs: 60_000, audit: 'api' }), c => c.json({ ok: true }))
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
        const deliveryId = await applyWebhook(c, raw, 'hook', { scheme: 'hmac', header: 'x-signature', deliveryIdHeader: 'x-delivery' }, ['hook-secret'])
        return withDelivery(c, deliveryId, 'hook', raw, async () => {
          calls++
          if (raw.includes('boom')) return c.json({ error: 'down' }, 503)
          return c.json({ handled: calls })
        })
      })
      .post('/standard', async (c) => {
        const raw = await c.req.text()
        const deliveryId = await applyWebhook(c, raw, 'standard', { scheme: 'standard' }, [STANDARD_SECRET, STANDARD_PREVIOUS])
        return withDelivery(c, deliveryId, 'standard', raw, async () => c.json({ handled: ++calls }))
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

  it('audits refusals once per client and window, also while the attack goes on into later windows', async () => {
    // Only Date: Valkey's expiry and the request's own timers run on.
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Math.ceil(Date.now() / 60_000) * 60_000 + 1_000
    vi.setSystemTime(start)
    const audited = async () => (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'protection.rate-limited')
    for (let i = 0; i < 2; i++) expect((await post('/audited', '{}')).status).toBe(200)
    for (let i = 0; i < 4; i++) expect((await post('/audited', '{}')).status).toBe(429)
    expect(await audited()).toHaveLength(1)
    // The next windows: the refusals go on (last window's count carries over), and each window gets its entry.
    for (const window of [1, 2]) {
      vi.setSystemTime(start + window * 60_000)
      for (let i = 0; i < 3; i++) expect((await post('/audited', '{}')).status).toBe(429)
      expect(await audited()).toHaveLength(1 + window)
    }
  })

  it('still answers 429 when the refusal cannot be audited, and the log says why', async () => {
    for (let i = 0; i < 2; i++) await post('/audited', '{}')
    await test.owner.execute(sql`drop table audit_log cascade`)
    const { lines, restore } = captureLog()
    try {
      const refused = await post('/audited', '{}')
      expect(refused.status).toBe(429)
      expect(await refused.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
      expect(lines.filter(line => String(line.msg).includes('immediate subscriber failed'))).not.toHaveLength(0)
    } finally {
      restore()
    }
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
    const refused = await post('/hook', body, { 'x-signature': 'bad' })
    expect(refused.status).toBe(401)
    expect(await refused.json()).toMatchObject({ error: { code: 'UNAUTHORIZED', message: 'Invalid signature' } })
    expect((await post('/hook', `${body} `, { 'x-signature': signature })).status).toBe(401)
  })

  it('runs a delivery once: its retry gets the first answer, a failed one runs again (decision 0002 point 9.9)', async () => {
    const sign = (body: string) => createHmac('sha256', 'hook-secret').update(body).digest('hex')
    const first = await post('/hook', '{"a":1}', { 'x-signature': sign('{"a":1}'), 'x-delivery': 'd-1' })
    expect(await first.json()).toEqual({ handled: 1 })
    const again = await post('/hook', '{"a":1}', { 'x-signature': sign('{"a":1}'), 'x-delivery': 'd-1' })
    expect(again.status).toBe(200)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await again.json()).toEqual({ handled: 1 })
    expect(calls).toBe(1)
    // Another delivery runs; one that failed frees its id for the provider's retry.
    expect(await (await post('/hook', '{"a":1}', { 'x-signature': sign('{"a":1}'), 'x-delivery': 'd-2' })).json()).toEqual({ handled: 2 })
    expect((await post('/hook', '{"boom":1}', { 'x-signature': sign('{"boom":1}'), 'x-delivery': 'd-3' })).status).toBe(503)
    expect((await post('/hook', '{"boom":1}', { 'x-signature': sign('{"boom":1}'), 'x-delivery': 'd-3' })).status).toBe(503)
    expect(calls).toBe(4)
    // Without a delivery id every call runs.
    await post('/hook', '{"a":1}', { 'x-signature': sign('{"a":1}') })
    await post('/hook', '{"a":1}', { 'x-signature': sign('{"a":1}') })
    expect(calls).toBe(6)
  })

  it('refuses a captured Standard Webhooks request sent again: as a duplicate inside the window, as stale after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const body = '{"type":"invoice.paid"}'
    const headers = webhookHeaders(STANDARD_SECRET, 'msg_1', body, Date.now())
    expect(await (await post('/standard', body, headers)).json()).toEqual({ handled: 1 })
    expect((await post('/standard', body, headers)).headers.get('idempotent-replayed')).toBe('true')
    vi.setSystemTime(Date.now() + 6 * 60_000)
    expect((await post('/standard', body, headers)).status).toBe(401)
    // Signed with the previous secret while the provider rotates: accepted.
    expect(await (await post('/standard', body, webhookHeaders(STANDARD_PREVIOUS, 'msg_2', body, Date.now()))).json()).toEqual({ handled: 2 })
    expect(calls).toBe(2)
  })

  it('audits refused webhook calls once a minute per route, with why, and still refuses when it cannot audit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Math.ceil(Date.now() / 60_000) * 60_000 + 1_000)
    const audited = async () => (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'protection.webhook-refused')
    const body = '{"a":1}'
    for (let i = 0; i < 3; i++) expect((await post('/standard', body, { 'webhook-id': 'm', 'webhook-timestamp': '1', 'webhook-signature': 'v1,AAAA' })).status).toBe(401)
    expect((await post('/hook', body, { 'x-signature': 'bad' })).status).toBe(401)
    expect((await audited()).map(entry => [entry.targetId, entry.meta])).toEqual([['standard', { reason: 'stale' }], ['hook', { reason: 'bad-signature' }]])
    vi.setSystemTime(Date.now() + 60_000)
    await post('/hook', body, {})
    expect((await audited()).map(entry => entry.meta)).toContainEqual({ reason: 'no-signature' })
    await test.owner.execute(sql`drop table audit_log cascade`)
    vi.setSystemTime(Date.now() + 60_000)
    const { lines, restore } = captureLog()
    try {
      expect((await post('/hook', body, { 'x-signature': 'bad' })).status).toBe(401)
      expect(lines.filter(line => String(line.msg).includes('immediate subscriber failed'))).not.toHaveLength(0)
    } finally {
      restore()
    }
  })
})
