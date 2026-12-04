import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/testing'
import { createApiToken, createTeamMember, erasePersonalData, moduleActor, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadDevModules, loadModules, type LoadedModules } from '@shadestack/core/installed'
import { defineModule, findVisitorRoute, visitorRouteList } from '@shadestack/core/testing'
import { eq, sql } from 'drizzle-orm'
import * as z from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from '../../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { baseContext } from '../../../src/http/context.ts'
import { testApp } from '../../testing/app.ts'
import { signUpAccount, TEST_PASSWORD } from '../../testing/auth.ts'
import { testRuntime } from '../../testing/runtime.ts'

/*
 * Modules' routes for accounts (decision 0009), end to end on the real app: core's account-probe fixture
 * (an account's own notes) and a small module that answers what it was handed.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/modules', import.meta.url))

/** An answer that asks every cache on the way to keep it for a year, as a module might. */
const greedy = async () => new Response('{"mine":true}', {
  headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=31536000', 'cdn-cache-control': 'max-age=31536000', 'surrogate-control': 'max-age=31536000', 'expires': 'Thu, 01 Jan 2099 00:00:00 GMT' }
})

/**
 * Hands back what the dispatcher gave the handler; a session route, and a route that is idempotent. Its greedy account
 * and token routes try to be cached.
 */
const echo = defineModule({
  name: 'account-echo',
  version: '1.0.0',
  description: 'Test only',
  server: {
    routes: [
      { method: 'GET', path: '/who', auth: 'account', handler: async (ctx, request) => ({ actor: ctx.actor, plugin: ctx.plugin ?? null, account: request.account }) },
      // What it answers is declared (decision 0015): SHADE sends only what fits, and what doesn't fit is never sent.
      {
        method: 'GET',
        path: '/greeting',
        auth: 'account',
        answer: z.object({ text: z.string(), count: z.number(), next: z.url().nullable() }),
        handler: async (_ctx, request) => request.query.odd === '1' ? { text: 'Hi', count: 'many', next: null } : { text: 'Hi', count: 2, next: null, secret: 'kept back' }
      },
      { method: 'POST', path: '/order', auth: 'account', idempotent: true, handler: async (_ctx, request) => ({ for: request.account?.email }) },
      { method: 'GET', path: '/editors', handler: async () => ({ editors: true }) },
      // A bulk export of personal data: a team member's session only, never a token (D7, decision 0010 point 14).
      { method: 'GET', path: '/personal', personal: true, handler: async () => ({ personal: true }) },
      { method: 'GET', path: '/headers', auth: 'public', rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' }, handler: async (_ctx, request) => ({ headers: request.headers, ip: request.ip }) },
      { method: 'GET', path: '/greedy', auth: 'account', handler: greedy },
      { method: 'GET', path: '/export', auth: 'token', handler: greedy }
    ]
  }
})

describe('plugins’ routes for accounts (decision 0009)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedModules

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/account-probe`])
    loaded = await loadModules([probe!.plugin, echo], { db: test.db, owner: test.owner, migrate: true, modulesDir: fixtures })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.accounts)
    // Each case counts its rate limits afresh: the instance's Redis, in memory.
    redis = memoryRedis()
    await test.owner.delete(tables.providerSettings).where(eq(tables.providerSettings.name, 'accounts'))
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
  })

  /** The real app (both roles), on the test database, with the modules above. */
  function app() {
    return testApp(test.db, { redis, site: SITE, plugins: loaded, accountAuth: true })
  }

  const notesCount = async () => Number((await test.owner.execute<{ count: string }>(sql`select count(*) as count from account_probe_notes`))[0]?.count)

  /** Signs an account up, confirms their address as the admin would, and signs them in: their session cookie. */
  async function signedIn(api: ReturnType<typeof app>, email: string, ip: string): Promise<string> {
    return (await signUpAccount(api.request.bind(api), test.db, email, { 'origin': SITE, 'x-forwarded-for': ip }, 'Vera')).cookie
  }

  const call = (api: ReturnType<typeof app>, method: string, path: string, options: { cookie?: string, origin?: string | null, body?: unknown, headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.50', ...options.headers }
    if (options.cookie) headers.cookie = options.cookie
    if (options.origin !== null) headers.origin = options.origin ?? SITE
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    return api.request(`/api/v1/account${path}`, { method, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  }

  it('lists the routes a client island on a page may call: account and public routes of plugins that are on (decision 0015)', () => {
    expect(visitorRouteList()).toEqual(expect.arrayContaining([{ plugin: 'account-echo', method: 'GET', path: '/who', auth: 'account' }, { plugin: 'account-echo', method: 'POST', path: '/order', auth: 'account' }]))
    // The team's and tokens' routes are not the visitors'.
    expect(visitorRouteList().filter(route => route.plugin === 'account-echo').map(route => route.path)).not.toContain('/editors')
    expect(findVisitorRoute('account-echo', 'POST', '/order')).toEqual({})
    expect(findVisitorRoute('account-echo', 'GET', '/order')).toBeUndefined()
    expect(findVisitorRoute('account-echo', 'GET', '/export')).toBeUndefined()
    expect(findVisitorRoute('account-echo', 'GET', '/who/else')).toBeUndefined()
    expect(findVisitorRoute('nobody', 'GET', '/who')).toBeUndefined()
    // A route that says what it answers gives its type, for the bindings into an island's answer state.
    expect(findVisitorRoute('account-echo', 'GET', '/greeting')).toEqual({
      answer: { kind: 'object', fields: { text: { kind: 'text' }, count: { kind: 'number' }, next: { kind: 'optional', type: { kind: 'url' } } } }
    })
  })

  it('hands the handler the account, who is no actor: the plugin acts as itself (decision 0011), in its own context', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.1')
    const res = await call(api, 'GET', '/account-echo/who', { cookie })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const account = await test.owner.select({ id: tables.accounts.id }).from(tables.accounts).where(eq(tables.accounts.email, 'ann@example.test'))
    expect(await res.json()).toEqual({ actor: moduleActor('account-echo'), plugin: 'account-echo', account: { id: account[0]!.id, email: 'ann@example.test', roles: [] } })
  })

  it('sends only what a route says it answers, and never an answer that doesn\'t fit (decision 0015)', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.3')
    const res = await call(api, 'GET', '/account-echo/greeting', { cookie })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ text: 'Hi', count: 2, next: null })
    const odd = await call(api, 'GET', '/account-echo/greeting?odd=1', { cookie })
    expect(odd.status).toBe(500)
    expect(JSON.stringify(await odd.json())).not.toContain('many')
  })

  it('answers 401 without a session, with an unconfirmed address, and while accounts are off', async () => {
    const api = app()
    expect((await call(api, 'GET', '/account-probe/notes')).status).toBe(401)
    expect((await call(api, 'GET', '/account-probe/notes', { cookie: 'shade_account.session_token=forged.value' })).status).toBe(401)

    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.2')
    expect((await call(api, 'GET', '/account-probe/notes', { cookie })).status).toBe(200)
    // The address is no longer confirmed (an admin's doing, or a change of address): the session is not enough.
    await test.owner.update(tables.accountLogins).set({ emailVerified: false })
    expect((await call(api, 'GET', '/account-probe/notes', { cookie })).status).toBe(401)
    await test.owner.update(tables.accountLogins).set({ emailVerified: true })

    await test.owner.update(tables.providerSettings).set({ settings: { enabled: false } }).where(eq(tables.providerSettings.name, 'accounts'))
    const off = await call(api, 'GET', '/account-probe/notes', { cookie })
    expect(off.status).toBe(401)
    expect(await off.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })

  it('refuses a change from another site, or without an Origin, before reading the session', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.3')
    for (const origin of ['https://evil.example', 'null', 'https://www.example.test.evil.example']) {
      const refused = await call(api, 'POST', '/account-probe/notes', { cookie, origin, body: { text: 'Hi' } })
      expect(refused.status, origin).toBe(403)
    }
    expect((await call(api, 'POST', '/account-probe/notes', { cookie, origin: null, body: { text: 'Hi' } })).status).toBe(403)
    expect((await call(api, 'DELETE', '/account-probe/notes/00000000-0000-4000-8000-000000000000', { cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect(await notesCount()).toBe(0)
    // Reading is not a change: another site's page cannot read the answer anyway (CORS).
    expect((await call(api, 'GET', '/account-probe/notes', { cookie, origin: null })).status).toBe(200)
    expect((await call(api, 'POST', '/account-probe/notes', { cookie, body: { text: 'Hi' } })).status).toBe(200)
  })

  it('keeps each account to their own rows, audited, and validates what they send', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.4')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.5')
    const added = await (await call(api, 'POST', '/account-probe/notes', { cookie: ann, body: { text: 'Ann\'s note' } })).json() as { id: string }
    await call(api, 'POST', '/account-probe/notes', { cookie: bob, body: { text: 'Bob\'s note' } })

    expect((await (await call(api, 'GET', '/account-probe/notes', { cookie: ann })).json() as { text: string }[]).map(note => note.text)).toEqual(['Ann\'s note'])
    expect((await (await call(api, 'GET', '/account-probe/notes', { cookie: bob })).json() as { text: string }[]).map(note => note.text)).toEqual(['Bob\'s note'])
    // Bob cannot delete Ann's note: to him it does not exist.
    expect((await call(api, 'DELETE', `/account-probe/notes/${added.id}`, { cookie: bob })).status).toBe(404)
    expect((await call(api, 'DELETE', `/account-probe/notes/${added.id}`, { cookie: ann })).status).toBe(200)
    expect((await call(api, 'POST', '/account-probe/notes', { cookie: ann, body: { text: '', extra: true } })).status).toBe(422)

    const audit = await test.owner.select({ action: tables.auditLog.action, actorId: tables.auditLog.actorId, targetId: tables.auditLog.targetId }).from(tables.auditLog)
      .where(eq(tables.auditLog.targetId, added.id))
    expect(audit.map(entry => entry.action).sort()).toEqual(['account-probe.note-add', 'account-probe.note-delete'])
    expect(audit.every(entry => entry.actorId === null)).toBe(true)
  })

  it('never answers an account route on the admin mount, nor an editor route on the account mount', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.6')
    expect((await api.request('/api/packages/account-probe/notes', { headers: { cookie } })).status).toBe(404)
    expect((await call(api, 'GET', '/account-echo/editors', { cookie })).status).toBe(404)
  })

  it('limits account routes per account: 60 a minute by default, or what the route declares', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.7')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.8')
    const statuses: number[] = []
    for (let i = 0; i < 60; i++) statuses.push((await call(api, 'GET', '/account-probe/notes', { cookie: ann })).status)
    expect(statuses.every(status => status === 200)).toBe(true)
    const refused = await call(api, 'GET', '/account-probe/notes', { cookie: ann })
    expect(refused.status).toBe(429)
    expect(refused.headers.get('ratelimit-limit')).toBe('60')
    // Per account, not per address: Bob, on the same IP as Ann's requests, still gets through.
    expect((await call(api, 'GET', '/account-probe/notes', { cookie: bob })).status).toBe(200)

    // Adding notes: five a minute, as the route declares.
    for (let i = 0; i < 5; i++) expect((await call(api, 'POST', '/account-probe/notes', { cookie: bob, body: { text: `Note ${i}` } })).status).toBe(200)
    expect((await call(api, 'POST', '/account-probe/notes', { cookie: bob, body: { text: 'One too many' } })).status).toBe(429)
  })

  it('limits account routes per IP before the session is read, so calls without one cannot go on forever', async () => {
    // One fixed moment, so all 301 requests fall in the same one-minute window however long they take (on a busy
    // machine they can take longer than the window, or start just before it ends).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T10:00:30Z'))
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const api = app()
    const anonymous = (cookie?: string) => call(api, 'GET', '/account-probe/notes', { headers: { 'x-forwarded-for': '198.51.100.20' }, ...(cookie ? { cookie } : {}) })
    const statuses: number[] = []
    // No session, or a new forged one each time: each would otherwise be one more session read.
    for (let i = 0; i < 300; i++) statuses.push((await anonymous(i % 2 ? `shade_account.session_token=forged-${i}` : undefined)).status)
    expect(statuses.every(status => status === 401)).toBe(true)
    const refused = await anonymous()
    expect(refused.status).toBe(429)
    expect(refused.headers.get('ratelimit-limit')).toBe('300')
    // The limit is the address's: another address still reaches the session check.
    expect((await call(api, 'GET', '/account-probe/notes', { headers: { 'x-forwarded-for': '198.51.100.21' } })).status).toBe(401)
  }, 60_000)

  it('refuses a request another site made, whatever its method, before reading the session', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.13')
    // Another site linking to (or redirecting to) a GET route: the browser sends the SameSite=Lax cookie along.
    const linked = await call(api, 'GET', '/account-probe/notes', { cookie, origin: null, headers: { 'sec-fetch-site': 'cross-site' } })
    expect(linked.status).toBe(403)
    expect((await call(api, 'POST', '/account-probe/notes', { cookie, body: { text: 'Hi' }, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect(await notesCount()).toBe(0)
    // The site itself (same origin through the proxy, or a subdomain of the site's), and callers that send no such header.
    for (const site of ['same-origin', 'same-site', 'none']) {
      expect((await call(api, 'GET', '/account-probe/notes', { cookie, headers: { 'sec-fetch-site': site } })).status, site).toBe(200)
    }
    expect((await call(api, 'GET', '/account-probe/notes', { cookie })).status).toBe(200)
    // Public routes stay open to every site.
    expect((await call(api, 'GET', '/account-probe/ping', { origin: 'https://evil.example', headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(200)
  })

  it('never hands a plugin the static host’s proxy secret, and takes the visitor it names only with that secret', async () => {
    const secret = 'test-proxy-secret-0123456789abcdef'
    const runtime = testRuntime({ SHADE_PROXY_SECRET: secret }, { redis })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
    const api = createApp(runtime)
    const res = await call(api, 'GET', '/account-echo/headers', { headers: { 'x-forwarded-for': '198.51.100.50', 'x-shade-proxy-secret': secret, 'x-shade-client-ip': '203.0.113.7' } })
    expect(res.status).toBe(200)
    const body = await res.json() as { headers: Record<string, string>, ip: string }
    expect(body.ip).toBe('203.0.113.7')
    expect(body.headers['x-shade-proxy-secret']).toBeUndefined()
    expect(body.headers['x-shade-client-ip']).toBe('203.0.113.7')
  })

  it('keeps idempotency keys apart per account, so one never replays another\'s answer', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.9')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.10')
    const order = (cookie: string) => call(api, 'POST', '/account-echo/order', { cookie, body: { sku: 'A-1' }, headers: { 'idempotency-key': 'same-key-123' } })
    expect(await (await order(ann)).json()).toEqual({ for: 'ann@example.test' })
    const replay = await order(ann)
    expect(replay.headers.get('idempotent-replayed')).toBe('true')
    expect(await (await order(bob)).json()).toEqual({ for: 'bob@example.test' })
  })

  it('sends the session cookie cross-origin for the site\'s own origin only', async () => {
    await test.owner.insert(tables.frontends).values({ name: 'App', origin: 'https://app.example.test' })
    const api = app()
    const preflight = (path: string, origin: string, method = 'POST') => api.request(`/api/v1/account${path}`, {
      method: 'OPTIONS',
      headers: { 'origin': origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type', 'x-forwarded-for': '203.0.113.11' }
    })
    const site = await preflight('/account-probe/notes', SITE)
    expect(site.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(site.headers.get('access-control-allow-credentials')).toBe('true')
    expect((await preflight('/account-probe/notes/x', SITE, 'DELETE')).headers.get('access-control-allow-methods')).toContain('DELETE')
    // Another frontend may call the public routes, never with the account's cookie; another site gets nothing.
    expect((await preflight('/account-probe/notes', 'https://app.example.test')).headers.get('access-control-allow-origin')).toBeNull()
    expect((await preflight('/account-probe/notes', 'https://evil.example')).headers.get('access-control-allow-origin')).toBeNull()
    // A public route: the site's pages call it with credentials (a route call sends them whatever the route, decision
    // 0015); another frontend without.
    const ping = await preflight('/account-probe/ping', SITE, 'GET')
    expect(ping.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(ping.headers.get('access-control-allow-credentials')).toBe('true')
    const other = await preflight('/account-probe/ping', 'https://app.example.test', 'GET')
    expect(other.headers.get('access-control-allow-origin')).toBe('https://app.example.test')
    expect(other.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('describes the plugins\' account routes in the OpenAPI document, under the account\'s session', async () => {
    const doc = await (await app().request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { tags: string[], security: unknown[], requestBody?: { content: Record<string, { schema: unknown }> }, parameters?: { name: string }[] }>>, tags: { name: string }[] }
    const notes = doc.paths['/api/v1/account/account-probe/notes']!
    expect(notes.get).toMatchObject({ tags: ['InstalledModule: account-probe'], security: [{ accountSession: [] }] })
    expect(notes.post!.requestBody?.content['application/json']?.schema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } })
    expect(doc.paths['/api/v1/account/account-probe/notes/{id}']!.delete!.parameters).toEqual([expect.objectContaining({ name: 'id' })])
    expect(doc.paths['/api/v1/account/account-probe/ping']!.get!.security).toEqual([])
    expect(doc.tags.map(tag => tag.name)).toContain('InstalledModule: account-probe')
    // What a route says it answers is described too.
    const greeting = doc.paths['/api/v1/account/account-echo/greeting']!.get as unknown as { responses: Record<string, { content?: Record<string, { schema: unknown }> }> }
    expect(greeting.responses['2XX']?.content?.['application/json']?.schema).toMatchObject({ type: 'object', properties: { text: { type: 'string' }, count: { type: 'number' } } })
    // Editors' routes stay out.
    expect(doc.paths['/api/v1/account/account-echo/editors']).toBeUndefined()
  })

  it('never lets an account or token route be cached, even with a cache that got past the loader and headers of its own (decision 0013 point 18)', async () => {
    // The loader refuses a cache on these routes; put one on as if a route had got past it.
    const routes = [...loaded.routes.values()].filter(({ plugin, route }) => plugin === 'account-echo' && ['/greedy', '/export'].includes(route.path))
    expect(routes).toHaveLength(2)
    for (const { route } of routes) route.cache = { maxAgeSeconds: 600 }
    onTestFinished(() => {
      for (const { route } of routes) delete route.cache
    })
    const api = app()

    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.13')
    const mine = await call(api, 'GET', '/account-echo/greedy', { cookie })
    expect(mine.status).toBe(200)
    expect(await mine.json()).toEqual({ mine: true })
    expect(mine.headers.get('cache-control')).toBe('no-store')
    for (const name of ['cdn-cache-control', 'surrogate-control', 'expires']) expect(mine.headers.get(name), name).toBeNull()

    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const admin = await createTeamMember(system, { email: 'cache-admin@example.test', name: 'Admin', role: 'admin', password: TEST_PASSWORD })
    const token = await createApiToken(system, { name: 'build', kind: 'read', teamMemberId: admin.id })
    const exported = await api.request('/api/packages/account-echo/export', { headers: { 'authorization': `Bearer ${token.raw}`, 'x-forwarded-for': '203.0.113.14' } })
    expect(exported.status).toBe(200)
    expect(exported.headers.get('cache-control')).toBe('no-store')
    for (const name of ['cdn-cache-control', 'surrogate-control', 'expires']) expect(exported.headers.get(name), name).toBeNull()
  })

  it('refuses an automation token on a personal route, which other session routes take (D7)', async () => {
    const api = app()
    const system = { db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', rebuild: { request: () => {}, flush: async () => {} } } as unknown as ServiceContext
    const admin = await createTeamMember(system, { email: 'personal-admin@example.test', name: 'Admin', role: 'admin', password: TEST_PASSWORD })
    // The admin's own automation token, within the admin's rights.
    const own = { ...system, actor: { id: admin.id, role: 'admin', name: 'Admin' }, via: 'admin' } as unknown as ServiceContext
    const token = await createApiToken(own, { name: 'script', kind: 'automation', actions: ['packages.read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })
    const headers = { 'x-forwarded-for': '203.0.113.15' }
    const byToken = (path: string) => api.request(`/api/packages/account-echo${path}`, { headers: { ...headers, authorization: `Bearer ${token.raw}` } })
    expect((await byToken('/editors')).status).toBe(200)
    const refused = await byToken('/personal')
    expect(refused.status).toBe(401)
    expect(await refused.json()).toMatchObject({ error: { key: 'api.errors.sessionOnly' } })
    // A team member's session reaches it as any session route (the forms module's browser test takes its CSV so).
  })

  it('finds an account\'s rows with their data and erases them with it', async () => {
    const api = app()
    const cookie = await signedIn(api, 'ann@example.test', '203.0.113.12')
    await call(api, 'POST', '/account-probe/notes', { cookie, body: { text: 'Mine' } })
    const own = await (await call(api, 'GET', '/data', { cookie })).json() as { kinds: { key: string, records: unknown[] }[] }
    expect(own.kinds.find(kind => kind.key === 'account-probe.notes')?.records).toMatchObject([{ text: 'Mine' }])

    const admin: ServiceContext = { ...baseContext(testRuntime(), 'admin'), db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' } }
    const erased = await erasePersonalData(admin, { email: 'ann@example.test' })
    expect(erased.deleted['account-account']).toBe(1)
    expect(await test.owner.$count(tables.accounts)).toBe(0)
    expect(await notesCount()).toBe(0)
  })
})
