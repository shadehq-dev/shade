import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { routes } from '../../../src/http/router.ts'
import * as auth from '../../../src/http/controllers/auth.ts'

/** The sign-in routes as routes/api.ts registers them, without the session and same-origin middleware. */
function signInRoutes(app: Hono<AppEnv>) {
  routes(app, { prefix: '/api' })
    .post('/auth/login', auth.login)
    .post('/auth/two-factor', auth.twoFactor)
    .on(['GET', 'POST'], '/auth/*', auth.betterAuth)
}

describe.skipIf(!TEST_DATABASE_URL)('passkey sign-in', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let handled: number

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each case.
    redis = memoryRedis()
    handled = 0
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The auth routes with a stand-in for Better Auth's handler, which counts what reaches it. */
  function app(session: unknown = null) {
    const auth = { handler: async () => (handled++, Response.json({ ok: true })), api: { getSession: async () => session } }
    const runtime = { db: test.db, config: { APP_SECRET: 'x'.repeat(32) }, auth, redis } as unknown as Runtime
    const api = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .onError(onError)
    signInRoutes(api)
    return api
  }

  const post = (api: Hono<AppEnv>, path: string, ip = '203.0.113.7') =>
    api.request(`/api/auth${path}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip } })

  it('rate limits signing in with a passkey like signing in with a password', async () => {
    const api = app()
    for (let i = 0; i < 10; i++) expect((await post(api, '/passkey/verify-authentication')).status).toBe(200)
    const blocked = await post(api, '/passkey/verify-authentication')
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect((await post(api, '/passkey/verify-authentication/')).status).toBe(429)
    expect(handled).toBe(10)

    // Another IP, and the options step, have their own budgets.
    expect((await post(api, '/passkey/verify-authentication', '198.51.100.1')).status).toBe(200)
    expect((await post(api, '/passkey/generate-authenticate-options')).status).toBe(200)
  })

  it('starts adding a passkey only after the password gave this session leave (review F2)', async () => {
    const api = app({ session: { id: 'session-1' }, user: { id: '00000000-0000-0000-0000-000000000001' } })
    const refused = await post(api, '/passkey/generate-register-options')
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
    expect((await post(api, '//Passkey/Generate-Register-Options/')).status).toBe(403)
    expect(handled).toBe(0)
  })

  it('does not count the passkey endpoints that need a session', async () => {
    const api = app()
    for (let i = 0; i < 12; i++) expect((await post(api, '/passkey/list-user-passkeys')).status).toBe(200)
    expect(handled).toBe(12)
  })
})

describe.skipIf(!TEST_DATABASE_URL)('password and code sign-in', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let tried: string[]

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each case.
    redis = memoryRedis()
    tried = []
  })
  afterEach(async () => {
    await test.drop()
  })

  /**
   * The auth routes with a Better Auth stand-in that records the attempts: a password always needs a code next, and
   * no code is ever right.
   */
  function app() {
    const answer = (what: string, response: unknown) => async () => {
      tried.push(what)
      return { response, headers: new Headers() }
    }
    const auth = { api: { signInEmail: answer('password', { twoFactorRedirect: true }), verifyTOTP: answer('code', {}), verifyBackupCode: answer('backup', {}) } }
    const runtime = { db: test.db, config: { APP_SECRET: 'x'.repeat(32) }, auth, redis } as unknown as Runtime
    const api = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        c.set('ctx', { db: test.db, actor: null, via: 'admin' } as never)
        await next()
      })
      .onError(onError)
    signInRoutes(api)
    return api
  }

  const post = (api: Hono<AppEnv>, path: string, body: unknown, ip = '203.0.113.7') =>
    api.request(`/api/auth${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip } })

  it('allows ten password attempts per IP in fifteen minutes, then refuses without trying the password', async () => {
    const api = app()
    const login = { email: 'ann@example.com', password: 'wrong-password' }
    for (let i = 0; i < 10; i++) expect((await post(api, '/login', login)).status).toBe(200)
    const blocked = await post(api, '/login', login)
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect(tried).toHaveLength(10)
    expect((await post(api, '/login', login, '198.51.100.1')).status).toBe(200)
  })

  it('limits the code step on its own budget, backup codes included', async () => {
    const api = app()
    for (let i = 0; i < 5; i++) expect((await post(api, '/two-factor', { code: '000000' })).status).toBe(401)
    for (let i = 0; i < 5; i++) expect((await post(api, '/two-factor', { code: 'abcde-fghij', backup: true })).status).toBe(401)
    expect((await post(api, '/two-factor', { code: '000000' })).status).toBe(429)
    expect(tried.filter(what => what !== 'password')).toHaveLength(10)
    // Passwords have their own budget.
    expect((await post(api, '/login', { email: 'ann@example.com', password: 'wrong-password' })).status).toBe(200)
  })
})
