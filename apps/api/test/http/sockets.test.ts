import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as tables from '@shadestack/core/tables'
import { createUserAuth, forbidden, forPlugin, giveUserRole, inTransaction, sendSocketMessage, takeUserRole, SOCKET_CLOSE, SOCKET_LIMITS, type ServiceContext } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import { definePlugin, loadPlugins, setFeatureSwitch, setPluginSwitch, type LoadedPlugins } from '@shadestack/core/plugins'
import { eq } from 'drizzle-orm'
import { WebSocket } from 'ws'
import * as z from 'zod'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { listen } from '../../src/bootstrap/listen.ts'
import { baseContext } from '../../src/http/context.ts'
import { attachSockets, endSockets, type SocketTiming } from '../../src/http/sockets.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * Two-way connections with visitors (decision 0011 point 21), end to end: a real server on a free port, the real app, real
 * WebSocket clients. Each test is a row of 0011 point 21's threat model, or a point of the decision.
 */

const SITE = 'https://www.example.test'
const FRONTEND = 'https://app.example.test'

const chat = definePlugin({
  name: 'socket-chat',
  version: '1.0.0',
  description: 'Test only',
  users: { roles: { member: { can: ['chat.talk'] } } },
  sockets: [
    {
      path: '/rooms/:room',
      auth: { user: 'chat.talk' },
      messages: {
        say: z.object({ text: z.string().max(200) }),
        deny: z.object({}),
        boom: z.object({})
      },
      topics: (_ctx, request) => {
        if (request.params.room === 'secret') throw forbidden('That room is closed')
        return [`room:${request.params.room}`, `user:${request.user!.id}`]
      },
      message: async (ctx, message, connection) => {
        if (message.type === 'deny') throw forbidden('Not you')
        if (message.type === 'boom') throw new Error('The plugin broke')
        await sendSocketMessage(ctx, `room:${message.params.room}`, 'said', { text: (message.data as { text: string }).text, from: message.user!.email })
        connection.send('sent')
      }
    },
    {
      path: '/lobby',
      auth: 'public',
      rateLimit: { limit: 100, windowMs: 60_000, key: 'ip' },
      messages: { ping: z.object({ n: z.number() }).optional() },
      maxMessagesPerSecond: 3,
      maxConnectionsPerAddress: 2,
      topics: () => ['lobby'],
      message: (_ctx, _message, connection) => connection.send('pong')
    }
  ]
})

describe.skipIf(!TEST_DATABASE_URL)('two-way connections with visitors (decision 0011 point 21)', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let loaded: LoadedPlugins
  let runtime: ReturnType<typeof testRuntime>
  let server: Server
  let port: number
  const clients: WebSocket[] = []

  beforeAll(async () => {
    test = await createTestDatabase()
    loaded = await loadPlugins([chat], { db: test.db, migrate: true })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.users)
    await test.db.delete(tables.pluginCapabilities).where(eq(tables.pluginCapabilities.plugin, 'socket-chat'))
    await test.db.insert(tables.pluginCapabilities).values([{ plugin: 'socket-chat', capability: 'live', state: 'active' }, { plugin: 'socket-chat', capability: 'users', state: 'active' }])
    await test.db.delete(tables.providerSettings).where(eq(tables.providerSettings.name, 'user-accounts'))
    await test.db.insert(tables.providerSettings).values({ name: 'user-accounts', settings: { enabled: true } })
    setPluginSwitch([], [])
    setFeatureSwitch([])
    redis = memoryRedis()
  })
  afterEach(async () => {
    setPluginSwitch([], [])
    setFeatureSwitch([])
    for (const client of clients.splice(0)) client.terminate()
    endSockets()
    await new Promise(resolve => server?.close(resolve))
  })

  /** The real app and a server on a free port, with `timing` for how long a connection lives and checks again. */
  async function start(timing: SocketTiming = { lifetimeMs: 60_000, recheckMs: 100 }) {
    runtime = testRuntime({}, { redis })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, frontendOrigins: async () => [FRONTEND], plugins: async () => loaded, reportError: vi.fn(async () => {}) })
    Object.defineProperty(runtime, 'userAuth', { value: createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: runtime.config.userUrl, siteOrigin: async () => SITE, sendMail: async () => {} }) })
    const app = createApp(runtime)
    port = await new Promise<number>((resolve) => {
      server = listen(app.fetch, { port: 0, hostname: '127.0.0.1', keepAliveTimeoutMs: 1000 }, (info: AddressInfo) => resolve(info.port))
    })
    attachSockets(server, app, runtime, timing)
    return app
  }

  const admin = (): ServiceContext => ({ ...baseContext(runtime, 'admin'), actor: { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'CLI' } })
  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

  /** Signs a user up, confirms the address, gives them the `member` role and signs them in. */
  async function member(app: Awaited<ReturnType<typeof start>>, email: string, role = true) {
    const headers = { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': '203.0.113.9' }
    expect((await app.request('/api/v1/user/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: email.split('@')[0], email, password: 'een-lang-wachtwoord' }) })).ok).toBe(true)
    await test.db.update(tables.users).set({ emailVerified: true }).where(eq(tables.users.email, email))
    const signIn = await app.request('/api/v1/user/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email, password: 'een-lang-wachtwoord' }) })
    expect(signIn.ok).toBe(true)
    const [row] = await test.db.select({ id: tables.users.id }).from(tables.users).where(eq(tables.users.email, email))
    const memberships = role ? await giveUserRole(admin(), row!.id, { role: 'socket-chat:member' }) : []
    return { id: row!.id, cookie: cookiesOf(signIn), membership: memberships[0] }
  }

  interface Attempt { ws?: WebSocket, status?: number, body?: string }
  /** Opens a connection, or says how the upgrade was answered. */
  const connect = (path: string, headers: Record<string, string> = {}): Promise<Attempt> => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/user/socket-chat${path}`, { headers: { 'origin': SITE, 'x-forwarded-for': '198.51.100.1', ...headers } })
    clients.push(ws)
    ws.once('open', () => resolve({ ws }))
    ws.once('unexpected-response', (_request, response) => {
      let body = ''
      response.on('data', chunk => body += String(chunk))
      response.on('end', () => resolve({ status: response.statusCode!, body }))
    })
    ws.once('error', () => {})
  })
  const open = async (path: string, headers: Record<string, string> = {}): Promise<WebSocket> => {
    const attempt = await connect(path, headers)
    expect(attempt.status).toBeUndefined()
    return attempt.ws!
  }

  /** The messages a client gets, as they come; `closed` is its close code. */
  function listen_(ws: WebSocket) {
    const inbox: { type: string, data?: unknown }[] = []
    const waiting: (() => void)[] = []
    ws.on('message', (raw) => {
      inbox.push(JSON.parse(String(raw)))
      waiting.splice(0).forEach(wake => wake())
    })
    const closed = new Promise<number>(resolve => ws.once('close', code => resolve(code)))
    const next = async (): Promise<{ type: string, data?: unknown }> => {
      while (!inbox.length) await new Promise<void>(resolve => waiting.push(resolve))
      return inbox.shift()!
    }
    return { inbox, closed, next }
  }
  const quiet = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))
  const say = (ws: WebSocket, type: string, data?: unknown) => ws.send(JSON.stringify(data === undefined ? { type } : { type, data }))

  it('refuses an upgrade like a call, as ordinary HTTP, before anything opens (point 2)', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const nobody = await member(app, 'nobody@example.test', false)
    // Another site's page, with a visitor's cookie: cross-site WebSocket hijacking.
    expect((await connect('/rooms/a', { cookie: ann.cookie, origin: 'https://evil.example.test' })).status).toBe(403)
    expect((await connect('/rooms/a', { cookie: ann.cookie, origin: '' })).status).toBe(403)
    expect((await connect('/lobby', { origin: 'https://evil.example.test' })).status).toBe(403)
    // Nobody signed in; signed in without the ability; the plugin's own refusal; no such socket.
    expect((await connect('/rooms/a')).status).toBe(401)
    expect((await connect('/rooms/a', { cookie: nobody.cookie })).status).toBe(403)
    const secret = await connect('/rooms/secret', { cookie: ann.cookie })
    expect(secret.status).toBe(403)
    expect(secret.body).toContain('That room is closed')
    expect((await connect('/nowhere', { cookie: ann.cookie })).status).toBe(404)
    // The site's own origin and another frontend's both get in.
    expect((await connect('/rooms/a', { cookie: ann.cookie })).ws).toBeDefined()
    expect((await connect('/rooms/a', { cookie: ann.cookie, origin: FRONTEND })).ws).toBeDefined()
    // A plain request to the socket's address is no route.
    expect((await fetch(`http://127.0.0.1:${port}/api/v1/user/socket-chat/rooms/a`, { headers: { origin: SITE } })).status).toBe(404)
  })

  it('passes a visitor\'s message to the plugin as the visitor, and sends to every connection of the topic only (points 3 and 4)', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const bob = await member(app, 'bob@example.test')
    const cat = await member(app, 'cat@example.test')
    const a = listen_(await open('/rooms/lobby', { cookie: ann.cookie }))
    const b = listen_(await open('/rooms/lobby', { cookie: bob.cookie }))
    const c = listen_(await open('/rooms/other', { cookie: cat.cookie }))
    // Ann speaks: she and bob, in the room, hear it from her; the other room does not.
    say(clients[0]!, 'say', { text: 'hello' })
    expect(await b.next()).toEqual({ type: 'said', data: { text: 'hello', from: 'ann@example.test' } })
    expect([(await a.next()).type, (await a.next()).type].sort()).toEqual(['said', 'sent'])
    await quiet()
    expect(c.inbox).toEqual([])
    // The plugin's own sends, by topic: to one user, and refused for what is not a message.
    const plugin = forPlugin(baseContext(runtime, 'api'), 'socket-chat')
    await sendSocketMessage(plugin, `user:${bob.id}`, 'direct', { n: 1 })
    expect(await b.next()).toEqual({ type: 'direct', data: { n: 1 } })
    await quiet()
    expect(a.inbox).toEqual([])
    // In a transaction it goes once that commits, and never when it rolls back (codebase review F6).
    await inTransaction(plugin, async (tx) => {
      await sendSocketMessage(tx, `user:${bob.id}`, 'direct', { n: 2 })
      throw new Error('rolled back')
    }).catch(() => {})
    await quiet()
    expect(b.inbox).toEqual([])
    await inTransaction(plugin, tx => sendSocketMessage(tx, `user:${bob.id}`, 'direct', { n: 3 }))
    expect(await b.next()).toEqual({ type: 'direct', data: { n: 3 } })
    await expect(sendSocketMessage(plugin, 'not a topic!', 'direct')).rejects.toThrow(/live topic/)
    await expect(sendSocketMessage(baseContext(runtime, 'api'), 'room:lobby', 'direct')).rejects.toThrow(/plugin's own/)
  })

  it('closes on a message that is not valid: text, JSON, a declared type and its schema (point 3)', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const closes = async (send: (ws: WebSocket) => void) => {
      const ws = await open('/rooms/lobby', { cookie: ann.cookie })
      const result = listen_(ws).closed
      send(ws)
      return result
    }
    expect(await closes(ws => ws.send('not json'))).toBe(SOCKET_CLOSE.invalid)
    expect(await closes(ws => ws.send('[1]'))).toBe(SOCKET_CLOSE.invalid)
    expect(await closes(ws => ws.send(JSON.stringify({ type: 'say', data: { text: 'x' }, extra: 1 })))).toBe(SOCKET_CLOSE.invalid)
    expect(await closes(ws => say(ws, 'shout', {}))).toBe(1008)
    expect(await closes(ws => say(ws, 'say', { text: 'x'.repeat(201) }))).toBe(SOCKET_CLOSE.invalid)
    expect(await closes(ws => say(ws, 'say'))).toBe(SOCKET_CLOSE.invalid)
    expect(await closes(ws => ws.send(Buffer.from('{"type":"deny"}')))).toBe(1003)
    // 64 KB at most, whatever it says.
    expect(await closes(ws => ws.send(JSON.stringify({ type: 'say', data: { text: 'x'.repeat(SOCKET_LIMITS.messageBytes) } })))).toBe(1009)
  })

  it('answers a refusal of the handler on the connection, and ends one whose handler broke (point 4)', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const ws = await open('/rooms/a', { cookie: ann.cookie })
    const client = listen_(ws)
    say(ws, 'deny', {})
    expect(await client.next()).toEqual({ type: 'error', data: { code: 'FORBIDDEN', message: 'Not you' } })
    say(ws, 'boom', {})
    expect(await client.closed).toBe(1011)
    expect(runtime.reportError).toHaveBeenCalledWith(expect.objectContaining({ plugin: 'socket-chat', scope: 'socket' }))
  })

  it('limits what one connection and one address may do (point 3)', async () => {
    await start()
    // Three messages a second, then the fourth ends it.
    const flood = await open('/lobby', { 'x-forwarded-for': '198.51.100.20' })
    const closed = listen_(flood).closed
    for (let n = 0; n < 4; n++) say(flood, 'ping', { n })
    expect(await closed).toBe(1008)
    // Two open at a time from one address for this socket; another address is not held back; a closed one makes room.
    const first = await open('/lobby', { 'x-forwarded-for': '198.51.100.21' })
    await open('/lobby', { 'x-forwarded-for': '198.51.100.21' })
    expect((await connect('/lobby', { 'x-forwarded-for': '198.51.100.21' })).status).toBe(429)
    expect((await connect('/lobby', { 'x-forwarded-for': '198.51.100.22' })).ws).toBeDefined()
    const gone = listen_(first).closed
    first.close()
    await gone
    await quiet()
    expect((await connect('/lobby', { 'x-forwarded-for': '198.51.100.21' })).ws).toBeDefined()
  })

  it('keeps ten connections per address, whatever the socket says', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    for (let n = 0; n < SOCKET_LIMITS.perAddress; n++) await open(`/rooms/r${n}`, { 'cookie': ann.cookie, 'x-forwarded-for': '198.51.100.30' })
    expect((await connect('/rooms/more', { 'cookie': ann.cookie, 'x-forwarded-for': '198.51.100.30' })).status).toBe(429)
  })

  it('closes after the connection\'s time is up, and when the container stops (point 5)', async () => {
    await start({ lifetimeMs: 300, recheckMs: 60_000 })
    expect(await listen_(await open('/lobby')).closed).toBe(1001)
    const ws = await open('/lobby', { 'x-forwarded-for': '198.51.100.40' })
    const closed = listen_(ws).closed
    endSockets()
    expect(await closed).toBe(1001)
  })

  it('closes when the visitor signs out or loses the ability (point 5)', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const bob = await member(app, 'bob@example.test')
    const signedOut = listen_(await open('/rooms/a', { cookie: ann.cookie })).closed
    const demoted = listen_(await open('/rooms/a', { cookie: bob.cookie })).closed
    await quiet(300)
    const kept = listen_(await open('/rooms/a', { cookie: ann.cookie }))
    expect((await app.request('/api/v1/user/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json', 'origin': SITE, 'cookie': ann.cookie, 'x-forwarded-for': '203.0.113.9' }, body: '{}' })).ok).toBe(true)
    await takeUserRole(admin(), bob.id, bob.membership!.id)
    expect(await signedOut).toBe(4403)
    expect(await demoted).toBe(4403)
    expect(await kept.closed).toBe(4403)
  })

  it('closes when the plugin or the live feature is switched off (point 5), and refuses new connections', async () => {
    const app = await start()
    const ann = await member(app, 'ann@example.test')
    const byPlugin = listen_(await open('/rooms/a', { cookie: ann.cookie })).closed
    setPluginSwitch(['socket-chat'], [])
    expect(await byPlugin).toBe(4404)
    expect((await connect('/rooms/a', { cookie: ann.cookie })).status).toBe(404)
    setPluginSwitch([], [])
    const byFeature = listen_(await open('/rooms/a', { cookie: ann.cookie })).closed
    setFeatureSwitch(['live'])
    expect(await byFeature).toBe(4404)
    expect((await connect('/lobby')).status).toBe(404)
  })

  it('refuses an upgrade while Redis cannot take the subscription, with a 503 the page can read', async () => {
    await start()
    redis.ports.messages.subscribe = async () => {
      throw new Error('Redis is away')
    }
    expect((await connect('/lobby')).status).toBe(503)
  })
})
