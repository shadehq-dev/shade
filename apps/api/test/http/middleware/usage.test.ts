import { memoryCoordination, type MemoryCoordination } from '@shadestack/core/services'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { Runtime } from '../../../src/bootstrap/runtime.ts'
import type { AppEnv } from '../../../src/http/env.ts'
import { countRequests } from '../../../src/http/middleware/usage.ts'

/** The keys the counters were hit with, in order. */
function watch(ports: MemoryCoordination): string[] {
  const keys: string[] = []
  const hit = ports.counters.hit.bind(ports.counters)
  ports.counters.hit = (key, window) => {
    keys.push(key)
    return hit(key, window)
  }
  return keys
}

function app(ports: MemoryCoordination, answer = () => new Response('ok')) {
  const runtime = { redis: { ports } } as unknown as Runtime
  return new Hono<AppEnv>()
    .use(async (c, next) => {
      c.set('runtime', runtime)
      await next()
    })
    .use(countRequests())
    .get('/x', () => answer())
}

describe('countRequests', () => {
  it('counts each request on the hour\'s counter and lets it through', async () => {
    const ports = memoryCoordination()
    const keys = watch(ports)
    const server = app(ports)
    for (let i = 0; i < 3; i++) expect((await server.request('/x')).status).toBe(200)
    expect(keys).toHaveLength(3)
    expect(keys[0]).toMatch(/^usage:requests:\d{4}-\d{2}-\d{2}T\d{2}$/)
    expect(await ports.counters.peek(keys[0]!)).toBeGreaterThanOrEqual(1)
  })

  it('counts a request whose answer is an error too', async () => {
    const ports = memoryCoordination()
    const keys = watch(ports)
    const response = await app(ports, () => new Response('no', { status: 500 })).request('/x')
    expect(response.status).toBe(500)
    expect(keys).toHaveLength(1)
  })

  it('never fails a request when the counter is down', async () => {
    const ports = memoryCoordination()
    ports.counters.hit = () => Promise.reject(new Error('Redis is down'))
    expect((await app(ports).request('/x')).status).toBe(200)
  })

  it('does not wait for the counter before answering', async () => {
    const ports = memoryCoordination()
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    ports.counters.hit = async () => {
      await gate
      return { count: 1, allowed: true, resetAt: 0 }
    }
    expect((await app(ports).request('/x')).status).toBe(200)
    release()
  })
})
