import { createServer as createHttpsServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createTcpServer, type AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../testing/fixtures/outbound-tls.ts'
import { ConnectionManager, freeConnectionSlot, parseConnectionTarget, sharedConnectionLimiter, type ConnectionManagerOptions, type WebSocketHandlers, type WebSocketPeer } from '../../kernel/connections.ts'
import { OutboundFailure, OutboundRefusal, type OutboundVerdict } from '../../kernel/outbound.ts'
import type { ConnectionOptions } from '../../kernel/ports.ts'

/*
 * Long-lived connections (decision 0014 point 13), the manager's part that needs no WebSocket library: the rules at `open`,
 * and streams (`https://` answers read as they come). A local https server with its own certificate stands in for the
 * internet, as in `outbound.test.ts`: names resolve through a stub to a public address and `dial` sends the
 * connection for a checked address to the local server. WebSockets are tested with their client in
 * `apps/api/test/threads/websocket-client.test.ts`.
 */

const PUBLIC = '8.8.8.8'
const allowAll = async (url: URL): Promise<OutboundVerdict> => (url.port === '' ? { allow: true } : { allow: false, reason: 'port' })
const FAST = { idleMs: 60_000, pingMs: 60_000, backlogGraceMs: 200, stableMs: 60_000, closeGraceMs: 100, connectMs: 2000, backoff: { firstMs: 10, maxMs: 20, jitter: 0 } }

const until = async (check: () => boolean, ms = 3000) => {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('long-lived connections: rules and streams (decision 0014 point 13)', () => {
  let server: Server
  let port = 0
  const routes: Record<string, (request: IncomingMessage, response: ServerResponse) => void> = {}

  beforeAll(async () => {
    server = createHttpsServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (request, response) => {
      const route = routes[request.url ?? '']
      if (route) route(request, response)
      else response.writeHead(404).end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })

  const managers: ConnectionManager[] = []
  afterEach(async () => {
    await Promise.all(managers.splice(0).map(manager => manager.closeAll()))
    for (const key of Object.keys(routes)) Reflect.deleteProperty(routes, key)
  })

  const make = (options: Partial<ConnectionManagerOptions> = {}) => {
    const manager = new ConnectionManager({
      authorize: allowAll,
      resolve: async () => [PUBLIC],
      dial: () => ({ host: '127.0.0.1', port }),
      ca: TEST_TLS_CERT,
      timings: FAST,
      ...options
    })
    managers.push(manager)
    return manager
  }
  const listen = () => {
    const heard = { opened: 0, messages: [] as (string | Uint8Array)[], closed: [] as { reason: string, code?: number, willReconnect: boolean }[], failed: [] as { error: string, willReconnect: boolean }[] }
    const options: ConnectionOptions = {
      open: () => void heard.opened++,
      message: message => void heard.messages.push(message),
      closed: info => void heard.closed.push(info),
      failed: info => void heard.failed.push(info)
    }
    return { heard, options }
  }

  it('refuses at once what the rules refuse: undeclared hosts, other schemes, credentials, internal addresses', async () => {
    const { options } = listen()
    const refusal = async (work: Promise<unknown>) => {
      try {
        await work
      } catch (error) {
        if (error instanceof OutboundRefusal) return error.reason
        throw error
      }
      throw new Error('not refused')
    }
    const onlyFeed: ConnectionManagerOptions['authorize'] = async url => (url.hostname === 'feed.example.test' ? { allow: true } : { allow: false, reason: 'host' })
    expect(await refusal(make({ authorize: onlyFeed }).open('wss://evil.example.test/', options))).toBe('host')
    expect(await refusal(make().open('ws://feed.example.test/', options))).toBe('scheme')
    expect(await refusal(make().open('http://feed.example.test/', options))).toBe('scheme')
    expect(await refusal(make().open('wss://user:pass@feed.example.test/', options))).toBe('address')
    expect(await refusal(make().open('not an address', options))).toBe('address')
    expect(await refusal(make().open('wss://feed.example.test:8443/', options))).toBe('port')
    // A name that resolves to the cloud metadata address (alone or among public ones), and a literal one.
    expect(await refusal(make({ resolve: async () => ['169.254.169.254'] }).open('wss://feed.example.test/', options))).toBe('internal')
    expect(await refusal(make({ resolve: async () => [PUBLIC, '10.0.0.5'] }).open('wss://feed.example.test/', options))).toBe('internal')
    expect(await refusal(make().open('wss://127.0.0.1/', options))).toBe('internal')
    expect(() => parseConnectionTarget('https://feed.example.test/stream')).not.toThrow()
  })

  it('has no WebSocket without the API\'s client, and says so instead of connecting', async () => {
    const { heard, options } = listen()
    const connection = await make().open('wss://feed.example.test/', options)
    await until(() => heard.failed.length > 0)
    expect(heard.failed[0]!.error).toContain('no WebSocket client')
    await connection.close()
  })

  it('reads a stream chunk by chunk, asks for identity encoding, and opens it again when the server ends it', async () => {
    let calls = 0
    let encoding = ''
    routes['/events'] = (request, response) => {
      calls++
      encoding = String(request.headers['accept-encoding'])
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(calls === 1 ? 'data: one\n\n' : 'data: two\n\n')
      if (calls === 1) response.end()
    }
    const { heard, options } = listen()
    const connection = await make().open('https://events.example.test/events', { ...options, headers: { authorization: 'Bearer key' } })
    expect(connection.kind).toBe('stream')
    await until(() => heard.messages.length === 2)
    expect(heard.messages.map(chunk => Buffer.from(chunk as Uint8Array).toString())).toEqual(['data: one\n\n', 'data: two\n\n'])
    expect(heard.closed[0]).toMatchObject({ reason: 'server', willReconnect: true })
    expect(encoding).toBe('identity')
    expect(() => connection.send('x')).toThrow(/no send/)
  })

  it('tries the next address a host resolved to when the first cannot be reached', async () => {
    const closed = createTcpServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const closedPort = (closed.address() as AddressInfo).port
    await new Promise(resolve => closed.close(resolve))
    routes['/events'] = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: hello\n\n')
    }
    const { heard, options } = listen()
    await make({ resolve: async () => ['8.8.4.4', PUBLIC], dial: address => ({ host: '127.0.0.1', port: address === PUBLIC ? port : closedPort }) }).open('https://events.example.test/events', options)
    await until(() => heard.messages.length === 1)
    expect(heard.opened).toBe(1)
  })

  it('does not follow a stream\'s redirect, and tries again after a failed answer', async () => {
    routes['/moved'] = (_request, response) => response.writeHead(302, { location: 'https://elsewhere.example.test/' }).end()
    const moved = listen()
    await make().open('https://events.example.test/moved', moved.options)
    await until(() => moved.heard.failed.length > 0)
    expect(moved.heard.failed[0]).toMatchObject({ willReconnect: false })

    const missing = listen()
    await make().open('https://events.example.test/missing', missing.options)
    await until(() => missing.heard.failed.length > 1)
    expect(missing.heard.failed[0]).toEqual({ error: 'https://events.example.test answered 404', willReconnect: true })
  })

  it('closes a stream whose process cannot keep up', async () => {
    routes['/firehose'] = (_request, response) => {
      response.writeHead(200)
      const timer = setInterval(() => response.write(Buffer.alloc(300 * 1024)), 5)
      response.on('close', () => clearInterval(timer))
    }
    const closed: string[] = []
    await make().open('https://events.example.test/firehose', { message: () => new Promise<void>(() => {}), closed: info => void closed.push(info.reason) })
    await until(() => closed.length > 0, 5000)
    expect(closed[0]).toBe('too-slow')
  })

  it('holds a WebSocket back once the process is a megabyte behind, and lets it go once it caught up', async () => {
    const held: string[] = []
    let handlers: WebSocketHandlers | undefined
    const peer = (on: WebSocketHandlers): WebSocketPeer => ({
      send: () => {},
      ping: () => {},
      close: code => on.closed({ code }),
      terminate: () => on.closed({}),
      pause: () => void held.push('pause'),
      resume: () => void held.push('resume'),
      queued: 0
    })
    const manager = make({
      timings: { ...FAST, backlogGraceMs: 10_000 },
      webSocket: async (_request, on) => {
        handlers = on
        return peer(on)
      }
    })
    let letGo = () => {}
    const blocked = new Promise<void>(resolve => (letGo = resolve))
    let first = true
    await manager.open('wss://feed.example.test/', {
      message: async () => {
        if (!first) return
        first = false
        await blocked
      }
    })
    await until(() => handlers !== undefined)
    // The first message is with the process; the next ones wait, a megabyte and more of them.
    const quarter = 'x'.repeat(256 * 1024)
    for (let index = 0; index < 6; index++) handlers!.message(quarter)
    expect(held).toEqual(['pause'])
    letGo()
    await until(() => held.length === 2)
    expect(held).toEqual(['pause', 'resume'])
  })

  it('opens nothing once closeAll ran while open was still checking the address', async () => {
    let answer: ((addresses: string[]) => void) | undefined
    const manager = make({ resolve: () => new Promise<string[]>(resolve => (answer = resolve)) })
    const opening = manager.open('https://events.example.test/stream', { message: () => {} })
    await until(() => answer !== undefined)
    await manager.closeAll()
    answer!([PUBLIC])
    await expect(opening).rejects.toThrow('The process is stopping')
    expect(manager.statuses()).toEqual([])
  })

  it('leaves no listener behind on the connection\'s stop for each attempt, however long a feed keeps failing', async () => {
    routes['/down'] = (_request, response) => response.writeHead(503).end()
    // The abort listeners each signal holds, counted as they are added and removed.
    const held = new Map<EventTarget, number>()
    const { addEventListener, removeEventListener } = EventTarget.prototype
    EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: [EventListenerOrEventListenerObject | null, (boolean | AddEventListenerOptions)?]) {
      if (type === 'abort' && this instanceof AbortSignal) held.set(this, (held.get(this) ?? 0) + 1)
      return addEventListener.call(this, type, ...rest)
    }
    EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, ...rest: [EventListenerOrEventListenerObject | null, (boolean | EventListenerOptions)?]) {
      if (type === 'abort' && this instanceof AbortSignal) held.set(this, (held.get(this) ?? 0) - 1)
      return removeEventListener.call(this, type, ...rest)
    }
    try {
      const failed: string[] = []
      await make().open('https://events.example.test/down', { message: () => {}, failed: info => void failed.push(info.error) })
      await until(() => failed.length >= 15, 5000)
      // One per attempt on the long-lived stop signal would be 15 by now.
      expect(Math.max(0, ...held.values())).toBeLessThan(3)
    } finally {
      EventTarget.prototype.addEventListener = addEventListener
      EventTarget.prototype.removeEventListener = removeEventListener
    }
  })
})

describe('a WebSocket kept for a standard socket: attempts counted, no reconnect, a close code (decision 0014 point 13)', () => {
  const peerOf = (on: WebSocketHandlers, closes: number[] = []): WebSocketPeer => ({
    send: () => {},
    ping: () => {},
    close: (code) => {
      closes.push(code)
      on.closed({ code })
    },
    terminate: () => on.closed({}),
    pause: () => {},
    resume: () => {},
    queued: 0
  })
  const make = (options: Partial<ConnectionManagerOptions> = {}) =>
    new ConnectionManager({ authorize: allowAll, resolve: async () => [PUBLIC], timings: FAST, ...options })

  it('counts every attempt, the first and each reconnect, and lets the counter refuse one', async () => {
    const counted: string[] = []
    let dropping: WebSocketHandlers | undefined
    const manager = make({
      onAttempt: async (url) => {
        counted.push(url.host)
        if (counted.length === 2) throw new OutboundFailure('throttled', 'wss://feed.example.test')
      },
      webSocket: async (_request, on) => {
        dropping = on
        return peerOf(on)
      }
    })
    const failed: string[] = []
    await manager.open('wss://feed.example.test/', { message: () => {}, failed: info => void failed.push(info.error) })
    await until(() => dropping !== undefined)
    dropping!.closed({})
    await until(() => failed.length === 1)
    expect(counted.slice(0, 2)).toEqual(['feed.example.test', 'feed.example.test'])
    expect(failed[0]).toContain('too many calls')
    await manager.closeAll()
  })

  it('refuses the first attempt at once when the plugin is over its limit, and opens nothing', async () => {
    let connected = 0
    const manager = make({
      onAttempt: async () => {
        throw new OutboundFailure('throttled', 'wss://feed.example.test')
      },
      webSocket: async (_request, on) => {
        connected++
        return peerOf(on)
      }
    })
    await expect(manager.open('wss://feed.example.test/', { message: () => {} })).rejects.toMatchObject({ reason: 'throttled' })
    expect(connected).toBe(0)
    expect(manager.statuses()).toEqual([])
  })

  it('does not count an attempt the rules refused', async () => {
    let counted = 0
    const manager = make({ authorize: async () => ({ allow: false, reason: 'host' }), onAttempt: async () => void counted++ })
    await expect(manager.open('wss://evil.example.test/', { message: () => {} })).rejects.toBeInstanceOf(OutboundRefusal)
    expect(counted).toBe(0)
  })

  it('with reconnect off ends for good when the server closes it, and when the attempt fails', async () => {
    const closed: { willReconnect: boolean }[] = []
    let on: WebSocketHandlers | undefined
    let attempts = 0
    const manager = make({ webSocket: async (_request, handlers) => (on = handlers, attempts++, peerOf(handlers)) })
    const connection = await manager.open('wss://feed.example.test/', { reconnect: false, message: () => {}, closed: info => void closed.push(info) })
    await until(() => on !== undefined)
    on!.closed({ code: 1001 })
    await until(() => closed.length === 1)
    expect(closed[0]!.willReconnect).toBe(false)
    expect(connection.state).toBe('closed')
    expect(attempts).toBe(1)

    const failed: { willReconnect: boolean }[] = []
    const unreachable = async (): Promise<never> => {
      throw new OutboundFailure('connection', 'wss://feed.example.test')
    }
    const broken = make({ webSocket: unreachable })
    const second = await broken.open('wss://feed.example.test/', { reconnect: false, message: () => {}, failed: info => void failed.push(info) })
    await until(() => failed.length === 1)
    expect(failed[0]!.willReconnect).toBe(false)
    expect(second.state).toBe('failed')
  })

  it('closes with the code the plugin gives, 1000 when it gives none', async () => {
    const closes: number[] = []
    const manager = make({ webSocket: async (_request, on) => peerOf(on, closes) })
    const opened: number[] = []
    const first = await manager.open('wss://feed.example.test/', { open: () => void opened.push(1), message: () => {} })
    await until(() => opened.length === 1)
    await first.close(4000)
    const second = await manager.open('wss://feed.example.test/', { open: () => void opened.push(2), message: () => {} })
    await until(() => opened.length === 2)
    await second.close()
    expect(closes).toEqual([4000, 1000])
  })
})

describe('the shared count of a plugin\'s connections across its threads (decision 0014 point 13.3)', () => {
  it('raises the total only below the limit, keeps each thread\'s share in its slot, and frees a thread\'s slot at once', () => {
    // Two threads' slots, then the total.
    const view = new Int32Array(new SharedArrayBuffer(3 * 4))
    const one = sharedConnectionLimiter(view, 0, 3)
    const two = sharedConnectionLimiter(view, 1, 3)
    expect([one.acquire(), one.acquire(), two.acquire()].every(release => release !== null)).toBe(true)
    expect(Array.from(view)).toEqual([2, 1, 3])
    expect(two.acquire()).toBeNull()
    // The first thread ended: its two connections died with it, and the other thread may open them.
    freeConnectionSlot(view, 0)
    expect(Array.from(view)).toEqual([0, 1, 1])
    expect(two.acquire()).not.toBeNull()
    expect(two.acquire()).not.toBeNull()
    expect(two.acquire()).toBeNull()
  })
})
