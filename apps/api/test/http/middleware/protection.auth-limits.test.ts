import { createTeamAuth, createUserAuth } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import { loadConfig } from '../../../src/config'
import { testRedis, type TestRedis } from '../../testing/redis'

/*
 * SHADE's own limits stay in front of Better Auth's (decision 0006): signing in and signing up are counted by SHADE's
 * limiter on Redis (here the test Valkey, a prefix of its own per case) before Better Auth sees the request, per
 * address, with an IPv6 /64 as one address and an IPv4-mapped IPv6 address as the IPv4 address it carries. Better Auth is replaced here by a stand-in that lets every
 * attempt through, as if its own limiter had been bypassed (GHSA-p6v2-xcpg-h6xw): SHADE alone must still refuse.
 */

const SITE = 'https://www.example.test'

describe.skipIf(!TEST_DATABASE_URL)('SHADE’s limits in front of Better Auth', () => {
  let test: TestDatabase
  /** Requests that reached Better Auth. */
  let reached: string[]
  /** The instance's Redis: every app a case makes counts on it, as an instance's containers do. */
  let redis: TestRedis

  beforeEach(async () => {
    test = await createTestDatabase()
    redis = testRedis()
    reached = []
    await test.db.insert(tables.capabilitySettings).values({ name: 'user-accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await redis.close()
    await test.drop()
  })

  /** The real app on the test database, with both Better Auth instances letting every attempt through. */
  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }), { redis: redis.connect() })
    // Made on first use, as the runtime's are (core's auth-loader.ts).
    const auth = createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000' }).then((auth) => {
      // A password that always needs a code next: a success as far as the limit is concerned.
      vi.spyOn(auth.api, 'signInEmail').mockImplementation((async ({ body }: { body: { email: string } }) => {
        reached.push(`login ${body.email}`)
        return { response: { twoFactorRedirect: true }, headers: new Headers() }
      }) as never)
      vi.spyOn(auth, 'handler').mockImplementation(async (request: Request) => {
        reached.push(new URL(request.url).pathname)
        return Response.json({ ok: true })
      })
      return auth
    })
    const userAuth = createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: async () => {} }).then((userAuth) => {
      vi.spyOn(userAuth, 'handler').mockImplementation(async (request: Request) => {
        reached.push(new URL(request.url).pathname)
        return Response.json({ ok: true })
      })
      return userAuth
    })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE })
    Object.defineProperty(runtime, 'auth', { value: auth })
    Object.defineProperty(runtime, 'userAuth', { value: userAuth })
    return createApp(runtime)
  }
  type Api = ReturnType<typeof app>

  const editorLogin = async (api: Api, ip: string, email: string) => api.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'a wrong password' }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }
  })
  /** Another account each time, so only the per-address budget is at stake (the per-account ones are tested below). */
  let account = 0
  const userPost = async (api: Api, path: string, ip: string) => api.request(`/api/v1/user/auth${path}`, {
    method: 'POST',
    body: JSON.stringify({ email: `nobody-${++account}@example.test`, password: 'not-the-password', name: 'Nobody' }),
    headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip }
  })
  const editorPost = async (api: Api, path: string, ip: string) => api.request(`/api/auth${path}`, {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }
  })

  /** Ten different IPv6 addresses inside one /64. */
  const sameNetwork = (prefix: string) => Array.from({ length: 10 }, (_, i) => `${prefix}:${(i * 4099 + 1).toString(16)}:0:${i}:1`)

  /**
   * Ten attempts from the given addresses are let through, the eleventh from `last` is refused with SHADE's 429
   * without reaching Better Auth, and an address of another network still gets in.
   */
  async function expectLimited(send: (ip: string) => Promise<Response>, addresses: string[], last: string, other: string) {
    for (const ip of addresses) expect((await send(ip)).status, ip).toBe(200)
    const before = reached.length
    const refused = await send(last)
    expect(refused.status, last).toBe(429)
    expect(await refused.json()).toEqual({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.', key: 'common.errors.rateLimited' } })
    expect(refused.headers.get('ratelimit-limit')).toBe('10')
    expect(refused.headers.get('retry-after')).toBeTruthy()
    expect(reached.length, 'a refused attempt never reaches Better Auth').toBe(before)
    expect((await send(other)).status, other).toBe(200)
  }

  describe('an editor signing in with a password', () => {
    it('is limited per IPv4 address', async () => {
      const api = app()
      await expectLimited(ip => editorLogin(api, ip, 'ann@example.com'), Array(10).fill('203.0.113.7'), '203.0.113.7', '198.51.100.7')
    })

    it('is limited per IPv6 /64: a fresh address in the same network gets no new budget', async () => {
      const api = app()
      await expectLimited(ip => editorLogin(api, ip, 'bob@example.com'), sameNetwork('2001:db8:5:6'), '2001:db8:5:6:ffff:ffff:ffff:fffe', '2001:db8:5:7::1')
    })

    it('counts an IPv4-mapped IPv6 address as its IPv4 address', async () => {
      const api = app()
      const addresses = [...Array(5).fill('203.0.113.20'), ...Array(5).fill('::ffff:203.0.113.20')]
      await expectLimited(ip => editorLogin(api, ip, 'cas@example.com'), addresses, '::ffff:cb00:7114', '203.0.113.21')
    })
  })

  it('holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)', async () => {
    const api = app()
    const statuses = await Promise.all(Array.from({ length: 25 }, (_, i) => editorLogin(api, `2001:db8:44:1::${i + 1}`, 'dee@example.com').then(res => res.status)))
    expect(statuses.filter(status => status === 200)).toHaveLength(10)
    expect(statuses.filter(status => status === 429)).toHaveLength(15)
    expect(reached).toHaveLength(10)
  })

  describe('an editor signing in with a passkey', () => {
    it('is counted however the path is spelled', async () => {
      const api = app()
      const spellings = ['/passkey/verify-authentication', '/passkey//verify-authentication', '/PASSKEY/verify-authentication/', '//passkey/verify-authentication']
      for (let i = 0; i < 10; i++) await editorPost(api, spellings[0]!, '2001:db8:9:9::1')
      const before = reached.length
      for (const path of spellings) expect((await editorPost(api, path, `2001:db8:9:9::${path.length}`)).status, path).not.toBe(200)
      expect(reached.length).toBe(before)
    })
  })

  for (const [what, path] of [['signing in', '/sign-in/email'], ['signing up', '/sign-up/email']] as const) {
    describe(`a visitor ${what}`, () => {
      it('is limited per IPv4 address', async () => {
        const api = app()
        await expectLimited(ip => userPost(api, path, ip), Array(10).fill('203.0.113.7'), '203.0.113.7', '198.51.100.7')
      })

      it('is limited per IPv6 /64: a fresh address in the same network gets no new budget', async () => {
        const api = app()
        await expectLimited(ip => userPost(api, path, ip), sameNetwork('2001:db8:a:b'), '2001:db8:a:b::abcd', '2001:db8:a:c::1')
      })

      it('counts an IPv4-mapped IPv6 address as its IPv4 address', async () => {
        const api = app()
        const addresses = [...Array(5).fill('::ffff:198.51.100.30'), ...Array(5).fill('198.51.100.30')]
        await expectLimited(ip => userPost(api, path, ip), addresses, '::ffff:c633:641e', '198.51.100.31')
      })

      it('gets no budget of its own from another spelling of the path', async () => {
        const api = app()
        for (let i = 0; i < 10; i++) expect((await userPost(api, path, '203.0.113.50')).status).toBe(200)
        const before = reached.length
        const [, action, method] = path.split('/')
        for (const spelling of [`/${action}//${method}`, `//${action}/${method}`, `/${action!.toUpperCase()}/${method}`, `${path}/`]) {
          expect((await userPost(api, spelling, '203.0.113.50')).status, spelling).not.toBe(200)
        }
        expect(reached.length).toBe(before)
      })
    })
  }

  describe('per user account, however many networks ask (decision 0006)', () => {
    /** A fresh /64 for every attempt: the per-address budget never runs out (a /48 holds 65,536 of them). */
    let network = 0
    const fresh = () => `2001:db8:${(++network).toString(16)}:${network.toString(16)}::1`
    const userFor = (api: Api, path: string, email: string, ip = fresh()) => api.request(`/api/v1/user/auth${path}`, {
      method: 'POST',
      body: JSON.stringify({ email, password: 'not-the-password', name: 'Nobody', redirectTo: `${SITE}/account` }),
      headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip }
    })

    it('limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in', async () => {
      const api = app()
      for (let i = 0; i < 20; i++) expect((await userFor(api, '/sign-in/email', 'ann@example.test')).status).toBe(200)
      const before = reached.length
      // The same address in another spelling is the same account.
      const refused = await userFor(api, '/sign-in/email', ' ANN@example.test ')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('ratelimit-limit')).toBe('20')
      expect(reached.length, 'a refused attempt never reaches Better Auth').toBe(before)
      expect((await userFor(api, '/sign-in/email', 'bob@example.test')).status).toBe(200)
    })

    it('sends one inbox 3 sign-up and confirmation emails an hour together; other inboxes still get theirs', async () => {
      const api = app()
      expect((await userFor(api, '/sign-up/email', 'cas@example.test')).status).toBe(200)
      expect((await userFor(api, '/send-verification-email', 'cas@example.test')).status).toBe(200)
      expect((await userFor(api, '/sign-up/email', 'cas@example.test')).status).toBe(200)
      const before = reached.length
      for (const path of ['/send-verification-email', '/sign-up/email']) {
        const refused = await userFor(api, path, 'cas@example.test')
        expect(refused.status, path).toBe(429)
        expect(refused.headers.get('ratelimit-limit')).toBe('3')
      }
      expect(reached.length).toBe(before)
      expect((await userFor(api, '/sign-up/email', 'dee@example.test')).status).toBe(200)
    })

    it('gives reset emails a budget of their own, so sign-up and resend requests never keep the owner from a reset', async () => {
      const api = app()
      // Someone uses up the inbox's sign-up and confirmation budget, without signing in.
      for (const path of ['/sign-up/email', '/send-verification-email', '/sign-up/email']) expect((await userFor(api, path, 'eva@example.test')).status, path).toBe(200)
      expect((await userFor(api, '/send-verification-email', 'eva@example.test')).status).toBe(429)
      // The owner still gets a reset link: 3 an hour, then that budget is spent too.
      for (let i = 0; i < 3; i++) expect((await userFor(api, '/request-password-reset', 'eva@example.test')).status).toBe(200)
      const before = reached.length
      const refused = await userFor(api, '/request-password-reset', 'eva@example.test')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('ratelimit-limit')).toBe('3')
      expect(reached.length).toBe(before)
      // Another inbox still gets its reset link.
      expect((await userFor(api, '/request-password-reset', 'fay@example.test')).status).toBe(200)
    })

    it('refuses these actions without an address, before Better Auth sees them', async () => {
      const api = app()
      for (const body of ['{}', '{"email":42}', '{"email":"not an address"}', 'not json']) {
        const refused = await api.request('/api/v1/user/auth/sign-in/email', { method: 'POST', body, headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': fresh() } })
        expect(refused.status, body).toBe(422)
      }
      expect(reached).toEqual([])
    })
  })

  it('gives signing in and signing up a budget each, so one never locks the other', async () => {
    const api = app()
    for (let i = 0; i < 10; i++) await userPost(api, '/sign-up/email', '203.0.113.60')
    expect((await userPost(api, '/sign-up/email', '203.0.113.60')).status).toBe(429)
    expect((await userPost(api, '/sign-in/email', '203.0.113.60')).status).toBe(200)
  })
})
