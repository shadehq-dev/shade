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
    server = createServer((req, res) => {
      // `/slow` is a request in flight when the stop begins (an upload, say); the others answer at once.
      setTimeout(() => res.end('ok'), req.url === '/slow' ? 600 : 0)
    })
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const kept = new Agent({ keepAlive: true, maxSockets: 1 })
    expect(await get(port, kept)).toBe('200')

    const exits: number[] = []
    const shutdown = createShutdown({
      lifecycle,
      server: server,
      endRealtimeStreams: () => {},
      stopRoleWork: async () => {},
      closeRuntime: async () => {},
      graceMs: 5000,
      drainMs: 400,
      exit: code => void exits.push(code),
      log: () => {}
    })
    const slow = get(port, new Agent({ keepAlive: false }), '/slow')
    await new Promise(resolve => setTimeout(resolve, 50))
    shutdown('SIGTERM')
    expect(lifecycle.stopping).toBe(true)

    // During the drain: the kept connection still answers, and so does a new one.
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(await get(port, kept)).toBe('200')
    expect(await get(port, new Agent({ keepAlive: false }))).toBe('200')
    expect(exits).toEqual([])

    // After it the listener is closed: new connections fail, and the request that was in flight still finishes.
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(await get(port, new Agent({ keepAlive: false }))).toBe('ECONNREFUSED')
    expect(await slow).toBe('200')
    await vi.waitFor(() => expect(exits).toEqual([0]))
  })
})
