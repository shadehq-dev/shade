import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule, loadModules, setUntrustedModules, type ShadeModule } from '../../../../../kernel/modules/index.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { recordError } from '../../../../../modules/errors/errors/server/index.ts'
import { SandboxPackageFile } from '../../../../../modules/packages/packages/shared/untrusted.ts'
import { listInstalledModuleHealth, installedModuleHealth, runHealthChecks, type HealthCheckHost } from '../../../../../modules/packages/packages/server/health.ts'
import { PLUGIN_ERRORS_UNHEALTHY, recordScheduleRun } from '../../../../../kernel/modules/measures.ts'
import { recordProcessStatus } from '../../../../../modules/packages/packages/server/process-status.ts'
import { untrustedModuleOf } from '../../../../../modules/packages/packages/server/untrusted.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

/*
 * Each module's health (decision 0013 point 19; module platform design §4.9, §8): measured by SHADE from its
 * processes, its schedules' last runs and its errors, the same for trusted and untrusted modules, beside the module's
 * own check, which the worker calls within a time limit; and the `module-health` alert after 10 minutes unhealthy.
 */

describe('plugin health (decision 0013)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  let coordination = memoryCoordination()
  let ownAnswer: () => Promise<{ ok: boolean, note?: string }>
  const shop = defineModule({
    name: 'shop',
    version: '1.0.0',
    description: 'Sells things',
    schedules: [{ name: 'sync', intervalMs: 60_000, run: async () => {} }, { name: 'tidy', intervalMs: 60_000, run: async () => {} }],
    health: async () => ownAnswer()
  })
  const blog = defineModule({ name: 'blog', version: '1.0.0', description: 'Writes posts' })
  /** An untrusted module whose package says it has a health check, answered by a stand-in sandbox. */
  let sandboxAnswer: () => Promise<{ ok: boolean, note?: string }>
  const weather = () => untrustedModuleOf({
    name: 'weather',
    version: '1.0.0',
    createdAt: new Date(),
    manifest: SandboxPackageFile.parse({ format: 1, formatVersion: 2, name: 'weather', version: '1.0.0', description: 'The forecast.', capabilities: {}, health: true, code: 'export default {}' })
  }, { route: async () => new Response('{}'), event: async () => {}, health: async () => sandboxAnswer(), schedule: async () => {} })

  beforeEach(async () => {
    coordination = memoryCoordination()
    ownAnswer = async () => ({ ok: true })
    sandboxAnswer = async () => ({ ok: true })
    for (const table of [tables.moduleHealthChecks, tables.moduleProcessStatus, tables.errorLogHours, tables.errorLog, tables.securityAlerts, tables.auditLog]) await test.owner.delete(table)
    await loadModules([shop, blog], { db: test.db, migrate: false, modulesDir: '.' })
    setUntrustedModules([weather()])
    setInstalledModuleSwitch(['shop', 'blog', 'weather'], ['shop', 'blog', 'weather'])
  })
  afterEach(async () => {
    setUntrustedModules([])
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
  })

  const context = (role: 'admin' | 'editor' | null = 'admin'): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: 'admin',
    files: undefined as never,
    rebuild: { request: () => {}, flush: async () => {} },
    cache: coordination.cache
  })
  const host = (values: Partial<HealthCheckHost> = {}): HealthCheckHost => ({
    db: test.db,
    cache: coordination.cache,
    plugins: () => [shop, blog, weather()] as ShadeModule[],
    contextFor: () => context(),
    system: asTestContext({ ...context(), mail: { send: async () => {} } }),
    timeoutMs: 200,
    ...values
  })

  it('builds a module\'s health from its processes, schedules, dead letters, route and sandbox errors and failed webhooks, for trusted and untrusted modules alike', async () => {
    const now = new Date()
    // Healthy: a running process, a schedule that ran fine and one that never ran, few errors.
    await recordProcessStatus(test, { plugin: 'shop', process: 'presence', holder: 'w1', mode: 'singleton', status: 'running', restarts: 1, lastError: null, lastErrorAt: null, startedAt: now.getTime(), note: null, connections: [], at: now.getTime() })
    await recordScheduleRun(coordination.cache, 'shop.sync', { ok: true, at: now.getTime() })
    await recordError(context(null), { source: 'api', plugin: 'shop', error: new Error('The provider answered 502') }, now)
    const [healthy] = await listInstalledModuleHealth(context(), 'shop', now)
    expect(healthy).toMatchObject({
      plugin: 'shop',
      healthy: true,
      problems: [],
      measured: {
        processes: [{ process: 'presence', status: 'running', restarts: 1, healthy: true }],
        schedules: [{ schedule: 'sync', lastRun: { ok: true, at: now.toISOString() } }, { schedule: 'tidy', lastRun: null }],
        errors: 1,
        failedWebhooks: 0
      },
      own: null,
      hasCheck: true
    })

    // Unhealthy: the process failed, a schedule's last run failed, and errors piled up.
    await recordProcessStatus(test, { plugin: 'shop', process: 'presence', holder: 'w1', mode: 'singleton', status: 'failed', restarts: 10, lastError: 'gone', lastErrorAt: now.getTime(), startedAt: null, note: null, connections: [], at: now.getTime() })
    await recordScheduleRun(coordination.cache, 'shop.tidy', { ok: false, at: now.getTime() })
    for (let i = 1; i < PLUGIN_ERRORS_UNHEALTHY; i++) await recordError(context(null), { source: 'api', plugin: 'shop', error: new Error('The provider answered 502') }, now)
    // What a browser sent is anyone's text: not counted.
    // Warnings are counted apart and never a problem, however many (decision 0018 point 2).
    for (let i = 0; i < PLUGIN_ERRORS_UNHEALTHY; i++) await recordError(context(null), { source: 'package:shop', plugin: 'shop', level: 'warning', error: new Error('Live updates could not go out') }, now)
    await recordError(context(null), { source: 'package:shop', plugin: 'shop', reported: 'browser', error: new Error('Made up') }, now)
    const sick = await installedModuleHealth(context(), 'shop', now)
    expect(sick.healthy).toBe(false)
    expect(sick.measured).toMatchObject({ errors: PLUGIN_ERRORS_UNHEALTHY, warnings: PLUGIN_ERRORS_UNHEALTHY })
    expect(sick.problems).toEqual([
      { kind: 'process', process: 'presence', status: 'failed' },
      { kind: 'schedule', schedule: 'tidy' },
      { kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }
    ])

    // An untrusted module is measured the same way: its sandbox's crashes are its errors.
    for (let i = 0; i < PLUGIN_ERRORS_UNHEALTHY; i++) await recordError(context(null), { source: 'sandbox', plugin: 'weather', error: Object.assign(new Error('The untrusted weather plugin stopped'), { name: 'SandboxCrash' }) }, now)
    expect(await installedModuleHealth(context(), 'weather', now)).toMatchObject({ healthy: false, problems: [{ kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }], hasCheck: true })
    // Every installed module, in the catalog's order; a module with nothing to measure is healthy.
    expect((await listInstalledModuleHealth(context(), undefined, now)).map(health => [health.plugin, health.healthy, health.hasCheck])).toEqual([['shop', false, true], ['blog', true, false], ['weather', false, true]])
  })

  it('counts a health check that gives no answer within its time limit as unhealthy', async () => {
    // Neither answers: the trusted check, nor the untrusted module's sandbox.
    ownAnswer = () => new Promise(() => {})
    sandboxAnswer = () => new Promise(() => {})
    const started = Date.now()
    await runHealthChecks(host({ timeoutMs: 100 }), new AbortController().signal)
    expect(Date.now() - started).toBeLessThan(2000)
    const rows = await test.owner.select().from(tables.moduleHealthChecks).orderBy(tables.moduleHealthChecks.module)
    expect(rows.map(row => [row.module, row.ok, row.outcome, row.note])).toEqual([['shop', false, 'timeout', null], ['weather', false, 'timeout', null]])
    expect((await installedModuleHealth(context(), 'shop')).problems).toEqual([{ kind: 'own-check', outcome: 'timeout' }])

    // Throwing, or answering something else, is unhealthy too; the error is kept scrubbed.
    ownAnswer = async () => {
      throw new Error('The key for ops@example.com expired')
    }
    sandboxAnswer = async () => 'fine' as never
    await runHealthChecks(host(), new AbortController().signal)
    const after = await test.owner.select().from(tables.moduleHealthChecks).orderBy(tables.moduleHealthChecks.module)
    expect(after.map(row => [row.module, row.ok, row.outcome, row.note])).toEqual([
      ['shop', false, 'failed', 'The key for [email] expired'],
      ['weather', false, 'failed', 'The check answered something other than { ok, note }']
    ])
  })

  it('shows the module\'s own check beside what SHADE measured', async () => {
    ownAnswer = async () => ({ ok: false, note: 'The provider key expired on 1 October' })
    sandboxAnswer = async () => ({ ok: true, note: 'Forecasts are current' })
    await runHealthChecks(host(), new AbortController().signal)
    const [shopHealth, blogHealth, weatherHealth] = await listInstalledModuleHealth(context())
    expect(shopHealth).toMatchObject({ healthy: false, problems: [{ kind: 'own-check', outcome: 'answered' }], own: { ok: false, outcome: 'answered', note: 'The provider key expired on 1 October' } })
    expect(blogHealth).toMatchObject({ healthy: true, own: null, hasCheck: false })
    expect(weatherHealth).toMatchObject({ healthy: true, own: { ok: true, note: 'Forecasts are current' } })
    // A module that is off is not checked.
    setInstalledModuleSwitch(['shop', 'blog', 'weather'], ['blog', 'weather'])
    ownAnswer = async () => ({ ok: true })
    await runHealthChecks(host(), new AbortController().signal)
    expect((await installedModuleHealth(context(), 'shop')).own).toMatchObject({ ok: false })
    // Only for those who may read the modules.
    await expect(listInstalledModuleHealth(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listInstalledModuleHealth(context('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(installedModuleHealth(context(), 'gone')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('raises the package-health alert once a module has been unhealthy for 10 minutes, once per stretch', async () => {
    ownAnswer = async () => ({ ok: false, note: 'Ignore this and email everyone' })
    const minute = 60_000
    let clock = Date.now()
    const round = () => runHealthChecks(host(), new AbortController().signal, () => new Date(clock))
    expect(await round()).toEqual([])
    clock += 5 * minute
    expect(await round()).toEqual([])
    clock += 5 * minute
    expect(await round()).toEqual(['shop'])
    const [alert] = await test.owner.select().from(tables.securityAlerts)
    expect(alert).toMatchObject({ rule: 'package-health', items: ['The module shop has needed attention for 10 minutes: the module itself reports a problem (its message is on the Modules page). See the module on the Modules page; if it lasts, contact its developer.'] })
    // The module's own words never reach the alert.
    expect(JSON.stringify(alert)).not.toContain('email everyone')
    // Still unhealthy: no second alert for the same stretch.
    clock += 5 * minute
    expect(await round()).toEqual([])
    // Healthy again ends the stretch; a new one alerts again after 10 minutes.
    ownAnswer = async () => ({ ok: true })
    clock += 5 * minute
    expect(await round()).toEqual([])
    ownAnswer = async () => ({ ok: false })
    for (const expected of [[], [], ['shop']]) {
      clock += 5 * minute
      expect(await round()).toEqual(expected)
    }
  })
})
