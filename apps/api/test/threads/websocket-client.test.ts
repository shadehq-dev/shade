import { createHash } from 'node:crypto'
import { createServer as createHttpsServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../../../../shade/test/testing/fixtures/outbound-tls.ts'
import { sharedConnectionLimiter, type ConnectionStatus } from '@shadestack/core/services'
import { ConnectionLimitError, ConnectionManager, localConnectionLimiter, type ConnectionManagerOptions, type ConnectionOptions } from '@shadestack/core/testing'
import { connectWebSocket } from '../../src/threads/websocket-client.ts'

const OPCODE = { text: 1, binary: 2, close: 8, ping: 9, pong: 10 } as const
type OutboundVerdict = Awaited<ReturnType<ConnectionManagerOptions['authorize']>>

/*
 * Long-lived connections (decision 0014 point 13). A local https server with its own certificate stands in for the internet, as in
 * `outbound.test.ts`: names resolve through a stub to a public address and `dial` sends the connection for a
 * checked address to the local server. The server speaks WebSocket by hand, so what it sees is what the client sent.
 */

const PUBLIC = '8.8.8.8'
const allowAll = async (url: URL): Promise<OutboundVerdict> => (url.port === '' ? { allow: true } : { allow: false, reason: 'port' })
const FAST = { idleMs: 60_000, pingMs: 60_000, backlogGraceMs: 200, stableMs: 60_000, closeGraceMs: 100, connectMs: 2000, backoff: { firstMs: 10, maxMs: 20, jitter: 0 } }

/** An unmasked server frame. */
function serverFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length
  if (length < 126) return Buffer.concat([Buffer.from([0x80 | opcode, length]), payload])
  if (length < 65_536) return Buffer.concat([Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]), payload])
  const header = Buffer.alloc(10)
  header[0] = 0x80 | opcode
  header[1] = 127
  header.writeBigUInt64BE(BigInt(length), 2)
  return Buffer.concat([header, payload])
}

/** The frames a client sent, unmasked (small ones). */
function clientFrames(chunk: Buffer): { opcode: number, payload: Buffer }[] {
  const frames: { opcode: number, payload: Buffer }[] = []
  let at = 0
  while (at + 2 <= chunk.length) {
    const opcode = chunk[at]! & 0x0f
    const length = chunk[at + 1]! & 0x7f
    const mask = chunk.subarray(at + 2, at + 6)
    const payload = Buffer.from(chunk.subarray(at + 6, at + 6 + length))
    for (let index = 0; index < payload.length; index++) payload[index] = payload[index]! ^ mask[index % 4]!
    frames.push({ opcode, payload })
    at += 6 + length
  }
  return frames
}

const until = async (check: () => boolean, ms = 3000) => {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('WebSocket connections through ws (decision 0014 point 13)', () => {
  let server: Server
  let port = 0
  /** What the local server saw of each upgrade: path, host, authorization, subprotocol. */
  const upgrades: { path: string, host: string, authorization: string | null, protocol: string | null }[] = []
  /** What clients sent over WebSockets: frames as read. */
  const received: { opcode: number, text: string }[] = []
  const sockets = new Set<Duplex>()
  /** What the server does with upgrades, by path. */
  const behaviours: Record<string, (socket: Duplex) => void> = {}
  const routes: Record<string, (request: IncomingMessage, response: ServerResponse) => void> = {}

  beforeAll(async () => {
    server = createHttpsServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (request, response) => {
      const route = routes[request.url ?? '']
      if (route) route(request, response)
      else response.writeHead(404).end()
    })
    server.on('upgrade', (request: IncomingMessage, socket: Duplex) => {
      const path = request.url ?? ''
      upgrades.push({ path, host: request.headers.host ?? '', authorization: request.headers.authorization ?? null, protocol: (request.headers['sec-websocket-protocol'] as string | undefined) ?? null })
      if (path === '/redirect') {
        socket.end('HTTP/1.1 302 Found\r\nlocation: https://elsewhere.example.test/\r\ncontent-length: 0\r\n\r\n')
        return
      }
      const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
      const protocol = String(request.headers['sec-websocket-protocol'] ?? '').split(',')[0]
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n${protocol ? `sec-websocket-protocol: ${protocol}\r\n` : ''}\r\n`)
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => {})
      socket.on('data', (chunk: Buffer) => {
        for (const frame of clientFrames(chunk)) {
          received.push({ opcode: frame.opcode, text: frame.payload.toString() })
          if (frame.opcode === OPCODE.ping) socket.write(serverFrame(OPCODE.pong, frame.payload))
          if (frame.opcode === OPCODE.close) socket.end(serverFrame(OPCODE.close, frame.payload.subarray(0, 2)))
        }
      })
      behaviours[path.split('?')[0]!]?.(socket)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    for (const socket of sockets) socket.destroy()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })

  const managers: ConnectionManager[] = []
  afterEach(async () => {
    await Promise.all(managers.splice(0).map(manager => manager.closeAll()))
    for (const key of Object.keys(behaviours)) Reflect.deleteProperty(behaviours, key)
    for (const key of Object.keys(routes)) Reflect.deleteProperty(routes, key)
    upgrades.length = 0
    received.length = 0
  })

  const dialed: string[] = []
  const make = (options: Partial<ConnectionManagerOptions> = {}) => {
    const manager = new ConnectionManager({
      authorize: allowAll,
      webSocket: connectWebSocket,
      resolve: async () => [PUBLIC],
      dial: (address) => {
        dialed.push(address)
        return { host: '127.0.0.1', port }
      },
      ca: TEST_TLS_CERT,
      timings: FAST,
      ...options
    })
    managers.push(manager)
    return manager
  }
  /** Handlers that record what they hear. */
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

  it('opens a WebSocket to the checked address: text and binary come in, messages go out, headers reach the host', async () => {
    dialed.length = 0
    behaviours['/feed'] = (socket) => {
      socket.write(serverFrame(OPCODE.text, Buffer.from('hello')))
      socket.write(serverFrame(OPCODE.binary, Buffer.from([1, 2, 3])))
    }
    const { heard, options } = listen()
    const connection = await make().open('wss://feed.example.test/feed?token=abc', { ...options, headers: { authorization: 'Bearer key', Host: 'evil.example', Upgrade: 'other' }, protocols: ['v1'] })
    expect(connection.kind).toBe('websocket')
    await until(() => heard.messages.length === 2)
    expect(heard.messages).toEqual(['hello', new Uint8Array([1, 2, 3])])
    expect(heard.opened).toBe(1)
    expect(connection.send('ping me')).toBe(true)
    await until(() => received.some(frame => frame.text === 'ping me'))
    expect(upgrades[0]).toEqual({ path: '/feed?token=abc', host: 'feed.example.test', authorization: 'Bearer key', protocol: 'v1' })
    // The connection went to the address that was checked, once.
    expect(dialed).toEqual([PUBLIC])
    await connection.close()
    expect(heard.closed).toEqual([{ reason: 'closed', code: 1000, willReconnect: false }])
    expect(connection.state).toBe('closed')
    expect(connection.send('late')).toBe(false)
  })

  it('answers the server\'s pings', async () => {
    behaviours['/ping'] = socket => socket.write(serverFrame(OPCODE.ping, Buffer.from('are you there')))
    const { options } = listen()
    await make().open('wss://feed.example.test/ping', options)
    await until(() => received.some(frame => frame.opcode === OPCODE.pong && frame.text === 'are you there'))
  })

  it('does not follow a redirect on an upgrade: it is refused and the connection does not come back', async () => {
    const { heard, options } = listen()
    const connection = await make().open('wss://feed.example.test/redirect', options)
    await until(() => heard.failed.length === 1)
    expect(heard.failed[0]).toMatchObject({ willReconnect: false })
    expect(heard.failed[0]!.error).toContain('wss://feed.example.test')
    expect(heard.failed[0]!.error).not.toContain('elsewhere')
    expect(upgrades.map(upgrade => upgrade.path)).toEqual(['/redirect'])
    expect(connection.state).toBe('failed')
  })

  it('opens a dropped connection again with backoff, asking the rules at every attempt', async () => {
    let asked = 0
    let first = true
    behaviours['/drop'] = (socket) => {
      if (first) {
        first = false
        socket.write(serverFrame(OPCODE.close, Buffer.from([0x03, 0xe8])))
        socket.end()
      } else {
        socket.write(serverFrame(OPCODE.text, Buffer.from('back')))
      }
    }
    const { heard, options } = listen()
    const connection = await make({ authorize: async () => {
      asked++
      return { allow: true }
    } }).open('wss://feed.example.test/drop', options)
    await until(() => heard.messages.includes('back'))
    expect(heard.closed[0]).toEqual({ reason: 'server', code: 1000, willReconnect: true })
    expect(heard.opened).toBe(2)
    expect(asked).toBe(2)
    expect(connection.state).toBe('open')
  })

  it('stops reconnecting, and says why, when the rules withdraw the host', async () => {
    let allowed = true
    behaviours['/gone'] = socket => socket.end()
    const { heard, options } = listen()
    const connection = await make({ authorize: async () => (allowed ? { allow: true } : { allow: false, reason: 'host' }) }).open('wss://feed.example.test/gone', { ...options, open: () => void (allowed = false) })
    await until(() => heard.failed.length > 0)
    expect(heard.failed[0]).toMatchObject({ willReconnect: false })
    expect(connection.state).toBe('failed')
  })

  it('closes a message over 1 MB and a connection that is quiet too long, and tries again', async () => {
    behaviours['/big'] = socket => socket.write(serverFrame(OPCODE.binary, Buffer.alloc(1024 * 1024 + 1)))
    const big = listen()
    await make().open('wss://feed.example.test/big', big.options)
    await until(() => big.heard.closed.length > 0)
    expect(big.heard.closed[0]).toMatchObject({ reason: 'too-large', code: 1009, willReconnect: true })
    expect(big.heard.messages).toEqual([])

    behaviours['/quiet'] = () => {}
    const quiet = listen()
    await make({ timings: { ...FAST, idleMs: 150 } }).open('wss://feed.example.test/quiet', quiet.options)
    await until(() => quiet.heard.closed.length > 0)
    expect(quiet.heard.closed[0]).toMatchObject({ reason: 'idle', willReconnect: true })
  })

  it('closes a connection whose process cannot keep up, and reports it', async () => {
    behaviours['/flood'] = (socket) => {
      for (let index = 0; index < 4; index++) socket.write(serverFrame(OPCODE.binary, Buffer.alloc(600 * 1024)))
    }
    const closed: string[] = []
    await make().open('wss://feed.example.test/flood', { message: () => new Promise<void>(() => {}), closed: info => void closed.push(info.reason) })
    await until(() => closed.length > 0)
    expect(closed[0]).toBe('too-slow')
  })

  it('hands messages over in order, one at a time', async () => {
    behaviours['/order'] = (socket) => {
      for (const word of ['a', 'b', 'c']) socket.write(serverFrame(OPCODE.text, Buffer.from(word)))
    }
    const log: string[] = []
    let inside = 0
    await make().open('wss://feed.example.test/order', {
      message: async (message) => {
        inside++
        expect(inside).toBe(1)
        await new Promise(resolve => setTimeout(resolve, 10))
        log.push(String(message))
        inside--
      }
    })
    await until(() => log.length === 3)
    expect(log).toEqual(['a', 'b', 'c'])
  })

  it('holds at most 8 per plugin, and a closed connection frees its place', async () => {
    behaviours['/hold'] = () => {}
    const manager = make({ limiter: localConnectionLimiter() })
    const { options } = listen()
    const open = []
    for (let index = 0; index < 8; index++) open.push(await manager.open('wss://feed.example.test/hold', options))
    await expect(manager.open('wss://feed.example.test/hold', options)).rejects.toBeInstanceOf(ConnectionLimitError)
    await open[0]!.close()
    await expect(manager.open('wss://feed.example.test/hold', options)).resolves.toBeDefined()
    expect(manager.statuses()).toHaveLength(8)
  })

  it('counts across the threads of one plugin with the shared limiter, never past the limit', () => {
    const view = new Int32Array(new SharedArrayBuffer(4 * 4))
    const one = sharedConnectionLimiter(view, 0, 3)
    const two = sharedConnectionLimiter(view, 1, 3)
    const releases = [one.acquire(), two.acquire(), one.acquire()]
    expect(releases.every(release => release !== null)).toBe(true)
    expect(two.acquire()).toBeNull()
    releases[1]!()
    releases[1]!()
    expect(one.acquire()).not.toBeNull()
    // Each thread's share in its slot, the plugin's total last.
    expect(Array.from(view)).toEqual([3, 0, 0, 3])
  })

  it('reports each connection\'s state, with the scheme and host only', async () => {
    behaviours['/state'] = () => {}
    const seen: ConnectionStatus[][] = []
    const manager = make({ onChange: statuses => void seen.push(statuses) })
    const { heard, options } = listen()
    await manager.open('wss://feed.example.test/state?token=secret', options)
    await until(() => heard.opened === 1)
    expect(manager.statuses()).toEqual([{ kind: 'websocket', target: 'wss://feed.example.test', state: 'open', reconnects: 0, lastError: null }])
    expect(JSON.stringify(seen)).not.toContain('secret')
    await manager.closeAll()
    expect(seen.at(-1)).toEqual([])
  })

  it('closes every connection when told to stop, the server sees the close, and nothing new opens', async () => {
    behaviours['/stop'] = () => {}
    const manager = make()
    const { heard, options } = listen()
    await manager.open('wss://feed.example.test/stop', options)
    await manager.open('wss://feed.example.test/stop', options)
    await until(() => heard.opened === 2)
    await manager.closeAll()
    expect(received.filter(frame => frame.opcode === OPCODE.close)).toHaveLength(2)
    expect(heard.closed.map(info => info.willReconnect)).toEqual([false, false])
    await expect(manager.open('wss://feed.example.test/stop', options)).rejects.toThrow(/stopping/)
  })

  it('tells the plugin\'s log when a handler throws, and goes on', async () => {
    behaviours['/throws'] = (socket) => {
      socket.write(serverFrame(OPCODE.text, Buffer.from('a')))
      socket.write(serverFrame(OPCODE.text, Buffer.from('b')))
    }
    const errors: unknown[] = []
    const got: string[] = []
    await make({ onHandlerError: error => void errors.push(error) }).open('wss://feed.example.test/throws', {
      message: (message) => {
        got.push(String(message))
        if (message === 'a') throw new Error('boom')
      }
    })
    await until(() => got.length === 2)
    expect(errors).toHaveLength(1)
  })
})
