import { createHmac } from 'node:crypto'
import * as tables from '@shadestack/core/testing'
import { defineModule } from '@shadestack/core/testing'
import { SYSTEM_ACTOR_ID, updateModuleSettings } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadModules, type LoadedModules } from '@shadestack/core/installed'
import { and, eq } from 'drizzle-orm'
import * as z from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import { createApp } from '../../../src/bootstrap/app.ts'
import { baseContext } from '../../../src/http/context.ts'
import type { RedisPorts } from '../../../src/redis/driver.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testRuntimeOn } from '../../testing/app.ts'
import { signUpAccount } from '../../testing/auth.ts'

/*
 * How the dispatcher hands a request to a module's route and its answer back, end to end on the real app: the path at
 * the module's root, repeated query keys, a handler that answers nothing, an idempotent GET, a GET webhook, a realtime
 * route's topic, and the routes an optional capability takes away while it is off (decision 0011).
 */

const SITE = 'https://www.example.test'
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
const rateLimit = { limit: 100, windowMs: 60_000, key: 'ip' as const }
let counted = 0

const echo = defineModule({
  name: 'dispatch-echo',
  version: '1.0.0',
  description: 'Test only',
  settings: { fields: [{ kind: 'text', name: 'hookSecret', label: 'Signing secret' }], secrets: ['hookSecret'] },
  server: {
    routes: [
      { method: 'GET', path: '/', auth: 'public', rateLimit, handler: async () => ({ root: true }) },
      { method: 'GET', path: '/query', auth: 'public', rateLimit, handler: async (_ctx, request) => request.query },
      { method: 'GET', path: '/nothing', auth: 'public', rateLimit, handler: async () => undefined },
      { method: 'GET', path: '/nothing-declared', auth: 'public', rateLimit, answer: z.object({}), handler: async () => undefined },
      { method: 'GET', path: '/count', auth: 'public', rateLimit, idempotent: true, handler: async () => ({ count: ++counted }) },
      { method: 'GET', path: '/topic', auth: 'public', rateLimit, answer: z.object({}), realtime: () => 'echo', handler: async () => ({}) },
      { method: 'GET', path: '/bad-topic', auth: 'public', rateLimit, answer: z.object({}), realtime: () => 'not a topic', handler: async () => ({}) },
      {
        method: 'GET',
        path: '/no-topic',
        auth: 'public',
        rateLimit,
        answer: z.object({}),
        realtime: () => null,
        handler: async () => new Response('{"raw":true}', { headers: { 'content-type': 'application/json' } })
      },
      { method: 'GET', path: '/hook', auth: 'public', rateLimit, webhook: { scheme: 'standard', secret: 'hookSecret' }, handler: async () => ({ hooked: true }) }
    ]
  }
})

const optional = defineModule({
  name: 'dispatch-optional',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { http: { need: 'optional' }, accounts: { need: 'optional' } },
  server: {
    routes: [
      { method: 'GET', path: '/open', auth: 'public', rateLimit, handler: async () => ({ open: true }) },
      { method: 'GET', path: '/mine', auth: 'account', handler: async () => ({ mine: true }) },
      // An account route that counts its limit per address, not per account.
      { method: 'GET', path: '/by-address', auth: 'account', rateLimit, handler: async (_ctx, request) => ({ email: request.account?.email }) }
    ]
  }
})

describe('the plugin route dispatcher', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedModules
  let runtime: Runtime

  beforeAll(async () => {
    test = await createTestDatabase()
    loaded = await loadModules([echo, optional], { db: test.db, owner: test.owner, migrate: true })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    redis = memoryRedis()
    runtime = testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded, accountAuth: true })
    await test.owner.delete(tables.idempotencyKeys)
    await test.owner.delete(tables.providerSettings).where(eq(tables.providerSettings.name, 'accounts'))
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
    await test.owner.delete(tables.moduleCapabilities).where(eq(tables.moduleCapabilities.module, 'dispatch-optional'))
    await test.owner.insert(tables.moduleCapabilities).values([
      { module: 'dispatch-optional', capability: 'http', state: 'active' },
      { module: 'dispatch-optional', capability: 'accounts', state: 'active' }
    ])
  })

  const call = (path: string, headers: Record<string, string> = {}) =>
    createApp(runtime).request(`/api/v1/account${path}`, { headers: { 'x-forwarded-for': '203.0.113.70', 'origin': SITE, ...headers } })
  const skip = (capability: string) => test.owner.update(tables.moduleCapabilities).set({ state: 'skipped', reason: 'admin' })
    .where(and(eq(tables.moduleCapabilities.module, 'dispatch-optional'), eq(tables.moduleCapabilities.capability, capability)))

  it('runs the route at the plugin\'s root, and hands repeated query keys over as a list', async () => {
    expect(await (await call('/dispatch-echo')).json()).toEqual({ root: true })
    expect(await (await call('/dispatch-echo/query?tag=a&tag=b&one=1')).json()).toEqual({ tag: ['a', 'b'], one: '1' })
  })

  it('answers null for a handler that answers nothing, and an error where the route declares an answer', async () => {
    expect(await (await call('/dispatch-echo/nothing')).json()).toBeNull()
    // Null is not the object it declares: the module's bug, never sent (decision 0015).
    expect((await call('/dispatch-echo/nothing-declared')).status).toBe(500)
  })

  it('runs an idempotent GET once per Idempotency-Key, and needs the key', async () => {
    const first = await call('/dispatch-echo/count', { 'idempotency-key': 'count-key-1' })
    const again = await call('/dispatch-echo/count', { 'idempotency-key': 'count-key-1' })
    expect(await first.json()).toEqual(await again.json())
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect((await call('/dispatch-echo/count')).status).toBe(422)
  })

  it('checks a GET webhook\'s signature over its empty body', async () => {
    await updateModuleSettings({ ...baseContext(runtime, 'admin'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' } }, 'dispatch-echo', { values: { hookSecret: SECRET } })
    const t = String(Math.floor(Date.now() / 1000))
    const signature = createHmac('sha256', Buffer.from(SECRET.slice('whsec_'.length), 'base64')).update(`msg_get.${t}.`).digest('base64')
    const signed = await call('/dispatch-echo/hook', { 'webhook-id': 'msg_get', 'webhook-timestamp': t, 'webhook-signature': `v1,${signature}` })
    expect(signed.status).toBe(200)
    expect(await signed.json()).toEqual({ hooked: true })
    expect((await call('/dispatch-echo/hook', { 'webhook-id': 'msg_other', 'webhook-timestamp': t, 'webhook-signature': `v1,${signature}` })).status).toBe(401)
  })

  it('streams a realtime route\'s topic, refuses a topic that is not one, and passes a Response on when there is no topic', async () => {
    const stream = (path: string) => call(path, { accept: 'text/event-stream' })
    const open = await stream('/dispatch-echo/topic')
    expect(open.headers.get('content-type')).toContain('text/event-stream')
    await open.body!.cancel()
    // A request whose address SHADE cannot tell streams all the same.
    const unknown = await call('/dispatch-echo/topic', { 'accept': 'text/event-stream', 'x-forwarded-for': '' })
    expect(unknown.headers.get('content-type')).toContain('text/event-stream')
    await unknown.body!.cancel()
    expect((await stream('/dispatch-echo/bad-topic')).status).toBe(500)
    const raw = await stream('/dispatch-echo/no-topic')
    expect(raw.headers.get('content-type')).toContain('application/json')
    expect(await raw.json()).toEqual({ raw: true })
  })

  it('takes a plugin\'s routes away while its optional http capability is off, and its account routes while accounts is', async () => {
    expect(await (await call('/dispatch-optional/open')).json()).toEqual({ open: true })
    // On, an account route asks who is signed in.
    expect((await call('/dispatch-optional/mine')).status).toBe(401)
    const { cookie } = await signUpAccount(createApp(runtime).request.bind(createApp(runtime)), test.db, 'vera@example.org', { 'origin': SITE, 'x-forwarded-for': '203.0.113.70' })
    expect(await (await call('/dispatch-optional/by-address', { cookie })).json()).toEqual({ email: 'vera@example.org' })
    await skip('accounts')
    expect((await call('/dispatch-optional/mine')).status).toBe(404)
    expect((await call('/dispatch-optional/open')).status).toBe(200)
    await skip('http')
    expect((await call('/dispatch-optional/open')).status).toBe(404)
  })
})
