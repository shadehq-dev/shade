import { setMaintenance, setMaintenanceForced } from '@shadestack/core/plugins'
import { createTeamAuth, createTeamMember, SYSTEM_ACTOR_ID, noopHooks, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import { maintenancePass } from '../../../src/http/middleware/maintenance.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testRuntime } from '../../testing/runtime.ts'

/* Maintenance mode's gate (decision 0002 points 16.2, 16.3 and 16.7). */
describe('what maintenance mode lets through', () => {
  const pass = (method: string, path: string, token = false, forced = false) => maintenancePass({ method, path, token }, forced)

  it('always serves the health checks, security.txt and the OpenAPI document, even from the environment', () => {
    for (const path of ['/health', '/health/live', '/.well-known/security.txt', '/api/v1/openapi.json']) {
      expect(pass('GET', path), path).toBe('open')
      expect(pass('GET', path, false, true), path).toBe('open')
    }
  })

  it('keeps the content API\'s reads and the admin\'s files, and refuses their writes', () => {
    expect(pass('GET', '/api/v1/content/site', true)).toBe('open')
    expect(pass('HEAD', '/api/v1/content/collections/posts', true)).toBe('open')
    expect(pass('POST', '/api/v1/content/site', true)).toBe('closed')
    expect(pass('GET', '/settings')).toBe('open')
    expect(pass('GET', '/uploads/a.png')).toBe('open')
    expect(pass('POST', '/settings')).toBe('closed')
  })

  it('refuses every token, the data API and MCP, and leaves the user API and the team\'s sessions to their own gates', () => {
    expect(pass('GET', '/api/media', true)).toBe('closed')
    expect(pass('GET', '/api/plugins/probe/items', true)).toBe('closed')
    expect(pass('GET', '/api/v1/data/collections/posts')).toBe('closed')
    expect(pass('POST', '/api/mcp')).toBe('closed')
    expect(pass('POST', '/api/v1/user/forms/1/submit')).toBe('visitor')
    expect(pass('GET', '/api/media')).toBe('team')
  })

  it('serves nothing else with SHADE_MAINTENANCE=true: there is no database', () => {
    expect(pass('GET', '/api/v1/content/site', true, true)).toBe('closed')
    expect(pass('GET', '/api/auth/me', false, true)).toBe('closed')
    expect(pass('GET', '/settings', false, true)).toBe('open')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('maintenance mode in the real app', () => {
  const ADMIN = 'https://admin.example.test'
  const SITE = 'https://www.example.test'
  const PASSWORD = 'een-lang-genoeg-wachtwoord'
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let address = 0
  const cookies: Record<string, string> = {}

  const request = (path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) =>
    api.request(path, { ...init, headers: { 'origin': ADMIN, 'x-forwarded-for': `2001:db8:${(++address).toString(16)}::1`, ...init.headers } })
  const json = { 'content-type': 'application/json' }
  const signIn = async (email: string) => {
    const response = await request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email, password: PASSWORD }) })
    expect(response.status, email).toBe(200)
    return response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')
  }
  const switchTo = (on: boolean, message?: string) => request('/api/maintenance', { method: 'PUT', headers: { ...json, cookie: cookies.admin! }, body: JSON.stringify({ on, ...(message ? { message } : {}) }) })
  const submit = () => request('/api/v1/user/forms/00000000-0000-4000-8000-000000000001/submit', { method: 'POST', headers: { ...json, origin: SITE }, body: '{}' })

  beforeAll(async () => {
    test = await createTestDatabase()
    const runtime = testRuntime({ SHADE_API_URL: ADMIN }, { redis: memoryRedis() })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, frontendOrigins: async () => [], adminFrames: async () => [], plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    Object.defineProperty(runtime, 'auth', { value: createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN }) })
    api = createApp(runtime)
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', hooks: noopHooks, rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    await createTeamMember(system, { email: 'admin@example.test', name: 'Anna Admin', role: 'admin', password: PASSWORD })
    await createTeamMember(system, { email: 'editor@example.test', name: 'Eddie Editor', role: 'editor', password: PASSWORD })
    cookies.admin = await signIn('admin@example.test')
    cookies.editor = await signIn('editor@example.test')
  })
  afterEach(async () => {
    setMaintenance()
    setMaintenanceForced(false)
  })
  afterAll(async () => {
    await test?.drop()
  })

  it('answers visitors 503 with Retry-After: 120 and the admin\'s message, readable by the site, until an admin switches it off', async () => {
    const before = (await submit()).status
    expect((await switchTo(true, 'Back at noon')).status).toBe(200)
    const closed = await submit()
    expect(closed.status).toBe(503)
    expect(closed.headers.get('retry-after')).toBe('120')
    expect(closed.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(await closed.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'Back at noon', key: 'api.errors.maintenance', params: { message: 'Back at noon' } } })
    // The browser's preflight is still answered, so the page reads the 503.
    const preflight = await request('/api/v1/user/forms/1/submit', { method: 'OPTIONS', headers: { 'origin': SITE, 'access-control-request-method': 'POST' } })
    expect(preflight.status).not.toBe(503)
    expect((await switchTo(false)).status).toBe(200)
    expect((await submit()).status).toBe(before)
  })

  it('lets admins work and sign in, shows every other team member the refusal, and refuses tokens, the data API and MCP', async () => {
    expect((await switchTo(true)).status).toBe(200)
    const asEditor = await request('/api/auth/me', { headers: { cookie: cookies.editor! } })
    expect(asEditor.status).toBe(503)
    expect(await asEditor.json()).toMatchObject({ error: { key: 'api.errors.maintenance' } })
    expect((await request('/api/media', { headers: { cookie: cookies.editor! } })).status).toBe(503)
    expect((await request('/api/auth/me', { headers: { cookie: cookies.admin! } })).status).toBe(200)
    expect((await request('/api/media', { headers: { cookie: cookies.admin! } })).status).toBe(200)
    expect(await (await request('/api/maintenance', { headers: { cookie: cookies.admin! } })).json()).toMatchObject({ on: true, by: 'Anna Admin', forced: false })
    // Signed out: told so (not closed), and signing in still works; the editor then learns at /api/auth/me.
    expect((await request('/api/auth/me')).status).toBe(401)
    expect((await signIn('editor@example.test')).length).toBeGreaterThan(0)
    // Tokens and their APIs: closed, whoever owns them.
    expect((await request('/api/media', { headers: { authorization: 'Bearer shade_nothing' } })).status).toBe(503)
    expect((await request('/api/v1/data/collections/posts', { headers: { authorization: 'Bearer shade_nothing' } })).status).toBe(503)
    expect((await request('/api/mcp', { method: 'POST', headers: { authorization: 'Bearer shade_nothing' } })).status).toBe(503)
    // The content API's reads go on (here: refused for the made-up token, not closed).
    expect((await request('/api/v1/content/site', { headers: { authorization: 'Bearer shade_nothing' } })).status).toBe(401)
    // And so do the health check, saying so, and the always-open routes.
    const health = await request('/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, checks: { maintenance: 'on' } })
    expect((await request('/api/v1/openapi.json')).status).toBe(200)
    expect((await request('/.well-known/security.txt')).status).toBe(200)
    // Only an admin switches it: an editor is refused before the service is asked.
    expect((await request('/api/maintenance', { method: 'PUT', headers: { ...json, cookie: cookies.editor! }, body: '{"on":false}' })).status).toBe(503)
    expect((await switchTo(false)).status).toBe(200)
    expect((await request('/api/auth/me', { headers: { cookie: cookies.editor! } })).status).toBe(200)
    expect((await request('/api/maintenance', { method: 'PUT', headers: { ...json, cookie: cookies.editor! }, body: '{"on":true}' })).status).toBe(403)
  })

  it('with SHADE_MAINTENANCE=true refuses the team\'s API too, admins included, whatever the switch says', async () => {
    setMaintenanceForced(true)
    const me = await request('/api/auth/me', { headers: { cookie: cookies.admin! } })
    expect(me.status).toBe(503)
    expect(await me.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'This service is closed for maintenance. Try again later.', key: 'api.errors.maintenance' } })
    expect((await request('/api/v1/content/site')).status).toBe(503)
    expect((await submit()).status).toBe(503)
  })
})
