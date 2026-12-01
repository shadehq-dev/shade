import { describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { memoryRedis } from '../testing/redis.ts'
import { testRuntime } from '../testing/runtime.ts'

// Nothing listens on the test runtime's database (port 1): Postgres is down, Redis is the memory ports'.
function app(role: string, starting = false) {
  const runtime = testRuntime({ SHADE_API_ROLE: role }, { redis: memoryRedis() })
  runtime.lifecycle.starting = starting
  return { app: createApp(runtime), runtime }
}

describe('the health checks (decision 0004 point 13)', () => {
  it.each(['admin', 'public', 'worker', 'all'])('/health/live answers 200 on the %s role whatever the dependencies do', async (role) => {
    const res = await app(role).app.request('/health/live')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, role })
  })

  it.each(['public', 'worker'])('/health is 503 on the %s role, naming Postgres, while it does not answer', async (role) => {
    const res = await app(role).app.request('/health')
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, role, checks: { redis: 'up', database: 'down', started: 'up', migrations: 'up', running: 'up', maintenance: 'off' } })
  })

  it('answers only the health checks while it starts, and everything else 503', async () => {
    const { app: starting } = app('public', true)
    expect((await starting.request('/health/live')).status).toBe(200)
    const ready = await starting.request('/health')
    expect(ready.status).toBe(503)
    expect(((await ready.json()) as { checks: { started: string } }).checks.started).toBe('down')
    const other = await starting.request('/api/v1/openapi.json')
    expect(other.status).toBe(503)
    expect(other.headers.get('retry-after')).toBe('5')
    // SHADE's own not-ready answers say so, for a proxy that may retry them (bootstrap/lifecycle.ts).
    expect(other.headers.get('x-shade-unready')).toBe('starting')
    expect(ready.headers.get('x-shade-unready')).toBe('starting')
    expect((await starting.request('/health/live')).headers.get('x-shade-unready')).toBeNull()
  })

  it('says stopping, not starting, to a request that arrives while start-up is cut short by a stop', async () => {
    const { app: starting, runtime } = app('public', true)
    runtime.lifecycle.stopping = true
    const res = await starting.request('/.well-known/security.txt')
    expect(res.status).toBe(503)
    expect(res.headers.get('x-shade-unready')).toBe('stopping')
  })

  it('turns /health down at once when the container stops, while /health/live still answers', async () => {
    const { app: running, runtime } = app('public')
    runtime.lifecycle.stopping = true
    const res = await running.request('/health')
    expect(res.status).toBe(503)
    expect(((await res.json()) as { checks: { running: string } }).checks.running).toBe('down')
    expect(res.headers.get('x-shade-unready')).toBe('stopping')
    expect((await running.request('/health/live')).status).toBe(200)
  })

  it('serves every other request normally while the container is stopping, without the marker', async () => {
    const { app: running, runtime } = app('public')
    runtime.lifecycle.stopping = true
    const res = await running.request('/.well-known/security.txt')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-shade-unready')).toBeNull()
  })

  it('does not mark a health 503 that is neither starting nor stopping', async () => {
    const res = await app('public').app.request('/health')
    expect(res.status).toBe(503)
    expect(res.headers.get('x-shade-unready')).toBeNull()
  })
})
