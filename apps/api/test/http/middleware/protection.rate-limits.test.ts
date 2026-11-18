import type { LoadedPlugins, PluginRoute } from '@shadestack/core/plugins'
import { createTeamAuth, createUserAuth, untrustedPluginOf } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { roleRuntime, testRuntime } from '../../testing/runtime.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError, resetUnavailableReports } from '../../../src/http/errors.ts'
import { rateLimit } from '../../../src/http/middleware/protection.ts'
import { createRedisPorts, type RedisPorts } from '../../../src/redis/driver.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'
import { postJson } from '../../testing/http.ts'

/** What reached the sign-in behind SHADE's limits (the stand-ins below). */
const reached = vi.hoisted((): string[] => [])

// The sign-in behind the limits, replaced by stand-ins that let every attempt through, as if its own limiter had been
// bypassed (GHSA-p6v2-xcpg-h6xw): SHADE alone must still refuse.
vi.mock('@shadestack/core/services', async (importOriginal) => {
  const core = await importOriginal<typeof import('@shadestack/core/services')>()
  const through = (what: string) => async () => void reached.push(what)
  return {
    ...core,
    // A password that always needs a code next: a success as far as the limit is concerned.
    signIn: vi.fn(async (_ctx: unknown, _auth: unknown, input: { email?: string }) => {
      reached.push(`login ${input.email ?? ''}`)
      return { value: { twoFactorRequired: true }, headers: new Headers() }
    }),
    handleTeamAuth: vi.fn(async (_auth: unknown, request: Request) => {
      reached.push(new URL(request.url).pathname)
      return Response.json({ ok: true })
    }),
    readUserSession: vi.fn(async () => {
      reached.push('/session')
      return { user: null, headers: new Headers() }
    }),
    signInUser: vi.fn(async () => {
      reached.push('/sign-in')
      return { user: { id: '00000000-0000-4000-8000-000000000000', name: 'Nobody', email: 'nobody@example.test' }, headers: new Headers() }
    }),
    signUpUser: vi.fn(through('/sign-up')),
    requestUserPasswordReset: vi.fn(through('/password-reset'))
  }
})

/*
 * Rate limits count in Redis (decision 0003 point 3; plugin platform design §7.1 item 13): every limit on the counters
 * port, under REDIS_PREFIX, so one instance's containers share each budget. Two runtimes on one Valkey (the test
 * Redis, a prefix of their own per case) stand for two containers; requests alternate between them. The limits, keys
 * and answers are as they were in Postgres: 429 with `Retry-After` until the clock's window ends, the same audit.
 * While Redis does not answer, a limited request is refused with 503, never let through uncounted (decision 0006
 * point 7). Sign-in and sign-up have their own file (auth-limits.test.ts); kv, the approval step and the sandbox's call
 * limit are tested where they are built.
 */

const SITE = 'https://www.example.test'

describe('rate limits on Valkey, shared by the containers of an instance', () => {
  let test: TestDatabase
  let redis: TestRedis

  beforeEach(async () => {
    test = await createTestDatabase()
    redis = testRedis()
    reached.length = 0
    await test.db.insert(tables.providerSettings).values({ name: 'user-accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await redis.close()
    await test.drop()
  })

  /** A container: the real app on the test database, with the given Redis; the sign-in's stand-ins let every attempt through. */
  function container(ports: RedisPorts = redis.connect()) {
    const runtime = testRuntime({}, { redis: ports })
    // Made on first use, as the runtime's are (core's auth-loader.ts); the calls above stand in for them.
    const auth = createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000' })
    const userAuth = createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE })
    Object.defineProperty(runtime, 'auth', { value: auth })
    Object.defineProperty(runtime, 'userAuth', { value: userAuth })
    return createApp(runtime)
  }
  type Api = ReturnType<typeof container>

  /** Every limited route of the user API that answers without an account, with its limit and window. */
  const LIMITS: { name: string, limit: number, windowMs: number, send: (api: Api, ip: string, i: number) => Response | Promise<Response> }[] = [
    {
      name: 'user.auth.read',
      limit: 120,
      windowMs: 60_000,
      send: (api, ip) => api.request('/api/v1/user/session', { headers: { 'origin': SITE, 'x-forwarded-for': ip } })
    },
    {
      name: 'user.account.confirm',
      limit: 10,
      windowMs: 60_000,
      send: (api, ip) => api.request('/api/v1/user/account/confirm', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip } })
    },
    {
      name: 'user.data',
      limit: 10,
      windowMs: 60 * 60_000,
      send: (api, ip) => api.request('/api/v1/user/account/data', { headers: { 'origin': SITE, 'x-forwarded-for': ip } })
    },
    {
      name: 'forms.submit',
      limit: 5,
      windowMs: 10 * 60_000,
      send: (api, ip) => api.request('/api/v1/user/forms/nothing/submit', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip } })
    },
    {
      name: 'errors.report',
      limit: 30,
      windowMs: 10 * 60_000,
      send: (api, ip, i) => api.request('/api/v1/user/errors', { method: 'POST', body: JSON.stringify({ id: `e${i}`, name: 'Error', message: 'Broken', path: '/' }), headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip } })
    },
    {
      name: 'payments.webhook',
      limit: 300,
      windowMs: 60_000,
      send: (api, ip) => api.request('/api/v1/user/payments/webhook', { method: 'POST', body: 'id=tr_none', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip } })
    }
  ]

  it.each(LIMITS)('still limits $name to $limit, counted across two containers', async ({ name, limit, windowMs, send }) => {
    // The clock stands still a second into an hour (every window here starts then), so a slow run never slides into the
    // next window, where the earlier requests weigh less and the last one would get through. Timers stay real.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 1000)
    const [one, two] = [container(), container()]
    const statuses: number[] = []
    for (let i = 0; i < limit; i++) statuses.push((await send(i % 2 ? one : two, '203.0.113.7', i)).status)
    expect(statuses).not.toContain(429)
    expect(statuses).not.toContain(503)
    const before = Date.now()
    const refused = await send(one, '203.0.113.7', limit)
    const after = Date.now()
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.', key: 'common.errors.rateLimited' } })
    // Retry-After: the seconds until the window, aligned to the clock, ends; the same as RateLimit-Reset.
    const end = (at: number) => (Math.floor(at / windowMs) + 1) * windowMs
    const retryAfter = Number(refused.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThanOrEqual(Math.ceil((end(before) - after) / 1000) - 1)
    expect(retryAfter).toBeLessThanOrEqual(Math.ceil((end(after) - before) / 1000))
    expect(refused.headers.get('ratelimit-reset')).toBe(String(retryAfter))
    expect(refused.headers.get('ratelimit-limit')).toBe(String(limit))
    expect(refused.headers.get('ratelimit-remaining')).toBe('0')
    // The other container refuses too, and another address keeps its own budget.
    expect((await send(two, '203.0.113.7', limit + 1)).status).toBe(429)
    expect((await send(two, '198.51.100.4', limit + 2)).status).not.toBe(429)
    // Under the instance's prefix, keyed by the limit's name and a hash of the address, never the address itself.
    const keys = await redis.keys()
    expect(keys.some(key => key.startsWith(`${redis.prefix}counter:${name}:`))).toBe(true)
    expect(keys.join(' ')).not.toContain('203.0.113.7')
  }, 60_000)

  it('keeps the counts apart per instance: another REDIS_PREFIX on the same Valkey has its own budgets', async () => {
    const other = testRedis()
    try {
      const mine = container()
      const theirs = container(other.connect())
      for (let i = 0; i < 10; i++) await mine.request('/api/v1/user/account/data', { headers: { 'origin': SITE, 'x-forwarded-for': '203.0.113.9' } })
      expect((await mine.request('/api/v1/user/account/data', { headers: { 'origin': SITE, 'x-forwarded-for': '203.0.113.9' } })).status).toBe(429)
      expect((await theirs.request('/api/v1/user/account/data', { headers: { 'origin': SITE, 'x-forwarded-for': '203.0.113.9' } })).status).not.toBe(429)
    } finally {
      await other.close()
    }
  })

  it('audits a refused burst once per window, across containers, and keeps every counter expiring', async () => {
    const [one, two] = [container(), container()]
    const confirm = (api: Api) => api.request('/api/v1/user/account/confirm', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': '203.0.113.11' } })
    for (let i = 0; i < 10; i++) await confirm(i % 2 ? one : two)
    for (let i = 0; i < 4; i++) expect((await confirm(i % 2 ? one : two)).status).toBe(429)
    const entries = await test.db.select().from(tables.auditLog)
    expect(entries).toMatchObject([{ action: 'protection.rate-limited', targetId: 'user.account.confirm', via: 'api', actorId: null }])
    // Nothing in Redis lives forever: each window's counter expires two windows after its first hit, at most; the
    // hour's count of API requests (decision 0002 point 17.5) after 3 hours, once the worker's snapshots have read it.
    const keys = await redis.keys()
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      const left = await redis.pttl(key)
      expect(left).toBeGreaterThan(0)
      expect(left, key).toBeLessThanOrEqual(key.includes('usage:requests:') ? 3 * 60 * 60_000 : 2 * 60_000)
    }
  })

  it('counts a token\'s budget once across containers (MCP\'s `token` key)', async () => {
    const app = (ports: RedisPorts) => new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', { db: test.db, redis: ports, config: { APP_SECRET: 'x'.repeat(32) } } as never)
        await next()
      })
      .onError(onError)
      .post('/mcp', rateLimit({ name: 'mcp', key: 'token', limit: 120, windowMs: 60_000 }), c => c.json({ ok: true }))
    const [one, two] = [app(redis.connect()), app(redis.connect())]
    const call = (api: Hono<AppEnv>, token: string) => api.request('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    for (let i = 0; i < 120; i++) expect((await call(i % 2 ? one : two, 'shade_mcp_a')).status).toBe(200)
    expect((await call(one, 'shade_mcp_a')).status).toBe(429)
    expect((await call(two, 'shade_mcp_b')).status).toBe(200)
  }, 60_000)

  it('still limits a plugin route to what it declares, trusted or untrusted, across two containers', async () => {
    const trusted: Record<string, PluginRoute> = {
      'POST /probe/book': { method: 'POST', path: '/book', auth: 'public', rateLimit: { limit: 3, windowMs: 60_000, key: 'ip' }, handler: async () => ({ ok: true }) }
    }
    // An untrusted plugin's declared limit, as the sandbox's wrapper gives it to the dispatcher: always per address.
    const sandboxed = untrustedPluginOf({
      name: 'sandboxed',
      version: '1.0.0',
      createdAt: new Date(),
      manifest: {
        format: 1,
        formatVersion: 2,
        name: 'sandboxed',
        version: '1.0.0',
        description: 'Test only',
        capabilities: { http: {} },
        routes: [{ method: 'GET', path: '/count', auth: 'public', rateLimit: { limit: 2, windowMs: 60_000 } }],
        adminPages: [],
        code: 'export default {}'
      } as never
    }, { route: async () => Response.json({ count: 1 }), event: async () => {}, health: async () => ({ ok: true }), schedule: async () => {} })
    const routes = new Map<string, { plugin: string, route: PluginRoute }>([
      ...Object.entries(trusted).map(([key, route]) => [key, { plugin: 'probe', route }] as const),
      ...sandboxed.server!.routes.map(route => [`${route.method} /sandboxed${route.path}`, { plugin: 'sandboxed', route }] as const)
    ])
    const withPlugins = () => {
      const runtime = roleRuntime('public', { redis: redis.connect() })
      const loaded = { plugins: [], schedules: [], routes }
      return createApp(Object.assign(runtime, { db: test.db, plugins: async () => loaded as unknown as LoadedPlugins }))
    }
    const [one, two] = [withPlugins(), withPlugins()]
    const book = (api: Api, ip = '203.0.113.30') => api.request('/api/v1/user/probe/book', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip } })
    for (let i = 0; i < 3; i++) expect((await book(i % 2 ? one : two)).status).toBe(200)
    const refused = await book(one)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
    expect((await book(two, '198.51.100.30')).status).toBe(200)

    const count = (api: Api) => api.request('/api/v1/user/sandboxed/count', { headers: { 'x-forwarded-for': '203.0.113.31' } })
    expect((await count(one)).status).toBe(200)
    expect((await count(two)).status).toBe(200)
    expect((await count(one)).status).toBe(429)
    expect((await count(two)).status).toBe(429)
  })

  describe('while Redis does not answer (fails closed)', () => {
    /** A container whose Redis is gone: the real driver, at an address nothing listens on. */
    let down: RedisPorts
    beforeEach(() => {
      down = createRedisPorts('redis://:test@127.0.0.1:1', { prefix: `${redis.prefix}down:` })
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(async () => {
      await down.close()
    })

    it('refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log', async () => {
      resetUnavailableReports()
      const api = container(down)
      const team = await postJson(api, '/api/auth/login', { email: 'ann@example.test', password: 'a password' }, { 'x-forwarded-for': '203.0.113.20' })
      expect(team.status).toBe(503)
      expect(await team.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'Requests cannot be counted just now. Try again shortly.' } })
      expect(team.headers.get('retry-after')).toBe('5')
      const user = await postJson(api, '/api/v1/user/sign-in', { email: 'nobody@example.test', password: 'not-the-password' }, { 'origin': SITE, 'x-forwarded-for': '203.0.113.20' })
      expect(user.status).toBe(503)
      expect(reached).toEqual([])
      // The instance's admins see it: the first 503 of a few seconds goes to the error log (decision 0019).
      await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'api', message: 'Requests cannot be counted just now. Try again shortly.', path: '/api/auth/login' })])))
    })

    it('refuses every other limited route with 503 too, quickly once the connection is known to be down', async () => {
      const api = container(down)
      // The first count waits for the driver's reconnection attempts; after that, a count fails at once.
      expect((await LIMITS[0]!.send(api, '203.0.113.21', 0)).status).toBe(503)
      for (const { send } of LIMITS) {
        const started = Date.now()
        const answer = await send(api, '203.0.113.21', 0)
        expect(answer.status).toBe(503)
        expect(Date.now() - started).toBeLessThan(1000)
      }
      // Nothing was counted anywhere, so nothing was let through either.
      expect(await redis.keys()).toEqual([])
    })
  })
})
