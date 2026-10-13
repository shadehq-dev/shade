import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadecms/shade/db/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../http/env'
import { onError } from '../../http/errors'
import type { Runtime } from '../../runtime'
import { authRoutes } from './auth'

describe.skipIf(!TEST_DATABASE_URL)('passkey sign-in', () => {
  let test: TestDatabase
  let handled: number

  beforeEach(async () => {
    test = await createTestDatabase()
    handled = 0
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The auth routes with a stand-in for Better Auth's handler, which counts what reaches it. */
  function app() {
    const auth = { handler: async () => (handled++, Response.json({ ok: true })) }
    const runtime = { db: test.db, config: { APP_SECRET: 'x'.repeat(32) }, auth } as unknown as Runtime
    return new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .onError(onError)
      .basePath('/api')
      .route('/', authRoutes)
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

  it('does not count the passkey endpoints that need a session', async () => {
    const api = app()
    for (let i = 0; i < 12; i++) expect((await post(api, '/passkey/list-user-passkeys')).status).toBe(200)
    expect(handled).toBe(12)
  })
})
