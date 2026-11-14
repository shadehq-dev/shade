import * as tables from '@shadestack/core/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { testRedis, type TestRedis } from '../testing/redis.ts'
import { testApp } from '../testing/app.ts'

describe.skipIf(!TEST_DATABASE_URL)('visitor routes', () => {
  let test: TestDatabase
  /** The instance's Redis (the test Valkey): each app a case makes is a container counting on it. */
  let redis: TestRedis
  beforeEach(async () => {
    test = await createTestDatabase()
    redis = testRedis()
    await test.db.insert(tables.providerSettings).values({ name: 'user-accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    await redis.close()
    await test.drop()
  })

  /** The real app, on the test database (the user accounts use it) and the instance's Redis (the rate limits). */
  function app() {
    return testApp(test.db, { redis: redis.connect() })
  }
  const signIn = (api: ReturnType<typeof app>, ip: string) => api.request('/api/v1/user/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email: 'nobody@example.test', password: 'not-the-password' }),
    headers: { 'content-type': 'application/json', 'origin': 'https://www.example.test', 'x-forwarded-for': ip }
  })

  it('limits visitor sign-ins per IP in Redis, shared by every container', async () => {
    // Two app instances on one Valkey stand for two containers: the count is shared.
    const one = app()
    const two = app()
    const statuses = []
    for (let i = 0; i < 10; i++) statuses.push((await signIn(i % 2 ? one : two, '203.0.113.7')).status)
    expect(statuses).not.toContain(429)
    const refused = await signIn(one, '203.0.113.7')
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
    // The burst is in the audit log once, without the address, however long it goes on.
    await signIn(one, '203.0.113.7')
    const entries = await test.db.select().from(tables.auditLog)
    expect(entries).toMatchObject([{ action: 'protection.rate-limited', targetId: 'user.auth.sign-in', via: 'api', actorId: null }])
    expect(JSON.stringify(entries)).not.toContain('203.0.113.7')
    // Another visitor is not affected.
    expect((await signIn(two, '198.51.100.4')).status).not.toBe(429)
  })

  it('hands their own data only to a user', async () => {
    const res = await app().request('/api/v1/user/account/data', { headers: { 'origin': 'https://www.example.test', 'x-forwarded-for': '203.0.113.8' } })
    expect(res.status).toBe(401)
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })

  it('lets browsers on the site and on the listed frontends call the visitor routes, and no others (decision 0017)', async () => {
    await test.db.insert(tables.frontends).values({ name: 'App', origin: 'https://app.example.test' })
    const preflight = (origin: string) => app().request('/api/v1/user/forms/x/submit', {
      method: 'OPTIONS',
      headers: { 'origin': origin, 'access-control-request-method': 'POST', 'x-forwarded-for': '203.0.113.20' }
    })
    expect((await preflight('https://www.example.test')).headers.get('access-control-allow-origin')).toBe('https://www.example.test')
    expect((await preflight('https://app.example.test')).headers.get('access-control-allow-origin')).toBe('https://app.example.test')
    expect((await preflight('https://evil.example')).headers.get('access-control-allow-origin')).toBeNull()
  })

  it('sends the user accounts\' cookies to the Site URL\'s origin only, never another frontend (decision 0006 point 3; security review S6)', async () => {
    await test.db.insert(tables.frontends).values({ name: 'App', origin: 'https://app.example.test' })
    const preflight = (origin: string, path: string) => app().request(path, {
      method: 'OPTIONS',
      headers: { 'origin': origin, 'access-control-request-method': 'GET', 'x-forwarded-for': '203.0.113.21' }
    })
    for (const path of ['/api/v1/user/account/data', '/api/v1/user/auth/get-session']) {
      const site = await preflight('https://www.example.test', path)
      expect(site.headers.get('access-control-allow-origin'), path).toBe('https://www.example.test')
      expect(site.headers.get('access-control-allow-credentials'), path).toBe('true')
      expect((await preflight('https://app.example.test', path)).headers.get('access-control-allow-origin'), path).toBeNull()
    }
    const read = await app().request('/api/v1/user/account/data', { headers: { 'origin': 'https://app.example.test', 'x-forwarded-for': '203.0.113.22' } })
    expect(read.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('refuses a read of a user\'s own data from another site (security review S6)', async () => {
    const res = await app().request('/api/v1/user/account/data', { headers: { 'sec-fetch-site': 'cross-site', 'x-forwarded-for': '203.0.113.23' } })
    expect(res.status).toBe(403)
  })
})
