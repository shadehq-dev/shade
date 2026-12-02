import type { Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHttpServer, createListeners, httpTimeouts, listen, listenOn } from '../../src/bootstrap/listen.ts'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(resolve))))
})

/** Starts the API's server the way src/server.ts does, on a free port, with a small app. */
async function start(keepAliveTimeoutMs: number): Promise<{ server: Server, port: number }> {
  let server!: Server
  const port = await new Promise<number>((resolve) => {
    server = listen(() => new Response('ok'), { port: 0, hostname: '127.0.0.1', keepAliveTimeoutMs }, (info: AddressInfo) => resolve(info.port))
  })
  servers.push(server)
  return { server, port }
}

describe('the API\'s HTTP server (bootstrap/listen.ts)', () => {
  it('keeps idle connections open longer than a proxy in front of it, with headers one second more', async () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' })
    expect(config.KEEP_ALIVE_TIMEOUT_MS).toBe(125_000)
    const { server } = await start(config.KEEP_ALIVE_TIMEOUT_MS)
    expect(server.keepAliveTimeout).toBe(125_000)
    expect(server.headersTimeout).toBe(126_000)
    // Above Traefik's 90 s and Caddy's 2 minutes; Node wants the headers timeout above the keep-alive timeout and
    // below its request timeout.
    expect(server.keepAliveTimeout).toBeGreaterThan(120_000)
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout)
    expect(server.headersTimeout).toBeLessThan(server.requestTimeout)
  })

  it('uses the configured timeout on real connections', async () => {
    expect(httpTimeouts(7_000)).toEqual({ keepAliveTimeout: 7_000, headersTimeout: 8_000 })
    // A short timeout, so the test can watch the server close an idle keep-alive connection by itself. A plain socket,
    // so no client closes it first.
    const { port } = await start(300)
    const closedAfter = await new Promise<number>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n'))
      let answered = 0
      socket.on('data', (chunk) => {
        if (!answered && chunk.toString().includes('ok')) answered = Date.now()
      })
      socket.on('error', reject)
      socket.on('close', () => answered ? resolve(Date.now() - answered) : reject(new Error('closed before answering')))
    })
    expect(closedAfter).toBeGreaterThanOrEqual(250)
    expect(closedAfter).toBeLessThan(3_000)
  })

  it('can be made before it listens, and opens its port later', async () => {
    const server = createHttpServer(() => new Response('ok'), { port: 0, hostname: '127.0.0.1', keepAliveTimeoutMs: 1000 })
    servers.push(server)
    expect(server.listening).toBe(false)
    expect(server.keepAliveTimeout).toBe(1000)
    const port = await new Promise<number>(resolve => listenOn(server, { port: 0, hostname: '127.0.0.1' }, info => resolve(info.port)))
    expect(server.listening).toBe(true)
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)
  })

  it('asks the client to close the connection while it drains, and not before', async () => {
    let draining = false
    const server = createHttpServer(() => new Response('ok'), { port: 0, hostname: '127.0.0.1', keepAliveTimeoutMs: 1000, draining: () => draining })
    servers.push(server)
    const port = await new Promise<number>(resolve => listenOn(server, { port: 0, hostname: '127.0.0.1' }, info => resolve(info.port)))
    const connectionHeader = async () => (await fetch(`http://127.0.0.1:${port}/`, { keepalive: false })).headers.get('connection')
    expect(await connectionHeader()).toBe('keep-alive')
    draining = true
    expect(await connectionHeader()).toBe('close')
  })
})

describe('the API\'s listeners (createListeners)', () => {
  const opened: Server[] = []
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(server => new Promise(resolve => server.close(resolve))))
  })
  let ports: Record<string, number> = {}
  beforeEach(() => {
    ports = {}
  })
  const make = (options: { healthPort: number | null, stopping?: () => boolean }) => {
    const listeners = createListeners(() => new Response('app'), {
      port: 0,
      hostname: '127.0.0.1',
      keepAliveTimeoutMs: 1000,
      healthPort: options.healthPort,
      stopping: options.stopping ?? (() => false),
      onListening: (name, info) => void (ports[name] = info.port)
    })
    opened.push(listeners.server)
    if (listeners.healthServer) opened.push(listeners.healthServer)
    return listeners
  }
  const refused = (port: number) => fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true)

  it('listens at once on one port without a health port', async () => {
    const listeners = make({ healthPort: null })
    await vi.waitFor(() => expect(listeners.server.listening).toBe(true))
    expect(listeners.healthServer).toBeUndefined()
  })

  it('answers only the health checks on the health port, and opens the API port when told', async () => {
    const listeners = make({ healthPort: 45_000 + (process.pid % 1000) })
    await vi.waitFor(() => expect(listeners.healthServer?.listening).toBe(true))
    const health = `http://127.0.0.1:${ports.health}`
    expect(listeners.server.listening).toBe(false)
    expect(await (await fetch(`${health}/health`)).text()).toBe('app')
    expect(await (await fetch(`${health}/health/live`)).text()).toBe('app')
    for (const path of ['/', '/api/v1/content/site', '/health/other', '/healthz', '/api/auth/me']) expect((await fetch(`${health}${path}`)).status, path).toBe(404)
    // Still closed after all that, until it is opened (and a second call changes nothing).
    expect(listeners.server.listening).toBe(false)
    listeners.open()
    await vi.waitFor(() => expect(ports.api).toBeGreaterThan(0))
    expect(listeners.server.listening).toBe(true)
    expect((await fetch(`http://127.0.0.1:${ports.api}/anything`)).status).toBe(200)
    listeners.open()
  })

  it('never opens the API port when a stop came first', async () => {
    let stopping = false
    const listeners = make({ healthPort: 45_000 + ((process.pid + 7) % 1000), stopping: () => stopping })
    await vi.waitFor(() => expect(listeners.healthServer?.listening).toBe(true))
    stopping = true
    listeners.open()
    expect(listeners.server.listening).toBe(false)
    listeners.closeHealth()
    await vi.waitFor(() => expect(listeners.healthServer?.listening).toBe(false))
    expect(await refused(ports.health!)).toBe(true)
  })
})
