import * as tables from '@shadestack/core/testing'
import { forModule, realtimeChannel, notFound } from '@shadestack/core/services'
import { sendRealtimeUpdate, defineModule } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { loadModules, type LoadedModules } from '@shadestack/core/installed'
import { and, eq } from 'drizzle-orm'
import * as z from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { baseContext } from '../../src/http/context.ts'
import { endRealtimeStreams, reconnectRetryMs, REALTIME_STREAMS_PER_IP, openStreamEndings, streamLifetime } from '../../src/http/realtime.ts'
import { testRuntimeOn } from '../testing/app.ts'

const SITE = 'https://www.example.test'
const notes = new Map([['n1', 'draft'], ['n2', 'draft']])

const live = defineModule({
  name: 'live-echo',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { realtime: { need: 'optional' } },
  server: {
    routes: [
      {
        method: 'GET',
        path: '/note',
        auth: 'public',
        rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
        answer: z.object({ status: z.string() }),
        realtime: request => `note:${String(request.query.id)}`,
        handler: async (_ctx, request) => {
          const status = notes.get(String(request.query.id))
          if (!status) throw notFound('No such note')
          return { status }
        }
      },
      { method: 'GET', path: '/mine', auth: 'account', answer: z.object({ status: z.string() }), realtime: () => 'mine', handler: async () => ({ status: 'mine' }) },
      // As an untrusted module's route answers (decision 0011 point 21): a whole Response of its own.
      {
        method: 'GET',
        path: '/raw',
        auth: 'public',
        rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
        answer: z.object({}),
        realtime: () => 'raw',
        handler: async () => new Response(JSON.stringify({ status: 'raw' }), { headers: { 'content-type': 'application/json' } })
      },
      // A refusal answered as a Response, as an untrusted module's route refuses (security review S8).
      {
        method: 'GET',
        path: '/refused',
        auth: 'public',
        rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
        answer: z.object({}),
        realtime: () => 'refused',
        handler: async () => new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Not yours' } }), { status: 403, headers: { 'content-type': 'application/json' } })
      }
    ]
  }
})

describe('realtime updates of plugins’ route answers (decision 0014 point 11)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedModules

  beforeAll(async () => {
    test = await createTestDatabase()
    loaded = await loadModules([live], { db: test.db, owner: test.owner, migrate: true })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    redis = memoryRedis()
    await test.owner.delete(tables.moduleCapabilities).where(eq(tables.moduleCapabilities.module, 'live-echo'))
    await test.owner.insert(tables.moduleCapabilities).values({ module: 'live-echo', capability: 'realtime', state: 'active' })
  })

  function app() {
    const runtime = testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded })
    return { api: createApp(runtime), ctx: forModule(baseContext(runtime, 'api'), 'live-echo'), core: baseContext(runtime, 'api') }
  }

  const stream = (api: ReturnType<typeof app>['api'], path: string, ip = '203.0.113.80') =>
    api.request(`/api/v1/account/live-echo${path}`, { headers: { 'accept': 'text/event-stream', 'x-forwarded-for': ip, 'origin': SITE } })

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
    await sendRealtimeUpdate(ctx, 'note:n2')
    await sendRealtimeUpdate(ctx, 'note:n1')
    const text = await until(reader, 'changed')
    expect(text).toContain('event: changed\ndata: {}')
    expect(text.match(/event: changed/g)).toHaveLength(1)
    await reader.cancel()
    // The same address without asking for a stream gets the answer, as before.
    const plain = await api.request('/api/v1/account/live-echo/note?id=n1', { headers: { 'x-forwarded-for': '203.0.113.80' } })
    expect(await plain.json()).toEqual({ status: 'draft' })
  })

  it('takes streams during the drain, and opens none once the listener closed: 503, marked, and no slot taken', async () => {
    const runtime = testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded })
    const api = createApp(runtime)
    // Stopping, but still listening (the drain delay): a page that reconnects gets its stream as before.
    runtime.lifecycle.stopping = true
    const draining = await stream(api, '/note?id=n1')
    expect(draining.status).toBe(200)
    await draining.body!.cancel()
    runtime.lifecycle.closed = true
    const response = await stream(api, '/note?id=n1')
    expect(response.status).toBe(503)
    expect(response.headers.get('x-shade-unready')).toBe('stopping')
    // The address's slots are untouched: once running again, ten streams still open.
    runtime.lifecycle.stopping = false
    runtime.lifecycle.closed = false
    const opened = await Promise.all(Array.from({ length: REALTIME_STREAMS_PER_IP }, () => stream(api, '/note?id=n1')))
    expect(opened.map(res => res.status)).toEqual(Array(REALTIME_STREAMS_PER_IP).fill(200))
    await Promise.all(opened.map(res => res.body!.cancel()))
  })

  it('ends a stream whose Redis subscription came after the listener closed, with a reconnect, not after five minutes', async () => {
    const runtime = testRuntimeOn(test.db, { redis, site: SITE, plugins: loaded })
    const api = createApp(runtime)
    const subscribe = redis.ports.messages.subscribe.bind(redis.ports.messages)
    let letThrough!: () => void
    const gate = new Promise<void>(resolve => (letThrough = resolve))
    let waiting!: () => void
    const subscribing = new Promise<void>(resolve => (waiting = resolve))
    redis.ports.messages.subscribe = async (...args: Parameters<typeof subscribe>) => {
      waiting()
      await gate
      return subscribe(...args)
    }
    const pending = stream(api, '/note?id=n1')
    await subscribing
    // The stream passed the refusal and waits for Redis; the listener closes and the streams are told to reconnect.
    runtime.lifecycle.closed = true
    endRealtimeStreams()
    letThrough()
    const response = await pending
    expect(response.status).toBe(200)
    const text = await new Response(response.body).text()
    expect(text).toContain('event: ready')
    expect(text).toContain('event: reconnect')
    expect(Number(/event: reconnect[\s\S]*?retry: (\d+)/.exec(text)![1])).toBeGreaterThanOrEqual(500)
    redis.ports.messages.subscribe = subscribe
  })

  it('streams a route that answers a whole Response, as an untrusted plugin\'s do, and passes the Response on otherwise (decision 0011 point 21)', async () => {
    const { api, ctx } = app()
    const response = await stream(api, '/raw')
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body!.getReader()
    await until(reader, 'ready')
    await sendRealtimeUpdate(ctx, 'raw')
    expect(await until(reader, 'changed')).toContain('event: changed')
    await reader.cancel()
    const plain = await api.request('/api/v1/account/live-echo/raw', { headers: { 'x-forwarded-for': '203.0.113.80' } })
    expect(await plain.json()).toEqual({ status: 'raw' })
  })

  it('opens no stream for a call the route refuses, nor for one an account route doesn\'t let in', async () => {
    const { api } = app()
    expect((await stream(api, '/note?id=gone')).status).toBe(404)
    expect((await stream(api, '/mine')).status).toBe(401)
    // A refusal the route answers as a Response of its own is passed on, with no stream (security review S8).
    const refused = await stream(api, '/refused')
    expect(refused.status).toBe(403)
    expect(refused.headers.get('content-type')).not.toContain('text/event-stream')
    expect(await refused.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Not yours' } })
  })

  it('answers as usual while the optional realtime capability is off, and keeps how many streams one address opens in check', async () => {
    const { api } = app()
    await test.owner.update(tables.moduleCapabilities).set({ state: 'skipped', reason: 'admin' }).where(and(eq(tables.moduleCapabilities.module, 'live-echo'), eq(tables.moduleCapabilities.capability, 'realtime')))
    const off = await stream(api, '/note?id=n1')
    expect(off.headers.get('content-type')).toContain('application/json')
    await test.owner.update(tables.moduleCapabilities).set({ state: 'active' })
    const open = await Promise.all(Array.from({ length: REALTIME_STREAMS_PER_IP }, () => stream(api, '/note?id=n1', '203.0.113.81')))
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

  it('opens no more streams for one address than allowed when they all come at once (codebase review F6)', async () => {
    // Subscribing takes a moment, as with a real Redis: every open waits there at the same time.
    const subscribe = redis.ports.messages.subscribe.bind(redis.ports.messages)
    redis.ports.messages.subscribe = async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 20))
      return subscribe(...args)
    }
    const { api } = app()
    const all = await Promise.all(Array.from({ length: REALTIME_STREAMS_PER_IP + 3 }, () => stream(api, '/note?id=n1', '203.0.113.90')))
    expect(all.filter(response => response.status === 200)).toHaveLength(REALTIME_STREAMS_PER_IP)
    expect(all.filter(response => response.status === 429)).toHaveLength(3)
    await Promise.all(all.filter(response => response.status === 200).map(response => response.body!.cancel()))
  })

  it('sends only a plugin\'s own topics, from its own context, with a topic of the allowed letters', async () => {
    const { ctx, core } = app()
    const heard: string[] = []
    await redis.ports.messages.subscribe(realtimeChannel('live-echo', 'note:n1'), message => heard.push(message.kind))
    await sendRealtimeUpdate(ctx, 'note:n1')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(heard).toEqual(['changed'])
    await expect(sendRealtimeUpdate(ctx, 'note n1')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendRealtimeUpdate(ctx, 'x'.repeat(201))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendRealtimeUpdate(core, 'note:n1')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('the lifetime of a realtime stream', () => {
  it('forgets its ending whichever way it ends: time up, page gone or container stopping (codebase review F6)', async () => {
    const before = openStreamEndings()
    await streamLifetime(() => {}, async () => {}, { ms: 5 })
    expect(openStreamEndings()).toBe(before)

    let leave!: () => void
    const gone = streamLifetime((listener) => {
      leave = listener
    }, async () => {}, { ms: 60_000 })
    expect(openStreamEndings()).toBe(before + 1)
    leave()
    await gone
    expect(openStreamEndings()).toBe(before)

    const told: string[] = []
    const stopping = streamLifetime(() => {}, async () => void told.push('reconnect'), { ms: 60_000 })
    endRealtimeStreams()
    await stopping
    expect(told).toEqual(['reconnect'])
    expect(openStreamEndings()).toBe(before)

    // A stream that registers after the listener closed missed `endRealtimeStreams`: it ends at once.
    let closed = false
    const late = streamLifetime(() => {}, async () => void told.push('late'), { ms: 60_000, closed: () => closed })
    closed = true
    endRealtimeStreams()
    await late
    expect(told).toEqual(['reconnect', 'late'])
    expect(openStreamEndings()).toBe(before)
    const after = streamLifetime(() => {}, async () => void told.push('after'), { ms: 60_000, closed: () => true })
    await after
    expect(told).toEqual(['reconnect', 'late', 'after'])
    expect(openStreamEndings()).toBe(before)

    // The draw of the retry the page waits: 500 to 2500 ms.
    expect(reconnectRetryMs(() => 0)).toBe(500)
    expect(reconnectRetryMs(() => 0.9999999)).toBe(2500)
  })
})
