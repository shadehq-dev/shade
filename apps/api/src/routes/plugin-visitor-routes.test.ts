import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/tables'
import { createVisitorAuth, erasePersonalData, pluginActor, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, loadDevPlugins, loadPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from '../bootstrap/app'
import { createRuntime } from '../bootstrap/runtime'
import { baseContext } from '../http/context'
import { loadConfig } from '../config'

/*
 * Plugins' routes for signed-in visitors (decision 0011), end to end on the real app: core's visitor-probe fixture
 * (a visitor's own notes) and a small plugin that answers what it was handed.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../shade/kernel/plugins/fixtures', import.meta.url))

/** Hands back what the dispatcher gave the handler; a session route, and a route that is idempotent. */
const echo = definePlugin({
  name: 'visitor-echo',
  version: '1.0.0',
  description: 'Test only',
  server: {
    routes: [
      { method: 'GET', path: '/who', auth: 'visitor', handler: async (ctx, request) => ({ actor: ctx.actor, plugin: ctx.plugin ?? null, visitor: request.visitor }) },
      { method: 'POST', path: '/order', auth: 'visitor', idempotent: true, handler: async (_ctx, request) => ({ for: request.visitor?.email }) },
      { method: 'GET', path: '/editors', handler: async () => ({ editors: true }) }
    ]
  }
})

describe.skipIf(!TEST_DATABASE_URL)('plugins’ routes for signed-in visitors (decision 0011)', () => {
  let test: TestDatabase
  let loaded: LoadedPlugins

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/visitor-probe`])
    loaded = await loadPlugins([probe!.plugin, echo], { db: test.db, migrate: true, pluginsDir: fixtures })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.visitors)
    await test.db.delete(tables.rateLimits)
    await test.db.delete(tables.serviceSettings).where(eq(tables.serviceSettings.name, 'visitor-accounts'))
    await test.db.insert(tables.serviceSettings).values({ name: 'visitor-accounts', settings: { enabled: true } })
  })

  /** The real app (both roles), on the test database, with the plugins above. */
  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
    // Visitor sign-in on the test database too (the runtime's own is made on its configured one).
    const visitorAuth = createVisitorAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.visitorUrl, siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.defineProperty(runtime, 'visitorAuth', { value: visitorAuth })
    return createApp(runtime)
  }

  const notesCount = async () => Number((await test.db.execute<{ count: string }>(sql`select count(*) as count from visitor_probe_notes`))[0]?.count)

  /** The cookies a response sets, as a request `cookie` header. */
  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

  /** Signs a visitor up, confirms their address as the admin would, and signs them in: their session cookie. */
  async function signedIn(api: ReturnType<typeof app>, email: string, ip: string): Promise<string> {
    const headers = { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip }
    const up = await api.request('/api/v1/visitor/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Vera', email, password: 'een-lang-wachtwoord' }) })
    expect(up.ok).toBe(true)
    await test.db.update(tables.visitors).set({ emailVerified: true }).where(eq(tables.visitors.email, email))
    const signIn = await api.request('/api/v1/visitor/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email, password: 'een-lang-wachtwoord' }) })
    expect(signIn.ok).toBe(true)
    return cookiesOf(signIn)
  }

  const call = (api: ReturnType<typeof app>, method: string, path: string, options: { cookie?: string, origin?: string | null, body?: unknown, headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.50', ...options.headers }
    if (options.cookie) headers.cookie = options.cookie
    if (options.origin !== null) headers.origin = options.origin ?? SITE
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    return api.request(`/api/v1/visitor${path}`, { method, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  }

  it('hands the handler the visitor, who is no actor: the plugin acts as itself (decision 0008), in its own context', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.1')
    const res = await call(api, 'GET', '/visitor-echo/who', { cookie })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const visitor = await test.db.select({ id: tables.visitors.id }).from(tables.visitors).where(eq(tables.visitors.email, 'ann@example.test'))
    expect(await res.json()).toEqual({ actor: pluginActor('visitor-echo'), plugin: 'visitor-echo', visitor: { id: visitor[0]!.id, email: 'ann@example.test', groups: [] } })
  })

  it('answers 401 without a session, with an unconfirmed address, and while visitor accounts are off', async () => {
    const api = app()
    expect((await call(api, 'GET', '/visitor-probe/notes')).status).toBe(401)
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie: 'shade_visitor.session_token=forged.value' })).status).toBe(401)

    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.2')
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie })).status).toBe(200)
    // The address is no longer confirmed (an admin's doing, or a change of address): the session is not enough.
    await test.db.update(tables.visitors).set({ emailVerified: false })
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie })).status).toBe(401)
    await test.db.update(tables.visitors).set({ emailVerified: true })

    await test.db.update(tables.serviceSettings).set({ settings: { enabled: false } }).where(eq(tables.serviceSettings.name, 'visitor-accounts'))
    const off = await call(api, 'GET', '/visitor-probe/notes', { cookie })
    expect(off.status).toBe(401)
    expect(await off.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })

  it('refuses a change from another site, or without an Origin, before reading the session', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.3')
    for (const origin of ['https://evil.example', 'null', 'https://www.example.test.evil.example']) {
      const refused = await call(api, 'POST', '/visitor-probe/notes', { cookie, origin, body: { text: 'Hi' } })
      expect(refused.status, origin).toBe(403)
    }
    expect((await call(api, 'POST', '/visitor-probe/notes', { cookie, origin: null, body: { text: 'Hi' } })).status).toBe(403)
    expect((await call(api, 'DELETE', '/visitor-probe/notes/00000000-0000-4000-8000-000000000000', { cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect(await notesCount()).toBe(0)
    // Reading is not a change: another site's page cannot read the answer anyway (CORS).
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie, origin: null })).status).toBe(200)
    expect((await call(api, 'POST', '/visitor-probe/notes', { cookie, body: { text: 'Hi' } })).status).toBe(200)
  })

  it('keeps each visitor to their own rows, audited, and validates what they send', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.4')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.5')
    const added = await (await call(api, 'POST', '/visitor-probe/notes', { cookie: ann, body: { text: 'Ann\'s note' } })).json() as { id: string }
    await call(api, 'POST', '/visitor-probe/notes', { cookie: bob, body: { text: 'Bob\'s note' } })

    expect((await (await call(api, 'GET', '/visitor-probe/notes', { cookie: ann })).json() as { text: string }[]).map(note => note.text)).toEqual(['Ann\'s note'])
    expect((await (await call(api, 'GET', '/visitor-probe/notes', { cookie: bob })).json() as { text: string }[]).map(note => note.text)).toEqual(['Bob\'s note'])
    // Bob cannot delete Ann's note: to him it does not exist.
    expect((await call(api, 'DELETE', `/visitor-probe/notes/${added.id}`, { cookie: bob })).status).toBe(404)
    expect((await call(api, 'DELETE', `/visitor-probe/notes/${added.id}`, { cookie: ann })).status).toBe(200)
    expect((await call(api, 'POST', '/visitor-probe/notes', { cookie: ann, body: { text: '', extra: true } })).status).toBe(422)

    const audit = await test.db.select({ action: tables.auditLog.action, actorId: tables.auditLog.actorId, targetId: tables.auditLog.targetId }).from(tables.auditLog)
      .where(eq(tables.auditLog.targetId, added.id))
    expect(audit.map(entry => entry.action).sort()).toEqual(['visitor-probe.note-add', 'visitor-probe.note-delete'])
    expect(audit.every(entry => entry.actorId === null)).toBe(true)
  })

  it('never answers a visitor route on the admin mount, nor an editor route on the visitor mount', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.6')
    expect((await api.request('/api/plugins/visitor-probe/notes', { headers: { cookie } })).status).toBe(404)
    expect((await call(api, 'GET', '/visitor-echo/editors', { cookie })).status).toBe(404)
  })

  it('limits visitor routes per visitor: 60 a minute by default, or what the route declares', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.7')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.8')
    const statuses: number[] = []
    for (let i = 0; i < 60; i++) statuses.push((await call(api, 'GET', '/visitor-probe/notes', { cookie: ann })).status)
    expect(statuses.every(status => status === 200)).toBe(true)
    const refused = await call(api, 'GET', '/visitor-probe/notes', { cookie: ann })
    expect(refused.status).toBe(429)
    expect(refused.headers.get('ratelimit-limit')).toBe('60')
    // Per visitor, not per address: Bob, on the same IP as Ann's requests, still gets through.
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie: bob })).status).toBe(200)

    // Adding notes: five a minute, as the route declares.
    for (let i = 0; i < 5; i++) expect((await call(api, 'POST', '/visitor-probe/notes', { cookie: bob, body: { text: `Note ${i}` } })).status).toBe(200)
    expect((await call(api, 'POST', '/visitor-probe/notes', { cookie: bob, body: { text: 'One too many' } })).status).toBe(429)
  })

  it('limits visitor routes per IP before the session is read, so calls without one cannot go on forever', async () => {
    // One fixed moment, so all 301 requests fall in the same one-minute window however long they take (on a busy
    // machine they can take longer than the window, or start just before it ends).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T10:00:30Z'))
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const api = app()
    const anonymous = (cookie?: string) => call(api, 'GET', '/visitor-probe/notes', { headers: { 'x-forwarded-for': '198.51.100.20' }, ...(cookie ? { cookie } : {}) })
    const statuses: number[] = []
    // No session, or a new forged one each time: each would otherwise be one more session read.
    for (let i = 0; i < 300; i++) statuses.push((await anonymous(i % 2 ? `shade_visitor.session_token=forged-${i}` : undefined)).status)
    expect(statuses.every(status => status === 401)).toBe(true)
    const refused = await anonymous()
    expect(refused.status).toBe(429)
    expect(refused.headers.get('ratelimit-limit')).toBe('300')
    // The limit is the address's: another address still reaches the session check.
    expect((await call(api, 'GET', '/visitor-probe/notes', { headers: { 'x-forwarded-for': '198.51.100.21' } })).status).toBe(401)
  }, 60_000)

  it('refuses a request another site made, whatever its method, before reading the session', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.13')
    // Another site linking to (or redirecting to) a GET route: the browser sends the SameSite=Lax cookie along.
    const linked = await call(api, 'GET', '/visitor-probe/notes', { cookie, origin: null, headers: { 'sec-fetch-site': 'cross-site' } })
    expect(linked.status).toBe(403)
    expect((await call(api, 'POST', '/visitor-probe/notes', { cookie, body: { text: 'Hi' }, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect(await notesCount()).toBe(0)
    // The site itself (same origin through the proxy, or a subdomain of the site's), and callers that send no such header.
    for (const site of ['same-origin', 'same-site', 'none']) {
      expect((await call(api, 'GET', '/visitor-probe/notes', { cookie, headers: { 'sec-fetch-site': site } })).status, site).toBe(200)
    }
    expect((await call(api, 'GET', '/visitor-probe/notes', { cookie })).status).toBe(200)
    // Public routes stay open to every site.
    expect((await call(api, 'GET', '/visitor-probe/ping', { origin: 'https://evil.example', headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(200)
  })

  it('keeps idempotency keys apart per visitor, so one never replays another\'s answer', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.9')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.10')
    const order = (cookie: string) => call(api, 'POST', '/visitor-echo/order', { cookie, body: { sku: 'A-1' }, headers: { 'idempotency-key': 'same-key-123' } })
    expect(await (await order(ann)).json()).toEqual({ for: 'ann@example.test' })
    const replay = await order(ann)
    expect(replay.headers.get('idempotent-replayed')).toBe('true')
    expect(await (await order(bob)).json()).toEqual({ for: 'bob@example.test' })
  })

  it('sends the session cookie cross-origin for the site\'s own origin only, on visitor routes only', async () => {
    await test.db.insert(tables.frontends).values({ name: 'App', origin: 'https://app.example.test' })
    const api = app()
    const preflight = (path: string, origin: string, method = 'POST') => api.request(`/api/v1/visitor${path}`, {
      method: 'OPTIONS',
      headers: { 'origin': origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type', 'x-forwarded-for': '203.0.113.11' }
    })
    const site = await preflight('/visitor-probe/notes', SITE)
    expect(site.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(site.headers.get('access-control-allow-credentials')).toBe('true')
    expect((await preflight('/visitor-probe/notes/x', SITE, 'DELETE')).headers.get('access-control-allow-methods')).toContain('DELETE')
    // Another frontend may call the public routes, never with the visitor's cookie; another site gets nothing.
    expect((await preflight('/visitor-probe/notes', 'https://app.example.test')).headers.get('access-control-allow-origin')).toBeNull()
    expect((await preflight('/visitor-probe/notes', 'https://evil.example')).headers.get('access-control-allow-origin')).toBeNull()
    const ping = await preflight('/visitor-probe/ping', SITE, 'GET')
    expect(ping.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(ping.headers.get('access-control-allow-credentials')).toBeNull()
    expect((await preflight('/visitor-probe/ping', 'https://app.example.test', 'GET')).headers.get('access-control-allow-origin')).toBe('https://app.example.test')
  })

  it('describes the plugins\' visitor routes in the OpenAPI document, under the visitor\'s session', async () => {
    const doc = await (await app().request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { tags: string[], security: unknown[], requestBody?: { content: Record<string, { schema: unknown }> }, parameters?: { name: string }[] }>>, tags: { name: string }[] }
    const notes = doc.paths['/api/v1/visitor/visitor-probe/notes']!
    expect(notes.get).toMatchObject({ tags: ['Plugin: visitor-probe'], security: [{ visitorSession: [] }] })
    expect(notes.post!.requestBody?.content['application/json']?.schema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } })
    expect(doc.paths['/api/v1/visitor/visitor-probe/notes/{id}']!.delete!.parameters).toEqual([expect.objectContaining({ name: 'id' })])
    expect(doc.paths['/api/v1/visitor/visitor-probe/ping']!.get!.security).toEqual([])
    expect(doc.tags.map(tag => tag.name)).toContain('Plugin: visitor-probe')
    // Editors' routes stay out.
    expect(doc.paths['/api/v1/visitor/visitor-echo/editors']).toBeUndefined()
  })

  it('finds a visitor\'s rows with their data and erases them with it', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.12')
    await call(api, 'POST', '/visitor-probe/notes', { cookie, body: { text: 'Mine' } })
    const own = await (await call(api, 'GET', '/account/data', { cookie })).json() as { kinds: { key: string, records: unknown[] }[] }
    expect(own.kinds.find(kind => kind.key === 'visitor-probe.notes')?.records).toMatchObject([{ text: 'Mine' }])

    const admin: ServiceContext = { ...baseContext(createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' })), 'admin'), db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' } }
    const erased = await erasePersonalData(admin, { email: 'ann@example.test' })
    expect(erased.deleted['visitor-account']).toBe(1)
    expect(await test.db.$count(tables.visitors)).toBe(0)
    expect(await notesCount()).toBe(0)
  })
})
