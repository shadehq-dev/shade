import * as tables from '@shadestack/core/tables'
import { forPlugin, liveChannel, notFound, sendLiveUpdate } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, loadPlugins, type LoadedPlugins } from '@shadestack/core/plugins'
import { and, eq } from 'drizzle-orm'
import * as z from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import type { RedisPorts } from '../../src/redis/driver'
import { memoryRedis } from '../testing/redis'
import { baseContext } from '../../src/http/context'
import { LIVE_STREAMS_PER_IP } from '../../src/http/live'
import { loadConfig } from '../../src/config'

const SITE = 'https://www.example.test'
const notes = new Map([['n1', 'draft'], ['n2', 'draft']])

const live = definePlugin({
  name: 'live-echo',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { live: { need: 'optional' } },
  server: {
    routes: [
      {
        method: 'GET',
        path: '/note',
        auth: 'public',
        rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
        answer: z.object({ status: z.string() }),
        live: request => `note:${String(request.query.id)}`,
        handler: async (_ctx, request) => {
          const status = notes.get(String(request.query.id))
          if (!status) throw notFound('No such note')
          return { status }
        }
      },
      { method: 'GET', path: '/mine', auth: 'user', answer: z.object({ status: z.string() }), live: () => 'mine', handler: async () => ({ status: 'mine' }) },
      // As an untrusted plugin's route answers (decision 0028): a whole Response of its own.
      {
        method: 'GET',
        path: '/raw',
        auth: 'public',
        rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
        answer: z.object({}),
        live: () => 'raw',
        handler: async () => new Response(JSON.stringify({ status: 'raw' }), { headers: { 'content-type': 'application/json' } })
      }
    ]
  }
})

describe.skipIf(!TEST_DATABASE_URL)('live updates of plugins’ route answers (decision 0010 point 24)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedPlugins

  beforeAll(async () => {
    test = await createTestDatabase()
    loaded = await loadPlugins([live], { db: test.db, migrate: true })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    redis = memoryRedis()
    await test.db.delete(tables.pluginCapabilities).where(eq(tables.pluginCapabilities.plugin, 'live-echo'))
    await test.db.insert(tables.pluginCapabilities).values({ plugin: 'live-echo', capability: 'live', state: 'active' })
  })

  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }), { redis })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => loaded })
    return { api: createApp(runtime), ctx: forPlugin(baseContext(runtime, 'api'), 'live-echo'), core: baseContext(runtime, 'api') }
  }

  const stream = (api: ReturnType<typeof app>['api'], path: string, ip = '203.0.113.80') =>
    api.request(`/api/v1/user/live-echo${path}`, { headers: { 'accept': 'text/event-stream', 'x-forwarded-for': ip, 'origin': SITE } })

  /** The events read until `name` comes (or the stream ends). */
  async function until(reader: ReadableStreamDefaultReader<Uint8Array>, name: string): Promise<string> {
    let text = ''
    const decoder = new TextDecoder()
    while (!text.includes(`event: ${name}`)) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
    return text
  }

  it('streams a topic\'s updates to whoever may read the route, after the route ran, and only that topic\'s', async () => {
    const { api, ctx } = app()
    const response = await stream(api, '/note?id=n1')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const reader = response.body!.getReader()
    expect(await until(reader, 'ready')).toContain('retry: 5000')
    // Another note's update is not this page's; its own says only "ask again".
    await sendLiveUpdate(ctx, 'note:n2')
    await sendLiveUpdate(ctx, 'note:n1')
    const text = await until(reader, 'changed')
    expect(text).toContain('event: changed\ndata: {}')
    expect(text.match(/event: changed/g)).toHaveLength(1)
    await reader.cancel()
    // The same address without asking for a stream gets the answer, as before.
    const plain = await api.request('/api/v1/user/live-echo/note?id=n1', { headers: { 'x-forwarded-for': '203.0.113.80' } })
    expect(await plain.json()).toEqual({ status: 'draft' })
  })

  it('streams a route that answers a whole Response, as an untrusted plugin\'s do, and passes the Response on otherwise (decision 0028)', async () => {
    const { api, ctx } = app()
    const response = await stream(api, '/raw')
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body!.getReader()
    await until(reader, 'ready')
    await sendLiveUpdate(ctx, 'raw')
    expect(await until(reader, 'changed')).toContain('event: changed')
    await reader.cancel()
    const plain = await api.request('/api/v1/user/live-echo/raw', { headers: { 'x-forwarded-for': '203.0.113.80' } })
    expect(await plain.json()).toEqual({ status: 'raw' })
  })

  it('opens no stream for a call the route refuses, nor for one a user route doesn\'t let in', async () => {
    const { api } = app()
    expect((await stream(api, '/note?id=gone')).status).toBe(404)
    expect((await stream(api, '/mine')).status).toBe(401)
  })

  it('answers as usual while the optional live capability is off, and keeps how many streams one address opens in check', async () => {
    const { api } = app()
    await test.db.update(tables.pluginCapabilities).set({ state: 'skipped', reason: 'admin' }).where(and(eq(tables.pluginCapabilities.plugin, 'live-echo'), eq(tables.pluginCapabilities.capability, 'live')))
    const off = await stream(api, '/note?id=n1')
    expect(off.headers.get('content-type')).toContain('application/json')
    await test.db.update(tables.pluginCapabilities).set({ state: 'active' })
    const open = await Promise.all(Array.from({ length: LIVE_STREAMS_PER_IP }, () => stream(api, '/note?id=n1', '203.0.113.81')))
    expect(open.map(response => response.status)).toEqual(open.map(() => 200))
    expect((await stream(api, '/note?id=n1', '203.0.113.81')).status).toBe(429)
    // Another address is not held back by this one; a stream closed makes room again.
    const other = await stream(api, '/note?id=n1', '203.0.113.82')
    expect(other.status).toBe(200)
    await other.body!.cancel()
    await open[0]!.body!.cancel()
    await new Promise(resolve => setTimeout(resolve, 10))
    const again = await stream(api, '/note?id=n1', '203.0.113.81')
    expect(again.status).toBe(200)
    await Promise.all([again, ...open.slice(1)].map(response => response.body!.cancel()))
  })

  it('sends only a plugin\'s own topics, from its own context, with a topic of the allowed letters', async () => {
    const { ctx, core } = app()
    const heard: string[] = []
    await redis.ports.messages.subscribe(liveChannel('live-echo', 'note:n1'), message => heard.push(message.kind))
    await sendLiveUpdate(ctx, 'note:n1')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(heard).toEqual(['changed'])
    await expect(sendLiveUpdate(ctx, 'note n1')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendLiveUpdate(ctx, 'x'.repeat(201))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendLiveUpdate(core, 'note:n1')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
