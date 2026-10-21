import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/tables'
import { createVisitorAuth, giveVisitorGroup, takeVisitorGroup, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, loadDevPlugins, loadPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
import { assignVisitorGroup } from '@shadestack/plugin-sdk/server'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { createRuntime } from '../bootstrap/runtime'
import { baseContext } from '../http/context'
import { loadConfig } from '../config'

/*
 * Visitor groups (decision 0011), end to end on the real app: core's visitor-probe fixture (helpers read a place's
 * tasks, keepers also give the helper group there), a plugin that builds on it, and plugins that try to give groups
 * they may not. Each test is a row of 0011's threat model.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../shade/kernel/plugins/fixtures', import.meta.url))

/** Requires the probe and checks what its helpers may do, through the group the probe shares. */
const reader = definePlugin({
  name: 'probe-reader',
  version: '1.0.0',
  description: 'Test only',
  requires: { 'visitor-probe': '^0.1.0' },
  server: { routes: [{ method: 'GET', path: '/tasks', auth: { visitor: 'visitor-probe:tasks.read' }, handler: async (_ctx, request) => ({ groups: request.visitor?.groups }) }] }
})

/** Has a group but nothing that assigns it, and tries to give it, and the probe's, all the same. */
const flat = definePlugin({
  name: 'flat-groups',
  version: '1.0.0',
  description: 'Test only',
  visitorGroups: { fan: { abilities: ['cheer'] } },
  server: {
    routes: [{
      method: 'POST',
      path: '/give',
      auth: { visitor: 'cheer' },
      handler: async (ctx, request) => assignVisitorGroup(ctx, request.visitor, request.body as never)
    }]
  }
})

/**
 * Has leads who assign crew, and tries to give crew as a lead without being one: from a public route (as a job would,
 * with no visitor) and from a visitor route, both naming the giver from the request body.
 */
const forger = definePlugin({
  name: 'forger',
  version: '1.0.0',
  description: 'Test only',
  visitorGroups: { crew: { abilities: ['work'] }, lead: { includes: ['crew'], assigns: ['crew'] } },
  server: {
    routes: [
      { method: 'POST', path: '/public-give', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async (ctx, request) => {
        const body = request.body as { by: { id: string }, change: never }
        return assignVisitorGroup(ctx, body.by, body.change)
      } },
      { method: 'POST', path: '/give', auth: 'visitor', handler: async (ctx, request) => {
        const body = request.body as { by?: { id: string }, change: never }
        return assignVisitorGroup(ctx, body.by ?? request.visitor, body.change)
      } }
    ]
  }
})

describe.skipIf(!TEST_DATABASE_URL)('visitor groups on plugins’ visitor routes (decision 0011)', () => {
  let test: TestDatabase
  let loaded: LoadedPlugins
  let places: { a: string, b: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevPlugins([`${fixtures}/visitor-probe`])
    loaded = await loadPlugins([probe!.plugin, reader, flat, forger], { db: test.db, migrate: true, pluginsDir: fixtures })
    const rows = await test.db.execute<{ id: string, name: string }>(sql`insert into visitor_probe_places (name) values ('Zuid'), ('Noord') returning id, name`)
    places = { a: rows.find(row => row.name === 'Zuid')!.id, b: rows.find(row => row.name === 'Noord')!.id }
    await test.db.execute(sql`insert into visitor_probe_tasks (place_id, text) values (${places.a}, 'Zuid: sweep the floor'), (${places.b}, 'Noord: paint the gate')`)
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

  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }))
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
    const visitorAuth = createVisitorAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.visitorUrl, siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.defineProperty(runtime, 'visitorAuth', { value: visitorAuth })
    return Object.assign(createApp(runtime), { runtime })
  }
  /** An admin on the visitor's screen, through core's services. */
  const admin = (api: ReturnType<typeof app>): ServiceContext => ({ ...baseContext(api.runtime, 'admin'), actor: { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'CLI' } })

  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

  /** Signs a visitor up, confirms the address and signs them in: their id and session cookie. */
  async function signedIn(api: ReturnType<typeof app>, email: string, ip: string): Promise<{ id: string, cookie: string }> {
    const headers = { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip }
    expect((await api.request('/api/v1/visitor/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: email.split('@')[0], email, password: 'een-lang-wachtwoord' }) })).ok).toBe(true)
    await test.db.update(tables.visitors).set({ emailVerified: true }).where(eq(tables.visitors.email, email))
    const signIn = await api.request('/api/v1/visitor/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email, password: 'een-lang-wachtwoord' }) })
    expect(signIn.ok).toBe(true)
    const [row] = await test.db.select({ id: tables.visitors.id }).from(tables.visitors).where(eq(tables.visitors.email, email))
    return { id: row!.id, cookie: cookiesOf(signIn) }
  }

  const call = (api: ReturnType<typeof app>, method: string, path: string, cookie: string, body?: unknown) =>
    api.request(`/api/v1/visitor${path}`, { method, headers: { 'x-forwarded-for': '203.0.113.60', 'origin': SITE, cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  const tasks = async (api: ReturnType<typeof app>, cookie: string) => {
    const res = await call(api, 'GET', '/visitor-probe/tasks', cookie)
    return res.ok ? (await res.json() as { text: string }[]).map(task => task.text) : res.status
  }

  it('answers 403 before the handler to a visitor without the group, and lets a member in', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.11')
    const refused = await call(api, 'GET', '/visitor-probe/tasks', ann.cookie)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
    expect((await call(api, 'GET', '/visitor-probe/members/ping', ann.cookie)).status).toBe(403)
    // Without a session at all it is still 401: who you are comes first.
    expect((await call(api, 'GET', '/visitor-probe/tasks', '')).status).toBe(401)

    await giveVisitorGroup(admin(api), ann.id, { group: 'visitor-probe:member' })
    const ping = await call(api, 'GET', '/visitor-probe/members/ping', ann.cookie)
    expect(ping.status).toBe(200)
    expect(await ping.json()).toEqual({ pong: true, groups: [{ group: 'member', scope: null, abilities: ['ping'] }] })
    // A member's ability is not a helper's.
    expect((await call(api, 'GET', '/visitor-probe/tasks', ann.cookie)).status).toBe(403)
  })

  it('keeps a helper of one place to that place’s rows (inScope): the route’s ability alone is not enough', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.12')
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.13')
    await giveVisitorGroup(admin(api), hal.id, { group: 'visitor-probe:helper', scope: places.a })
    await giveVisitorGroup(admin(api), kim.id, { group: 'visitor-probe:keeper', scope: places.b })
    expect(await tasks(api, hal.cookie)).toEqual(['Zuid: sweep the floor'])
    // A keeper has what a helper has (includes), in their own place.
    expect(await tasks(api, kim.cookie)).toEqual(['Noord: paint the gate'])
  })

  it('refuses a removed member at once, with the session they still have', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.14')
    const [given] = await giveVisitorGroup(admin(api), hal.id, { group: 'visitor-probe:helper', scope: places.a })
    expect(await tasks(api, hal.cookie)).toEqual(['Zuid: sweep the floor'])
    await takeVisitorGroup(admin(api), hal.id, given!.id)
    expect(await tasks(api, hal.cookie)).toBe(403)
  })

  it('lets a keeper give the helper group in their own place only, never their own level, another plugin’s group or to themselves', async () => {
    const api = app()
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.15')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.16')
    await giveVisitorGroup(admin(api), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    const give = (body: unknown) => call(api, 'POST', '/visitor-probe/groups', kim.cookie, body)

    expect(await (await give({ email: 'bob@example.test', place: places.a })).json()).toEqual({ changed: true })
    expect(await tasks(api, bob.cookie)).toEqual(['Zuid: sweep the floor'])
    expect((await give({ email: 'bob@example.test', place: places.b })).status).toBe(403)
    expect((await give({ email: 'bob@example.test', group: 'keeper', place: places.a })).status).toBe(403)
    expect((await give({ email: 'bob@example.test', group: 'flat-groups:fan' })).status).toBe(403)
    expect((await give({ email: 'kim@example.test', place: places.a })).status).toBe(403)
    // Bob, a helper, cannot reach the keepers' route at all.
    expect((await call(api, 'POST', '/visitor-probe/groups', bob.cookie, { email: 'kim@example.test', place: places.a })).status).toBe(403)
    expect(await (await give({ email: 'bob@example.test', place: places.a, take: true })).json()).toEqual({ changed: true })
    expect(await tasks(api, bob.cookie)).toBe(403)
  })

  it('refuses a plugin without assigns giving groups, its own or another plugin’s', async () => {
    const api = app()
    const fan = await signedIn(api, 'fan@example.test', '203.0.113.17')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.18')
    await giveVisitorGroup(admin(api), fan.id, { group: 'flat-groups:fan' })
    expect((await call(api, 'POST', '/flat-groups/give', fan.cookie, { visitor: { id: bob.id }, group: 'fan' })).status).toBe(403)
    expect((await call(api, 'POST', '/flat-groups/give', fan.cookie, { visitor: { id: bob.id }, group: 'visitor-probe:helper', scope: places.a })).status).toBe(403)
    expect(await test.db.select().from(tables.visitorMemberships).where(eq(tables.visitorMemberships.visitorId, bob.id))).toEqual([])
  })

  it('gives groups only as the visitor who called the route: never from a public route, nor as a lead named in the body', async () => {
    const api = app()
    const lea = await signedIn(api, 'lea@example.test', '203.0.113.23')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.24')
    const cy = await signedIn(api, 'cy@example.test', '203.0.113.25')
    await giveVisitorGroup(admin(api), lea.id, { group: 'forger:lead' })
    const change = { visitor: { id: cy.id }, group: 'crew' }
    expect((await call(api, 'POST', '/forger/public-give', '', { by: { id: lea.id }, change })).status).toBe(403)
    expect((await call(api, 'POST', '/forger/give', bob.cookie, { by: { id: lea.id }, change })).status).toBe(403)
    expect(await test.db.select().from(tables.visitorMemberships).where(eq(tables.visitorMemberships.visitorId, cy.id))).toEqual([])
    // Lea herself, on her own request, may.
    expect(await (await call(api, 'POST', '/forger/give', lea.cookie, { change })).json()).toEqual({ changed: true })
  })

  it('closes a route whose ability SHADE cannot read, instead of letting every signed-in visitor in', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.26')
    await giveVisitorGroup(admin(api), ann.id, { group: 'visitor-probe:member' })
    // The loader refuses such a route; here one reaches the dispatcher all the same.
    const routes = new Map(loaded.routes)
    routes.set('GET /visitor-probe/odd', { plugin: 'visitor-probe', route: { method: 'GET', path: '/odd', auth: { visitor: 123 } as never, handler: async () => ({ reached: true }) } })
    Object.assign(api.runtime, { plugins: async () => ({ ...loaded, routes }) })
    expect((await call(api, 'GET', '/visitor-probe/odd', ann.cookie)).status).toBe(403)
    expect((await call(api, 'GET', '/visitor-probe/members/ping', ann.cookie)).status).toBe(200)
  })

  it('treats a route that needs an ability as a visitor route: the site’s credentialed CORS, the admin mount’s 404 and the OpenAPI document', async () => {
    const api = app()
    const preflight = await api.request('/api/v1/visitor/visitor-probe/groups', {
      method: 'OPTIONS',
      headers: { 'origin': SITE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type', 'x-forwarded-for': '203.0.113.21' }
    })
    expect(preflight.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true')
    expect((await api.request('/api/plugins/visitor-probe/tasks', { headers: { 'x-forwarded-for': '203.0.113.22' } })).status).toBe(404)
    const doc = await (await api.request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { security: unknown[] }>> }
    expect(doc.paths['/api/v1/visitor/visitor-probe/tasks']?.get?.security).toEqual([{ visitorSession: [] }])
    expect(doc.paths['/api/v1/visitor/visitor-probe/groups']?.post?.security).toEqual([{ visitorSession: [] }])
  })

  it('shows a plugin another plugin’s groups only when it requires it and that plugin shares them', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.19')
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.20')
    await giveVisitorGroup(admin(api), hal.id, { group: 'visitor-probe:helper', scope: places.a })
    await giveVisitorGroup(admin(api), kim.id, { group: 'visitor-probe:keeper', scope: places.a })
    const seen = await call(api, 'GET', '/probe-reader/tasks', hal.cookie)
    expect(seen.status).toBe(200)
    expect(await seen.json()).toEqual({ groups: [{ group: 'visitor-probe:helper', scope: places.a, abilities: ['visitor-probe:tasks.read'] }] })
    // The keeper group is the probe's own, not shared: to the reader a keeper has no group at all.
    expect((await call(api, 'GET', '/probe-reader/tasks', kim.cookie)).status).toBe(403)
    // The flat plugin requires nothing: the probe's groups give nothing on its routes.
    expect((await call(api, 'POST', '/flat-groups/give', hal.cookie, {})).status).toBe(403)
  })
})
