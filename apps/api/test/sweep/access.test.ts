import { manualClock, memoryCoordination, type ManualClock } from '@shadestack/core/services'
import type { LoadedPlugins } from '@shadestack/core/plugins'
import { describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { startRoleWork } from '../../src/bootstrap/worker'
import { createRuntime, type Runtime } from '../../src/bootstrap/runtime'
import { loadConfig } from '../../src/config'
import { accessSweep } from './access-sweep'

/*
 * Every route against every kind of actor (decision 0019): the first part of the sweep (testing/access-sweep.ts; the others
 * are access-2.test.ts to access-4.test.ts, so the parts run side by side), with the checks that the table and the app
 * list the same routes. Then what the container roles and the approval setting mount.
 */
accessSweep(0)

/** A runtime of `role` on the memory ports and a test clock; its database is never reached (port 1). */
function roleRuntime(role: 'admin' | 'public' | 'worker' | 'all', clock: ManualClock, schedules: LoadedPlugins['schedules'] = []): Runtime {
  const ports = memoryCoordination(clock)
  const redis = { ports, ping: async () => {}, healthy: async () => true, close: async () => {} }
  const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', SHADE_API_ROLE: role }), { redis, clock })
  return Object.assign(runtime, { plugins: async () => ({ plugins: [], routes: new Map(), hooks: { run: async () => {} }, schedules }) })
}

describe('the approval flow\'s setting (decision 0007 point 6)', () => {
  const approvalRoutes = (setting: Record<string, string>) => {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1', ...setting }))
    return [...new Set(createApp(runtime).routes.filter(route => route.method !== 'ALL' && route.path.startsWith('/api/plugins/approvals')).map(route => `${route.method} ${route.path}`))].sort()
  }

  it('ignores approvals and mounts no approval routes while SHADE_PLUGIN_APPROVAL is off', async () => {
    // Off by default, and when set off: none of /api/plugins/approvals exists (no plugin may be named `approvals`, so
    // the plugins' dispatcher finds nothing there either). Approved packages are left out at start then
    // (`approvals.test.ts`: "ignores approvals while SHADE_PLUGIN_APPROVAL is off: …").
    expect(approvalRoutes({})).toEqual([])
    expect(approvalRoutes({ SHADE_PLUGIN_APPROVAL: 'false' })).toEqual([])
    // On, the flow's routes are there.
    expect(approvalRoutes({ SHADE_PLUGIN_APPROVAL: 'true' })).toEqual([
      'DELETE /api/plugins/approvals/:id',
      'GET /api/plugins/approvals',
      'GET /api/plugins/approvals/:name',
      'POST /api/plugins/approvals',
      'POST /api/plugins/approvals/:name/approve',
      'POST /api/plugins/approvals/:name/discard',
      'POST /api/plugins/approvals/reauthenticate',
      'POST /api/plugins/approvals/reauthenticate/options'
    ])
  })
})

describe('the worker container role (decision 0002 point 3)', () => {
  it('the worker container role serves only /health', async () => {
    const app = createApp(roleRuntime('worker', manualClock()))
    expect(app.routes.filter(route => route.method !== 'ALL').map(route => `${route.method} ${route.path}`)).toEqual(['GET /health'])
    for (const path of ['/', '/api/auth/me', '/api/v1/content/pages', '/api/v1/user/forms', '/.well-known/security.txt', '/api/v1/openapi.json', '/uploads/a.png', '/api/mcp']) {
      expect((await app.request(path)).status, path).toBe(404)
    }
    expect((await app.request('/api/auth/login', { method: 'POST', body: '{}' })).status).toBe(404)
    // Its health check says what it is, and whether Redis and Postgres answer (nothing listens on port 1).
    const health = await app.request('/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true, role: 'worker', redis: 'up', database: 'down' })
  })

  it('runs no schedules or queued jobs on the admin container role', async () => {
    const clock = manualClock(0)
    let runs = 0
    const schedule = { name: 'demo.sync', intervalMs: 1000, run: async () => void runs++ }
    for (const role of ['admin', 'public'] as const) {
      const runtime = roleRuntime(role, clock, [schedule])
      const stop = await startRoleWork(runtime, { clock, include: work => work.name === 'demo.sync' })
      await clock.advance(10_000)
      await stop()
      expect(runs, role).toBe(0)
      // No heartbeat either: only a worker writes one.
      expect(await runtime.redis.ports.cache.get('worker:heartbeat'), role).toBeNull()
    }
    // The worker container role runs it, each run in a transaction.
    const worker = Object.assign(roleRuntime('worker', clock, [schedule]), { db: { transaction: async (work: (tx: unknown) => Promise<void>) => work({}) } })
    const stop = await startRoleWork(worker, { clock, include: work => work.name === 'demo.sync' })
    await clock.advance(3000)
    await stop()
    expect(runs).toBe(3)
  })
})
