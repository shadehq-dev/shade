import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLifecycle } from '../../src/bootstrap/lifecycle.ts'
import { createShutdown } from '../../src/bootstrap/shutdown.ts'

/** A server whose close() ends when `finish()` is called (the last request ended). */
function fakeServer() {
  let closed: (() => void) | undefined
  const server = {
    refused: false,
    closeCalls: 0,
    idleClosed: 0,
    allClosed: 0,
    close(callback: (error?: Error) => void) {
      server.refused = true
      server.closeCalls++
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
      expect(lifecycle.closed).toBe(false)
      // Still accepting: nothing refused, no idle connection closed, the streams not told to reconnect yet.
      expect(server.refused).toBe(false)
      expect(server.idleClosed).toBe(0)
      expect(order).toEqual(['work stopped'])
      await vi.advanceTimersByTimeAsync(1)
      expect(lifecycle.closed).toBe(true)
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

    it('does not start a second drain, or stop the work again, on a second signal', async () => {
      const stops: string[] = []
      const { server, order, shutdown } = setup({ drainMs: 3000, work: async () => void stops.push('work') })
      shutdown('SIGTERM')
      await vi.advanceTimersByTimeAsync(2000)
      shutdown('SIGINT')
      await vi.advanceTimersByTimeAsync(1000)
      expect(server.refused).toBe(true)
      // One work stop, one listener close, one tell of the streams, however many signals came.
      expect(stops).toEqual(['work'])
      expect(server.closeCalls).toBe(1)
      expect(order.filter(step => step === 'realtime streams ended')).toHaveLength(1)
    })

    it('starts no drain timer, deadline or sweep when the work fails to stop during the drain', async () => {
      const { server, exits, logs, shutdown } = setup({ drainMs: 3000, work: () => Promise.reject(new Error('stuck')) })
      shutdown('SIGTERM')
      await vi.advanceTimersByTimeAsync(0)
      expect(exits).toEqual([1])
      expect(logs).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(200_000)
      // The listener never closed, no deadline fired a second exit, and no timer is left.
      expect(server.refused).toBe(false)
      expect(exits).toEqual([1])
      expect(vi.getTimerCount()).toBe(0)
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
