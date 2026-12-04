import { fileURLToPath } from 'node:url'
import * as tables from '@shadestack/core/testing'
import { giveAccountRole, takeAccountRole, type ServiceContext } from '@shadestack/core/services'
import { toAccountId } from '@shadestack/core/schema'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadDevModules, loadModules, type LoadedModules } from '@shadestack/core/installed'
import { defineModule } from '@shadestack/core/testing'
import { assignAccountRole } from '@shadestack/module-sdk/server'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { createApp } from '../../../src/bootstrap/app.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { baseContext } from '../../../src/http/context.ts'
import { testRuntimeOn } from '../../testing/app.ts'
import { signUpAccount } from '../../testing/auth.ts'

/*
 * Account roles (decision 0009), end to end on the real app: core's account-probe fixture (helpers read a place's
 * tasks, keepers also give the helper role there), a module that builds on it, and modules that try to give roles
 * they may not. Each test is a row of 0009's threat model.
 */

const SITE = 'https://www.example.test'
const fixtures = fileURLToPath(new URL('../../../../../shade/test/testing/fixtures/modules', import.meta.url))

/** Requires the probe and checks what its helpers may do, through the role the probe shares. */
const reader = defineModule({
  name: 'probe-reader',
  version: '1.0.0',
  description: 'Test only',
  requires: { 'account-probe': '^0.1.0' },
  server: { routes: [{ method: 'GET', path: '/tasks', auth: { account: 'account-probe:tasks.read' }, handler: async (_ctx, request) => ({ roles: request.account?.roles }) }] }
})

/** Has a role but nothing that can give it, and tries to give it, and the probe's, all the same. */
const flat = defineModule({
  name: 'flat-roles',
  version: '1.0.0',
  description: 'Test only',
  accounts: { roles: { fan: { can: ['cheer'] } } },
  server: {
    routes: [{
      method: 'POST',
      path: '/give',
      auth: { account: 'cheer' },
      handler: async (ctx, request) => assignAccountRole(ctx, request.account, request.body as never)
    }]
  }
})

/**
 * Has leads who can give crew, and tries to give crew as a lead without being one: from a public route (as a schedule would,
 * with no account) and from an account route, both naming the giver from the request body.
 */
const forger = defineModule({
  name: 'forger',
  version: '1.0.0',
  description: 'Test only',
  accounts: { roles: { crew: { can: ['work'] }, lead: { includes: ['crew'], can: [{ ability: 'accounts.roles.give', roles: ['crew'] }] } } },
  server: {
    routes: [
      { method: 'POST', path: '/public-give', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async (ctx, request) => {
        const body = request.body as { by: { id: string }, change: never }
        return assignAccountRole(ctx, body.by, body.change)
      } },
      { method: 'POST', path: '/give', auth: 'account', handler: async (ctx, request) => {
        const body = request.body as { by?: { id: string }, change: never }
        return assignAccountRole(ctx, body.by ?? request.account, body.change)
      } }
    ]
  }
})

describe('account roles on plugins’ account routes (decision 0009)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedModules
  let places: { a: string, b: string }

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/account-probe`])
    loaded = await loadModules([probe!.plugin, reader, flat, forger], { db: test.db, owner: test.owner, migrate: true, modulesDir: fixtures })
    const rows = await test.owner.execute<{ id: string, name: string }>(sql`insert into account_probe_places (name) values ('Zuid'), ('Noord') returning id, name`)
    places = { a: rows.find(row => row.name === 'Zuid')!.id, b: rows.find(row => row.name === 'Noord')!.id }
    await test.owner.execute(sql`insert into account_probe_tasks (place_id, text) values (${places.a}, 'Zuid: sweep the floor'), (${places.b}, 'Noord: paint the gate')`)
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

  function app() {
    const runtime = testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded, accountAuth: true })
    return Object.assign(createApp(runtime), { runtime })
  }
  /** An admin on the account's screen, through core's services. */
  const admin = (api: ReturnType<typeof app>): ServiceContext => ({ ...baseContext(api.runtime, 'admin'), actor: { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'CLI' } })

  /** Signs an account up, confirms the address and signs them in: their id and session cookie. */
  async function signedIn(api: ReturnType<typeof app>, email: string, ip: string): Promise<{ id: string, cookie: string }> {
    const { cookie } = await signUpAccount(api.request.bind(api), test.db, email, { 'origin': SITE, 'x-forwarded-for': ip })
    const [row] = await test.owner.select({ id: tables.accounts.id }).from(tables.accounts).where(eq(tables.accounts.email, email))
    return { id: row!.id, cookie }
  }

  const call = (api: ReturnType<typeof app>, method: string, path: string, cookie: string, body?: unknown) =>
    api.request(`/api/v1/account${path}`, { method, headers: { 'x-forwarded-for': '203.0.113.60', 'origin': SITE, cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  const tasks = async (api: ReturnType<typeof app>, cookie: string) => {
    const res = await call(api, 'GET', '/account-probe/tasks', cookie)
    return res.ok ? (await res.json() as { text: string }[]).map(task => task.text) : res.status
  }

  it('answers 403 before the handler to an account without the role, and lets a member in', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.11')
    const refused = await call(api, 'GET', '/account-probe/tasks', ann.cookie)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
    expect((await call(api, 'GET', '/account-probe/members/ping', ann.cookie)).status).toBe(403)
    // Without a session at all it is still 401: who you are comes first.
    expect((await call(api, 'GET', '/account-probe/tasks', '')).status).toBe(401)

    await giveAccountRole(admin(api), toAccountId(ann.id)!, { role: 'account-probe:member' })
    const ping = await call(api, 'GET', '/account-probe/members/ping', ann.cookie)
    expect(ping.status).toBe(200)
    expect(await ping.json()).toEqual({ pong: true, roles: [{ role: 'member', scope: null, abilities: ['ping'] }] })
    // A member's ability is not a helper's.
    expect((await call(api, 'GET', '/account-probe/tasks', ann.cookie)).status).toBe(403)
  })

  it('keeps a helper of one place to that place’s rows (inScope): the route’s ability alone is not enough', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.12')
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.13')
    await giveAccountRole(admin(api), toAccountId(hal.id)!, { role: 'account-probe:helper', scope: places.a })
    await giveAccountRole(admin(api), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.b })
    expect(await tasks(api, hal.cookie)).toEqual(['Zuid: sweep the floor'])
    // A keeper has what a helper has (includes), in their own place.
    expect(await tasks(api, kim.cookie)).toEqual(['Noord: paint the gate'])
  })

  it('refuses a removed member at once, with the session they still have', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.14')
    const [given] = await giveAccountRole(admin(api), toAccountId(hal.id)!, { role: 'account-probe:helper', scope: places.a })
    expect(await tasks(api, hal.cookie)).toEqual(['Zuid: sweep the floor'])
    await takeAccountRole(admin(api), toAccountId(hal.id)!, given!.id)
    expect(await tasks(api, hal.cookie)).toBe(403)
  })

  it('lets a keeper give the helper role in their own place only, never their own level, another plugin’s role or to themselves', async () => {
    const api = app()
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.15')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.16')
    await giveAccountRole(admin(api), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    const give = (body: unknown) => call(api, 'POST', '/account-probe/roles', kim.cookie, body)

    expect(await (await give({ email: 'bob@example.test', place: places.a })).json()).toEqual({ changed: true })
    expect(await tasks(api, bob.cookie)).toEqual(['Zuid: sweep the floor'])
    expect((await give({ email: 'bob@example.test', place: places.b })).status).toBe(403)
    expect((await give({ email: 'bob@example.test', role: 'keeper', place: places.a })).status).toBe(403)
    expect((await give({ email: 'bob@example.test', role: 'flat-roles:fan' })).status).toBe(403)
    expect((await give({ email: 'kim@example.test', place: places.a })).status).toBe(403)
    // Bob, a helper, cannot reach the keepers' route at all.
    expect((await call(api, 'POST', '/account-probe/roles', bob.cookie, { email: 'kim@example.test', place: places.a })).status).toBe(403)
    expect(await (await give({ email: 'bob@example.test', place: places.a, take: true })).json()).toEqual({ changed: true })
    expect(await tasks(api, bob.cookie)).toBe(403)
  })

  it('refuses a plugin without accounts.roles.give giving roles, its own or another plugin’s', async () => {
    const api = app()
    const fan = await signedIn(api, 'fan@example.test', '203.0.113.17')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.18')
    await giveAccountRole(admin(api), toAccountId(fan.id)!, { role: 'flat-roles:fan' })
    expect((await call(api, 'POST', '/flat-roles/give', fan.cookie, { account: { id: bob.id }, role: 'fan' })).status).toBe(403)
    expect((await call(api, 'POST', '/flat-roles/give', fan.cookie, { account: { id: bob.id }, role: 'account-probe:helper', scope: places.a })).status).toBe(403)
    expect(await test.owner.select().from(tables.accountRoles).where(eq(tables.accountRoles.accountId, bob.id))).toEqual([])
  })

  it('gives roles only as the account who called the route: never from a public route, nor as a lead named in the body', async () => {
    const api = app()
    const lea = await signedIn(api, 'lea@example.test', '203.0.113.23')
    const bob = await signedIn(api, 'bob@example.test', '203.0.113.24')
    const cy = await signedIn(api, 'cy@example.test', '203.0.113.25')
    await giveAccountRole(admin(api), toAccountId(lea.id)!, { role: 'forger:lead' })
    const change = { account: { id: cy.id }, role: 'crew' }
    expect((await call(api, 'POST', '/forger/public-give', '', { by: { id: lea.id }, change })).status).toBe(403)
    expect((await call(api, 'POST', '/forger/give', bob.cookie, { by: { id: lea.id }, change })).status).toBe(403)
    expect(await test.owner.select().from(tables.accountRoles).where(eq(tables.accountRoles.accountId, cy.id))).toEqual([])
    // Lea herself, on her own request, may.
    expect(await (await call(api, 'POST', '/forger/give', lea.cookie, { change })).json()).toEqual({ changed: true })
  })

  it('closes a route whose ability SHADE cannot read, instead of letting every account in', async () => {
    const api = app()
    const ann = await signedIn(api, 'ann@example.test', '203.0.113.26')
    await giveAccountRole(admin(api), toAccountId(ann.id)!, { role: 'account-probe:member' })
    // The loader refuses such a route; here one reaches the dispatcher all the same.
    const routes = new Map(loaded.routes)
    routes.set('GET /account-probe/odd', { plugin: 'account-probe', route: { method: 'GET', path: '/odd', auth: { account: 123 } as never, handler: async () => ({ reached: true }) } })
    Object.assign(api.runtime, { plugins: async () => ({ ...loaded, routes }) })
    expect((await call(api, 'GET', '/account-probe/odd', ann.cookie)).status).toBe(403)
    expect((await call(api, 'GET', '/account-probe/members/ping', ann.cookie)).status).toBe(200)
  })

  it('treats a route that needs an ability as an account route: the site’s credentialed CORS, the admin mount’s 404 and the OpenAPI document', async () => {
    const api = app()
    const preflight = await api.request('/api/v1/account/account-probe/roles', {
      method: 'OPTIONS',
      headers: { 'origin': SITE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type', 'x-forwarded-for': '203.0.113.21' }
    })
    expect(preflight.headers.get('access-control-allow-origin')).toBe(SITE)
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true')
    expect((await api.request('/api/packages/account-probe/tasks', { headers: { 'x-forwarded-for': '203.0.113.22' } })).status).toBe(404)
    const doc = await (await api.request('/api/v1/openapi.json')).json() as { paths: Record<string, Record<string, { security: unknown[] }>> }
    expect(doc.paths['/api/v1/account/account-probe/tasks']?.get?.security).toEqual([{ accountSession: [] }])
    expect(doc.paths['/api/v1/account/account-probe/roles']?.post?.security).toEqual([{ accountSession: [] }])
  })

  it('shows a plugin another plugin’s roles only when it requires it and that plugin shares them', async () => {
    const api = app()
    const hal = await signedIn(api, 'hal@example.test', '203.0.113.19')
    const kim = await signedIn(api, 'kim@example.test', '203.0.113.20')
    await giveAccountRole(admin(api), toAccountId(hal.id)!, { role: 'account-probe:helper', scope: places.a })
    await giveAccountRole(admin(api), toAccountId(kim.id)!, { role: 'account-probe:keeper', scope: places.a })
    const seen = await call(api, 'GET', '/probe-reader/tasks', hal.cookie)
    expect(seen.status).toBe(200)
    expect(await seen.json()).toEqual({ roles: [{ role: 'account-probe:helper', scope: places.a, abilities: ['account-probe:tasks.read'] }] })
    // The keeper role is the probe's own, not shared: to the reader a keeper has no role at all.
    expect((await call(api, 'GET', '/probe-reader/tasks', kim.cookie)).status).toBe(403)
    // The flat module requires nothing: the probe's roles give nothing on its routes.
    expect((await call(api, 'POST', '/flat-roles/give', hal.cookie, {})).status).toBe(403)
  })
})
