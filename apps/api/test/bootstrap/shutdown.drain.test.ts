import { createServer, request, Agent, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '../../src/bootstrap/lifecycle.ts'
import { createShutdown } from '../../src/bootstrap/shutdown.ts'

/** One GET on the given agent: the status, or the error code when the connection was refused or cut. */
function get(port: number, agent: Agent, path = '/'): Promise<string> {
  return new Promise((resolve) => {
    const req = request({ port, host: '127.0.0.1', path, agent }, (res) => {
      res.resume()
      res.on('end', () => resolve(String(res.statusCode)))
    })
    req.on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message))
    req.end()
  })
}

describe('a stop with a drain delay, on a real server', () => {
  let server: Server | undefined
  afterEach(() => {
    server?.closeAllConnections()
    server?.close()
    vi.restoreAllMocks()
  })

  it('serves requests in flight, kept connections and new ones until the delay passes; only then are new connections refused', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const lifecycle = createLifecycle()
    // `/slow` is a request in flight when the stop begins (an upload, say): it answers only when the test lets it.
    let release: () => void = () => {}
    const released = new Promise<void>(resolve => (release = resolve))
    let slowInFlight = false
    server = createServer((req, res) => {
      if (req.url !== '/slow') return void res.end('ok')
      slowInFlight = true
      void released.then(() => {
        slowInFlight = false
        res.end('ok')
      })
    })
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const kept = new Agent({ keepAlive: true, maxSockets: 1 })
    expect(await get(port, kept)).toBe('200')

    const exits: number[] = []
    const shutdown = createShutdown({
      lifecycle,
      server,
      endRealtimeStreams: () => {},
      stopRoleWork: async () => {},
      closeRuntime: async () => {},
      graceMs: 20_000,
      drainMs: 1500,
      exit: code => void exits.push(code),
      log: () => {}
    })
    const slow = get(port, new Agent({ keepAlive: false }), '/slow')
    await vi.waitFor(() => expect(slowInFlight).toBe(true))
    shutdown('SIGTERM')
    expect(lifecycle.stopping).toBe(true)

    // During the drain (well inside it): the kept connection still answers, and so does a new one.
    expect(await get(port, kept)).toBe('200')
    expect(await get(port, new Agent({ keepAlive: false }))).toBe('200')
    expect(exits).toEqual([])

    // After it the listener is closed: new connections fail, while the request in flight is still waiting.
    await vi.waitFor(async () => expect(await get(port, new Agent({ keepAlive: false }))).toBe('ECONNREFUSED'), { timeout: 5000, interval: 100 })
    expect(slowInFlight).toBe(true)
    expect(exits).toEqual([])
    release()
    expect(await slow).toBe('200')
    await vi.waitFor(() => expect(exits).toEqual([0]))
  })
})

describe('a stop before the API port opened (SHADE_HEALTH_PORT, start-up still going on)', () => {
  it('has no listener to close and exits cleanly', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const exits: number[] = []
    // A node:http server that never listened: close() reports ERR_SERVER_NOT_RUNNING.
    const server = createServer()
    const shutdown = createShutdown({
      lifecycle: createLifecycle(),
      server,
      endRealtimeStreams: () => {},
      stopRoleWork: async () => {},
      closeRuntime: async () => {},
      graceMs: 20_000,
      drainMs: 0,
      exit: code => void exits.push(code),
      log: () => {}
    })
    shutdown('SIGTERM')
    await vi.waitFor(() => expect(exits).toEqual([0]))
    vi.restoreAllMocks()
  })
})
