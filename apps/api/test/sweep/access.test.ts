import { manualClock, type ManualClock } from '@shadestack/core/testing'
import { unregisterDataMigration } from '../../../../shade/kernel/upgrades/data-migrations.ts'
import type { LoadedModules } from '@shadestack/core/installed'
import { describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import { startRoleWork } from '../../src/bootstrap/worker.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import { accessSweep } from './access-sweep.ts'
import { memoryRedis } from '../testing/redis.ts'
import { roleRuntime, testRuntime, type TestRole } from '../testing/runtime.ts'

/*
 * Every route against every kind of actor (decision 0018): the first part of the sweep (testing/access-sweep.ts; the others
 * are access-2.test.ts to access-4.test.ts, so the parts run side by side), with the checks that the table and the app
 * list the same routes. Then what the container roles and the approval setting mount.
 */
accessSweep(import.meta.url)

/** A runtime of `role` on the memory ports and a test clock; its database is never reached (port 1). */
function scheduledRuntime(role: TestRole, clock: ManualClock, schedules: LoadedModules['schedules'] = []): Runtime {
  const runtime = roleRuntime(role, { redis: memoryRedis(clock), clock })
  return Object.assign(runtime, { plugins: async () => ({ plugins: [], routes: new Map(), schedules }) })
}

describe('the approval flow\'s setting (decision 0011 point 6)', () => {
  const approvalRoutes = (setting: Record<string, string>) => {
    const runtime = testRuntime({ ...setting })
    return [...new Set(createApp(runtime).routes.filter(route => route.method !== 'ALL' && route.path.startsWith('/api/packages/approvals')).map(route => `${route.method} ${route.path}`))].sort()
  }

  it('ignores approvals and mounts no approval routes while SHADE_PACKAGE_APPROVAL is off', async () => {
    // Off by default, and when set off: none of /api/packages/approvals exists (no module may be named `approvals`, so
    // the modules' dispatcher finds nothing there either). Approved packages are left out at start then
    // (`approvals.test.ts`: "ignores approvals while SHADE_PACKAGE_APPROVAL is off: …").
    expect(approvalRoutes({})).toEqual([])
    expect(approvalRoutes({ SHADE_PACKAGE_APPROVAL: 'false' })).toEqual([])
    // On, the flow's routes are there.
    expect(approvalRoutes({ SHADE_PACKAGE_APPROVAL: 'true' })).toEqual([
      'DELETE /api/packages/approvals/:id',
      'GET /api/packages/approvals',
      'GET /api/packages/approvals/:name',
      'POST /api/packages/approvals',
      'POST /api/packages/approvals/:name/approve',
      'POST /api/packages/approvals/:name/discard',
      'POST /api/packages/approvals/reauthenticate',
      'POST /api/packages/approvals/reauthenticate/options'
    ])
  })
})

describe('the worker container role (decision 0004 point 3)', () => {
  it('the worker container role serves only the health checks', async () => {
    const app = createApp(scheduledRuntime('worker', manualClock()))
    expect(app.routes.filter(route => route.method !== 'ALL').map(route => `${route.method} ${route.path}`)).toEqual(['GET /health/live', 'GET /health'])
    for (const path of ['/', '/api/auth/me', '/api/v1/content/pages', '/api/v1/account/links', '/.well-known/security.txt', '/api/v1/openapi.json', '/uploads/a.png', '/api/mcp']) {
      expect((await app.request(path)).status, path).toBe(404)
    }
    expect((await app.request('/api/auth/login', { method: 'POST', body: '{}' })).status).toBe(404)
    // Its health check says what it is, and whether Redis and Postgres answer (nothing listens on port 1): not ready.
    const health = await app.request('/health')
    expect(health.status).toBe(503)
    expect(await health.json()).toEqual({ ok: false, role: 'worker', checks: { redis: 'up', database: 'down', started: 'up', migrations: 'up', running: 'up', maintenance: 'off' } })
    expect((await app.request('/health/live')).status).toBe(200)
  })

  it('runs no schedules or queued jobs on the admin container role', async () => {
    // This test's worker runs on a stub database (port 1): core's data-migration tasks are not queued here.
    unregisterDataMigration('core:personal-data-index')
    unregisterDataMigration('core:references-index')
    unregisterDataMigration('core:counters')
    const clock = manualClock(0)
    let runs = 0
    const schedule = { name: 'demo.sync', intervalMs: 1000, run: async () => void runs++ }
    for (const role of ['admin', 'public'] as const) {
      const runtime = scheduledRuntime(role, clock, [schedule])
      const stop = await startRoleWork(runtime, { clock, include: work => work.name === 'demo.sync' })
      await clock.advance(10_000)
      await stop()
      expect(runs, role).toBe(0)
      // No heartbeat either: only a worker writes one.
      expect(await runtime.redis.ports.cache.get('worker:heartbeat'), role).toBeNull()
    }
    // The worker container role runs it, each run in a transaction.
    const worker = Object.assign(scheduledRuntime('worker', clock, [schedule]), { db: { transaction: async (work: (tx: unknown) => Promise<void>) => work({}) } })
    const stop = await startRoleWork(worker, { clock, include: work => work.name === 'demo.sync' })
    await clock.advance(3000)
    await stop()
    expect(runs).toBe(3)
  })
})
