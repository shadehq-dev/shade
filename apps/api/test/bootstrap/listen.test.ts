import type { Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHttpServer, httpTimeouts, listen, listenOn } from '../../src/bootstrap/listen.ts'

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
