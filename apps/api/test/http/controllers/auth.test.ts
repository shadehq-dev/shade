import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppEnv } from '../../../src/http/env.ts'
import { onError } from '../../../src/http/errors.ts'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { postJson } from '../../testing/http.ts'
import { routes } from '../../../src/http/router.ts'
import * as auth from '../../../src/http/controllers/auth.ts'

/**
 * What reached the team's sign-in behind the routes: its stand-ins below record the attempts. A password always needs
 * a code next, no code is ever right, and the session is `session`.
 */
const stand = vi.hoisted(() => ({ handled: 0, tried: [] as string[], session: null as { id: string, memberId: string } | null }))

// The team's sign-in (core's auth-loader.ts, as the API and core's team part import it), with stand-ins for the calls
// the sign-in routes make.
vi.mock('../../../../../shade/modules/team/team/server/auth-loader.ts', async (importOriginal) => {
  const loader = await importOriginal<typeof import('../../../../../shade/modules/team/team/server/auth-loader.ts')>()
  return {
    ...loader,
    readTeamSession: vi.fn(async () => ({ session: stand.session, headers: new Headers() })),
    handleTeamAuth: vi.fn(async () => (stand.handled++, Response.json({ ok: true }))),
    signInTeamMember: vi.fn(async () => (stand.tried.push('password'), { memberId: null, headers: new Headers() })),
    checkTeamCode: vi.fn(async (_auth: unknown, input: { backup: boolean }) => (stand.tried.push(input.backup ? 'backup' : 'code'), { memberId: null, headers: new Headers() }))
  }
})

/** The sign-in routes as routes/api.ts registers them, without the session and same-origin middleware. */
function signInRoutes(app: Hono<AppEnv>) {
  routes(app, { prefix: '/api' })
    .post('/auth/login', auth.login)
    .post('/auth/two-factor', auth.twoFactor)
    .on(['GET', 'POST'], '/auth/*', auth.betterAuth)
}

describe('passkey sign-in', () => {
  let test: TestDatabase
  let redis: RedisPorts

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each case.
    redis = memoryRedis()
    stand.handled = 0
    stand.session = null
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The auth routes, the sign-in's stand-ins counting what reaches it (`stand.handled`). */
  function app(session: { id: string, memberId: string } | null = null) {
    stand.session = session
    const runtime = { db: test.db, config: { APP_SECRET: 'x'.repeat(32) }, auth: Promise.resolve({ address: 'http://localhost:3000' }), redis } as unknown as Runtime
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
    postJson(api, `/api/auth${path}`, '{}', { 'x-forwarded-for': ip })

  it('rate limits signing in with a passkey like signing in with a password', async () => {
    const api = app()
    for (let i = 0; i < 10; i++) expect((await post(api, '/passkey/verify-authentication')).status).toBe(200)
    const blocked = await post(api, '/passkey/verify-authentication')
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect((await post(api, '/passkey/verify-authentication/')).status).toBe(429)
    expect(stand.handled).toBe(10)

    // Another IP, and the options step, have their own budgets.
    expect((await post(api, '/passkey/verify-authentication', '198.51.100.1')).status).toBe(200)
    expect((await post(api, '/passkey/generate-authenticate-options')).status).toBe(200)
  })

  it('starts adding a passkey only after the password gave this session leave (review F2)', async () => {
    const api = app({ id: 'session-1', memberId: '00000000-0000-0000-0000-000000000001' })
    const refused = await post(api, '/passkey/generate-register-options')
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
    expect((await post(api, '//Passkey/Generate-Register-Options/')).status).toBe(403)
    expect(stand.handled).toBe(0)
  })

  it('does not count the passkey endpoints that need a session', async () => {
    const api = app()
    for (let i = 0; i < 12; i++) expect((await post(api, '/passkey/list-account-passkeys')).status).toBe(200)
    expect(stand.handled).toBe(12)
  })
})

describe('password and code sign-in', () => {
  let test: TestDatabase
  let redis: RedisPorts

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each case.
    redis = memoryRedis()
    stand.tried.length = 0
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The auth routes, the sign-in's stand-ins recording the attempts (`stand.tried`). */
  function app() {
    const runtime = { db: test.db, config: { APP_SECRET: 'x'.repeat(32) }, auth: Promise.resolve({ address: 'http://localhost:3000' }), redis } as unknown as Runtime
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
    postJson(api, `/api/auth${path}`, body, { 'x-forwarded-for': ip })

  it('allows ten password attempts per IP in fifteen minutes, then refuses without trying the password', async () => {
    const api = app()
    const login = { email: 'ann@example.com', password: 'wrong-password' }
    for (let i = 0; i < 10; i++) expect((await post(api, '/login', login)).status).toBe(200)
    const blocked = await post(api, '/login', login)
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect(stand.tried).toHaveLength(10)
    expect((await post(api, '/login', login, '198.51.100.1')).status).toBe(200)
  })

  it('limits the code step on its own budget, backup codes included', async () => {
    const api = app()
    for (let i = 0; i < 5; i++) expect((await post(api, '/two-factor', { code: '000000' })).status).toBe(401)
    for (let i = 0; i < 5; i++) expect((await post(api, '/two-factor', { code: 'abcde-fghij', backup: true })).status).toBe(401)
    expect((await post(api, '/two-factor', { code: '000000' })).status).toBe(429)
    expect(stand.tried.filter(what => what !== 'password')).toHaveLength(10)
    // Passwords have their own budget.
    expect((await post(api, '/login', { email: 'ann@example.com', password: 'wrong-password' })).status).toBe(200)
  })
})
