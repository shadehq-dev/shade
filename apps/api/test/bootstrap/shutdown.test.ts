import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '../../src/bootstrap/lifecycle.ts'
import { createShutdown } from '../../src/bootstrap/shutdown.ts'

/** A server whose close() ends when `finish()` is called (the last request ended). */
function fakeServer() {
  let closed: (() => void) | undefined
  const server = {
    refused: false,
    idleClosed: 0,
    allClosed: 0,
    close(callback: (error?: Error) => void) {
      server.refused = true
      closed = () => callback()
    },
    closeIdleConnections: () => void server.idleClosed++,
    closeAllConnections: () => void server.allClosed++,
    finish: () => closed?.()
  }
  return server
}

function setup(options: { work?: () => Promise<void>, graceMs?: number, drainMs?: number, closeRuntime?: () => Promise<void> } = {}) {
  const lifecycle = createLifecycle()
  const server = fakeServer()
  const order: string[] = []
  const exits: number[] = []
  const logs: string[] = []
  const shutdown = createShutdown({
    lifecycle,
    server,
    endRealtimeStreams: () => void order.push('realtime streams ended'),
    stopRoleWork: options.work ?? (async () => void order.push('work stopped')),
    closeRuntime: options.closeRuntime ?? (async () => void order.push('runtime closed')),
    graceMs: options.graceMs ?? 30_000,
    drainMs: options.drainMs ?? 0,
    exit: code => void exits.push(code),
    log: line => void logs.push(line)
  })
  return { lifecycle, server, order, exits, logs, shutdown }
}

describe('createShutdown', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('turns readiness down and refuses new connections at once, lets the request in flight finish, then closes the runtime and exits 0', async () => {
    const { lifecycle, server, order, exits, shutdown } = setup()
    shutdown('SIGTERM')
    expect(lifecycle.stopping).toBe(true)
    expect(server.refused).toBe(true)
    expect(server.idleClosed).toBe(1)
    await vi.advanceTimersByTimeAsync(5000)
    // A request is still running: the runtime (and its database pool) stays open and the process does not exit.
    expect(order).toEqual(['work stopped', 'realtime streams ended'])
    expect(exits).toEqual([])
    server.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['work stopped', 'realtime streams ended', 'runtime closed'])
    expect(exits).toEqual([0])
  })

  it('closes connections that went idle after their request ended', async () => {
    const { server, shutdown } = setup()
    shutdown('SIGTERM')
    await vi.advanceTimersByTimeAsync(1000)
    expect(server.idleClosed).toBeGreaterThan(3)
  })

  it('does nothing on a second signal', async () => {
    const { server, order, shutdown } = setup()
    shutdown('SIGTERM')
    shutdown('SIGINT')
    server.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(order.filter(step => step === 'work stopped')).toHaveLength(1)
  })

  it('exits 1 at the deadline, saying what was still running', async () => {
    const { server, exits, logs, order, shutdown } = setup({ work: () => new Promise(() => {}) })
    shutdown('SIGTERM')
    await vi.advanceTimersByTimeAsync(29_999)
    expect(exits).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(exits).toEqual([1])
    expect(logs).toEqual(['shutdown: 30 seconds passed; still running: requests in flight, background work'])
    expect(server.allClosed).toBe(1)
    expect(order).not.toContain('runtime closed')
  })

  describe('with a drain delay', () => {
    it('turns readiness down at once, keeps serving and keeping connections until the delay passes, then closes the listener', async () => {
      const { lifecycle, server, order, exits, shutdown } = setup({ drainMs: 3000 })
      shutdown('SIGTERM')
      expect(lifecycle.stopping).toBe(true)
      await vi.advanceTimersByTimeAsync(2999)
      // Still accepting: nothing refused, no idle connection closed, the streams not told to reconnect yet.
      expect(server.refused).toBe(false)
      expect(server.idleClosed).toBe(0)
      expect(order).toEqual(['work stopped'])
      await vi.advanceTimersByTimeAsync(1)
      expect(server.refused).toBe(true)
      expect(server.idleClosed).toBe(1)
      expect(order).toEqual(['work stopped', 'realtime streams ended'])
      expect(exits).toEqual([])
      server.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(order).toEqual(['work stopped', 'realtime streams ended', 'runtime closed'])
      expect(exits).toEqual([0])
    })

    it('counts the deadline from when the listener closes', async () => {
      const { server, exits, logs, shutdown } = setup({ drainMs: 3000, graceMs: 120_000, work: () => new Promise(() => {}) })
      shutdown('SIGTERM')
      await vi.advanceTimersByTimeAsync(3000 + 119_999)
      expect(exits).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(exits).toEqual([1])
      expect(logs).toEqual(['shutdown: 120 seconds passed; still running: requests in flight, background work'])
      expect(server.allClosed).toBe(1)
    })

    it('does not start a second drain on a second signal', async () => {
      const { server, shutdown } = setup({ drainMs: 3000 })
      shutdown('SIGTERM')
      await vi.advanceTimersByTimeAsync(2000)
      shutdown('SIGTERM')
      await vi.advanceTimersByTimeAsync(1000)
      expect(server.refused).toBe(true)
    })
  })

  it('exits 1 when closing fails', async () => {
    const { server, exits, shutdown } = setup({ closeRuntime: () => Promise.reject(new Error('pool')) })
    shutdown('SIGTERM')
    server.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(exits).toEqual([1])
  })
})
