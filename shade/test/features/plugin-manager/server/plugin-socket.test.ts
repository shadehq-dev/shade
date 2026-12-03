// Every feature's manifest part, and with them the capabilities' definitions (decision 0011).
import '../../../../exports/manifest-parts.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { WebSocketHandlers, WebSocketPeer, WebSocketRequest } from '../../../../kernel/connections.ts'
import { definePlugin, loadPlugins } from '../../../../kernel/plugins/index.ts'
import { useOutboundCounters } from '../../../../kernel/outbound-limit.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { withProcessConnections } from '../../../../features/plugin-manager/server/connections.ts'
import { pluginSocket } from '../../../../features/plugin-manager/server/plugin-socket.ts'
import { stubPluginNetwork } from '../../../../features/plugin-manager/server/network.ts'
import { testContext } from '../../../testing/context.ts'

/*
 * `pluginSocket(ctx, url)` (decision 0014 point 13.6): a standard WebSocket over `ctx.connections`, so the rules are
 * the connections' own (tested in `connections.test.ts`) and what is tested here is what the socket adds: the standard
 * shape, no reconnect, the close code, each attempt counted against the plugin's limit, and each refusal.
 */

const PUBLIC = '8.8.8.8'
const FAST = { idleMs: 60_000, pingMs: 60_000, backlogGraceMs: 200, stableMs: 60_000, closeGraceMs: 100, connectMs: 2000, backoff: { firstMs: 10, maxMs: 20, jitter: 0 } }

/** The connection takes a moment, so a socket is seen connecting. */
const slow = () => new Promise(resolve => setTimeout(resolve, 30))

/** A connection that cannot be made, a moment after it was asked for. */
const failing = async (): Promise<never> => {
  await slow()
  throw new Error('no route')
}

const until = async (check: () => boolean, ms = 3000) => {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('pluginSocket (decision 0014 point 13.6)', () => {
  let test: TestDatabase
  let restore = () => {}
  let remote: WebSocketHandlers | undefined
  let peerCloses: number[] = []
  let sent: (string | Uint8Array)[] = []
  let requests: WebSocketRequest[] = []

  const bot = definePlugin({
    name: 'gateway-bot',
    version: '1.0.0',
    description: 'Listens to a gateway',
    capabilities: { network: { streams: ['wss://gateway.example.test'], callsPerMinute: 3 } }
  })
  const quiet = definePlugin({ name: 'quiet-bot', version: '1.0.0', description: 'Declares nothing', capabilities: {} })

  beforeAll(async () => {
    test = await createTestDatabase()
    restore = stubPluginNetwork({ resolve: async host => (host === 'internal.example.test' ? ['10.0.0.5'] : [PUBLIC]) })
    await loadPlugins([bot, quiet], { db: test.db, migrate: false, pluginsDir: '.' })
  })
  afterAll(async () => {
    restore()
    useOutboundCounters(null)
    await loadPlugins([], { db: test.db, migrate: false, pluginsDir: '.' })
    await test.drop()
  })
  beforeEach(async () => {
    useOutboundCounters(null)
    await test.owner.delete(tables.pluginRefusals)
    remote = undefined
    peerCloses = []
    sent = []
    requests = []
  })

  const own = (plugin = 'gateway-bot'): ServiceContext => asPlugin(testContext(test.db), plugin)
  const refusals = async (plugin = 'gateway-bot') =>
    (await test.owner.select().from(tables.pluginRefusals).where(eq(tables.pluginRefusals.plugin, plugin)))[0]?.count ?? 0
  const process = (plugin = 'gateway-bot') => withProcessConnections(own(plugin), {
    timings: FAST,
    webSocket: async (request, on): Promise<WebSocketPeer> => {
      await slow()
      remote = on
      requests.push(request)
      return {
        send: data => void sent.push(data),
        ping: () => {},
        close: (code) => {
          peerCloses.push(code)
          on.closed({ code })
        },
        terminate: () => on.closed({}),
        pause: () => {},
        resume: () => {},
        queued: 0
      }
    }
  })

  it('is a standard socket: connecting, open, messages as text or an ArrayBuffer, send, and a close event with a code', async () => {
    const { ctx, closeAll } = process()
    const socket = await pluginSocket(ctx, 'wss://gateway.example.test/?v=10&encoding=json')
    expect(socket.readyState).toBe(socket.CONNECTING)
    expect(socket.url).toBe('wss://gateway.example.test/?v=10&encoding=json')
    const events: string[] = []
    const received: unknown[] = []
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => void events.push('open')
    socket.onmessage = event => void received.push(event.data)
    socket.addEventListener('close', event => void events.push(`close ${(event as CloseEvent).code} ${(event as CloseEvent).wasClean}`))
    await until(() => socket.readyState === socket.OPEN)
    expect(events).toEqual(['open'])
    socket.send('{"op":1}')
    expect(sent).toEqual(['{"op":1}'])
    remote!.message('{"op":10}')
    remote!.message(new Uint8Array([1, 2, 3]))
    await until(() => received.length === 2)
    expect(received[0]).toBe('{"op":10}')
    expect(received[1]).toBeInstanceOf(ArrayBuffer)
    expect(new Uint8Array(received[1] as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]))
    socket.close(4000)
    expect(socket.readyState).toBe(socket.CLOSING)
    await until(() => socket.readyState === socket.CLOSED)
    expect(peerCloses).toEqual([4000])
    expect(events).toEqual(['open', 'close 4000 true'])
    await closeAll()
  })

  it('does not reconnect: a server that drops it ends it, with a close event, and nothing is opened again', async () => {
    const { ctx, closeAll } = process()
    const socket = await pluginSocket(ctx, 'wss://gateway.example.test/')
    await until(() => socket.readyState === socket.OPEN)
    const closes: { code: number, wasClean: boolean }[] = []
    socket.onclose = event => void closes.push({ code: event.code, wasClean: event.wasClean })
    remote!.closed({ code: 4009 })
    await until(() => closes.length === 1)
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(closes).toEqual([{ code: 4009, wasClean: true }])
    expect(requests).toHaveLength(1)
    expect(socket.readyState).toBe(socket.CLOSED)
    await closeAll()
  })

  it('answers an attempt that fails with an error event and a close event, 1006', async () => {
    const { ctx, closeAll } = withProcessConnections(own(), { timings: FAST, webSocket: failing })
    const socket = await pluginSocket(ctx, 'wss://gateway.example.test/')
    const events: string[] = []
    socket.onerror = () => void events.push('error')
    socket.onclose = event => void events.push(`close ${event.code} ${event.wasClean}`)
    await until(() => socket.readyState === socket.CLOSED)
    expect(events).toEqual(['error', 'close 1006 false'])
    await closeAll()
  })

  it('refuses sending before it is open, and a message over a megabyte', async () => {
    const { ctx, closeAll } = withProcessConnections(own(), { timings: FAST, webSocket: async (_request, on) => (await slow(), { send: () => {}, ping: () => {}, close: code => on.closed({ code }), terminate: () => {}, pause: () => {}, resume: () => {}, queued: 0 }) })
    const socket = await pluginSocket(ctx, 'wss://gateway.example.test/')
    expect(() => socket.send('x')).toThrow(/not open/i)
    await until(() => socket.readyState === socket.OPEN)
    expect(() => socket.send('x'.repeat(1024 * 1024 + 1))).toThrow(RangeError)
    expect(() => socket.close(1005)).toThrow(RangeError)
    await closeAll()
  })

  it('refuses an undeclared host, ws://, another port, an internal address and a plugin without the capability, each counted', async () => {
    const { ctx } = process()
    const forbidden = { code: 'FORBIDDEN' }
    await expect(pluginSocket(ctx, 'wss://evil.example.test/')).rejects.toMatchObject(forbidden)
    await expect(pluginSocket(ctx, 'ws://gateway.example.test/')).rejects.toMatchObject(forbidden)
    await expect(pluginSocket(ctx, 'wss://gateway.example.test:8443/')).rejects.toMatchObject(forbidden)
    await expect(pluginSocket(ctx, 'wss://127.0.0.1/')).rejects.toMatchObject(forbidden)
    expect(await refusals()).toBe(4)
    await expect(pluginSocket(process('quiet-bot').ctx, 'wss://gateway.example.test/')).rejects.toMatchObject(forbidden)
    expect(await refusals('quiet-bot')).toBe(1)
    expect(requests).toEqual([])
  })

  it('refuses a name that resolves to an internal or a mapped address, and connects to no other address than the one checked', async () => {
    const mapped = withProcessConnections(own(), { timings: FAST, webSocket: failing })
    restore()
    restore = stubPluginNetwork({ resolve: async () => ['::ffff:10.0.0.5'] })
    await expect(pluginSocket(mapped.ctx, 'wss://gateway.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    restore()
    restore = stubPluginNetwork({ resolve: async () => [PUBLIC, '169.254.169.254'] })
    await expect(pluginSocket(mapped.ctx, 'wss://gateway.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    restore()
    restore = stubPluginNetwork({ resolve: async () => [PUBLIC] })
    const { ctx, closeAll } = process()
    await pluginSocket(ctx, 'wss://gateway.example.test/')
    await until(() => requests.length === 1)
    expect(requests[0]!.address).toBe(PUBLIC)
    await closeAll()
  })

  it('counts each attempt against the plugin\'s limit for the host and refuses the next at once, sending nothing', async () => {
    // Its declared limit is three a minute.
    useOutboundCounters(memoryCoordination().counters)
    const { ctx, closeAll } = process()
    for (let attempt = 0; attempt < 3; attempt++) {
      const socket = await pluginSocket(ctx, 'wss://gateway.example.test/')
      await until(() => socket.readyState === socket.OPEN)
      socket.close()
      await until(() => socket.readyState === socket.CLOSED)
    }
    const before = requests.length
    await expect(pluginSocket(ctx, 'wss://gateway.example.test/')).rejects.toMatchObject({ reason: 'throttled' })
    expect(requests).toHaveLength(before)
    expect(await refusals()).toBe(0)
    await closeAll()
  })

  it('is refused once the process is stopping, and closes what it holds when it stops', async () => {
    const { ctx, closeAll } = process()
    const socket = await pluginSocket(ctx, 'wss://gateway.example.test/')
    await until(() => socket.readyState === socket.OPEN)
    await closeAll()
    expect(socket.readyState).toBe(socket.CLOSED)
    await expect(pluginSocket(ctx, 'wss://gateway.example.test/')).rejects.toThrow('stopping')
  })

  it('is refused for a context with no connections: a route\'s, a schedule\'s', async () => {
    await expect(pluginSocket(own(), 'wss://gateway.example.test/')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
