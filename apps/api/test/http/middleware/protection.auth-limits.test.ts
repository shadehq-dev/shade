import { createTeamAuth, createAccountAuth } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { testRedis, type TestRedis } from '../../testing/redis.ts'
import { postJson } from '../../testing/http.ts'
import { testRuntime } from '../../testing/runtime.ts'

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
    readAccountSession: vi.fn(async () => {
      reached.push('/session')
      return { account: null, headers: new Headers() }
    }),
    signInAccount: vi.fn(async () => {
      reached.push('/sign-in')
      return { account: { id: '00000000-0000-4000-8000-000000000000', name: 'Nobody', email: 'nobody@example.test' }, headers: new Headers() }
    }),
    signUpAccount: vi.fn(through('/sign-up')),
    requestAccountPasswordReset: vi.fn(through('/password-reset'))
  }
})

/*
 * SHADE's own limits stay in front of Better Auth's (decision 0010): signing in and signing up are counted by SHADE's
 * limiter on Redis (here the test Valkey, a prefix of its own per case) before Better Auth sees the request, per
 * address, with an IPv6 /64 as one address and an IPv4-mapped IPv6 address as the IPv4 address it carries. The sign-in
 * is replaced here by stand-ins that let every attempt through (above).
 */

const SITE = 'https://www.example.test'

describe('SHADE’s limits in front of Better Auth', () => {
  let test: TestDatabase
  /** The instance's Redis: every app a case makes counts on it, as an instance's containers do. */
  let redis: TestRedis

  beforeEach(async () => {
    test = await createTestDatabase()
    redis = testRedis()
    reached.length = 0
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await redis.close()
    await test.drop()
  })

  /** The real app on the test database, with the sign-in's stand-ins letting every attempt through. */
  function app() {
    const runtime = testRuntime({}, { redis: redis.connect() })
    // Made on first use, as the runtime's are (core's auth-loader.ts); the calls above stand in for them.
    const auth = createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000' })
    const accountAuth = createAccountAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE })
    Object.defineProperty(runtime, 'auth', { value: auth })
    Object.defineProperty(runtime, 'accountAuth', { value: accountAuth })
    return createApp(runtime)
  }
  type Api = ReturnType<typeof app>

  const editorLogin = async (api: Api, ip: string, email: string) => postJson(api, '/api/auth/login', { email, password: 'a wrong password' }, { 'x-forwarded-for': ip })
  /** Another account each time, so only the per-address budget is at stake (the per-account ones are tested below). */
  let account = 0
  const accountPost = async (api: Api, path: string, ip: string) => postJson(api, `/api/v1/account${path}`, { email: `nobody-${++account}@example.test`, password: 'not-the-password', name: 'Nobody' }, { 'origin': SITE, 'x-forwarded-for': ip })
  const editorPost = async (api: Api, path: string, ip: string) => postJson(api, `/api/auth${path}`, '{}', { 'x-forwarded-for': ip })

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

  for (const [what, path] of [['signing in', '/sign-in'], ['signing up', '/sign-up']] as const) {
    describe(`a visitor ${what}`, () => {
      it('is limited per IPv4 address', async () => {
        const api = app()
        await expectLimited(ip => accountPost(api, path, ip), Array(10).fill('203.0.113.7'), '203.0.113.7', '198.51.100.7')
      })

      it('is limited per IPv6 /64: a fresh address in the same network gets no new budget', async () => {
        const api = app()
        await expectLimited(ip => accountPost(api, path, ip), sameNetwork('2001:db8:a:b'), '2001:db8:a:b::abcd', '2001:db8:a:c::1')
      })

      it('counts an IPv4-mapped IPv6 address as its IPv4 address', async () => {
        const api = app()
        const addresses = [...Array(5).fill('::ffff:198.51.100.30'), ...Array(5).fill('198.51.100.30')]
        await expectLimited(ip => accountPost(api, path, ip), addresses, '::ffff:c633:641e', '198.51.100.31')
      })

      it('gets no budget of its own from another spelling of the path', async () => {
        const api = app()
        for (let i = 0; i < 10; i++) expect((await accountPost(api, path, '203.0.113.50')).status).toBe(200)
        const before = reached.length
        for (const spelling of [`/${path}`, path.toUpperCase(), `${path}/`, `${path}//`]) {
          expect((await accountPost(api, spelling, '203.0.113.50')).status, spelling).not.toBe(200)
        }
        expect(reached.length).toBe(before)
      })
    })
  }

  describe('per user account, however many networks ask (decision 0010)', () => {
    /** A fresh /64 for every attempt: the per-address budget never runs out (a /48 holds 65,536 of them). */
    let network = 0
    const fresh = () => `2001:db8:${(++network).toString(16)}:${network.toString(16)}::1`
    const accountFor = (api: Api, path: string, email: string, ip = fresh()) => postJson(api, `/api/v1/account${path}`, { email, password: 'not-the-password', name: 'Nobody', back: `${SITE}/account` }, { 'origin': SITE, 'x-forwarded-for': ip })

    it('limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in', async () => {
      const api = app()
      for (let i = 0; i < 20; i++) expect((await accountFor(api, '/sign-in', 'ann@example.test')).status).toBe(200)
      const before = reached.length
      // The same address in another spelling is the same account.
      const refused = await accountFor(api, '/sign-in', ' ANN@example.test ')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('ratelimit-limit')).toBe('20')
      expect(reached.length, 'a refused attempt never reaches Better Auth').toBe(before)
      expect((await accountFor(api, '/sign-in', 'bob@example.test')).status).toBe(200)
    })

    it('sends one inbox 3 sign-up emails an hour; other inboxes still get theirs', async () => {
      const api = app()
      for (let i = 0; i < 3; i++) expect((await accountFor(api, '/sign-up', 'cas@example.test')).status).toBe(200)
      const before = reached.length
      const refused = await accountFor(api, '/sign-up', 'cas@example.test')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('ratelimit-limit')).toBe('3')
      expect(reached.length).toBe(before)
      expect((await accountFor(api, '/sign-up', 'dee@example.test')).status).toBe(200)
    })

    it('gives reset emails a budget of their own, so sign-up requests never keep the owner from a reset', async () => {
      const api = app()
      // Someone uses up the inbox's sign-up budget, without signing in.
      for (let i = 0; i < 3; i++) expect((await accountFor(api, '/sign-up', 'eva@example.test')).status).toBe(200)
      expect((await accountFor(api, '/sign-up', 'eva@example.test')).status).toBe(429)
      // The owner still gets a reset link: 3 an hour, then that budget is spent too.
      for (let i = 0; i < 3; i++) expect((await accountFor(api, '/password-reset', 'eva@example.test')).status).toBe(200)
      const before = reached.length
      const refused = await accountFor(api, '/password-reset', 'eva@example.test')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('ratelimit-limit')).toBe('3')
      expect(reached.length).toBe(before)
      // Another inbox still gets its reset link.
      expect((await accountFor(api, '/password-reset', 'fay@example.test')).status).toBe(200)
    })

    it('refuses these actions without an address, before Better Auth sees them', async () => {
      const api = app()
      for (const body of ['{}', '{"email":42}', '{"email":"not an address"}', 'not json']) {
        const refused = await api.request('/api/v1/account/sign-in', { method: 'POST', body, headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': fresh() } })
        expect(refused.status, body).toBe(422)
      }
      expect(reached).toEqual([])
    })
  })

  it('gives signing in and signing up a budget each, so one never locks the other', async () => {
    const api = app()
    for (let i = 0; i < 10; i++) await accountPost(api, '/sign-up', '203.0.113.60')
    expect((await accountPost(api, '/sign-up', '203.0.113.60')).status).toBe(429)
    expect((await accountPost(api, '/sign-in', '203.0.113.60')).status).toBe(200)
  })
})
