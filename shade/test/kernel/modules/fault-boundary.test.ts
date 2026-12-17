import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../exports/register-modules.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { memoryCoordination } from '../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { moduleState, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { log } from '../../../kernel/log.ts'
import { resetPermissions } from '../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../kernel/ports.ts'
import { trace } from '../../../kernel/trace.ts'
import * as tables from '../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../modules/audit/audit/server/audit.ts'
import { listAlerts } from '../../../modules/errors/errors/server/alerts.ts'
import { recordError } from '../../../modules/errors/errors/server/errors.ts'
// The errors part: the error counts and the alert, through the ports it sets when it loads.
import { setModuleFaults } from '../../../modules/errors/errors/server/module-health.ts'
import '../../../modules/webhooks/webhooks/server/webhooks.ts'
import { measureModules, moduleHealthSchedule, runModuleHealth, setModuleFaultPorts, type ModuleHealthHost } from '../../../kernel/modules/fault-boundary.ts'
import { PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, recordScheduleRun } from '../../../kernel/modules/measures.ts'
import { resumeModule, setModule } from '../../../modules/settings/settings/server/module-switches.ts'

/*
 * The kernel's fault boundary (decision 0003, point 20.6): a module's parts' schedules, queued jobs and errors are counted
 * as a module's are; a switchable module that keeps failing is paused through the ports (stored, audited, announced,
 * alerted), one without a switch is only reported; an admin resumes it, and what failed before is not counted against it
 * again.
 */
describe('the modules\' fault boundary (decision 0003 point 20.6)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  let coordination = memoryCoordination()
  let published: [ShadeChannel, ShadeMessage][]
  const messages: Messages = {
    publish: async (channel, message) => void published.push([channel, message]),
    subscribe: async () => async () => {}
  }
  beforeEach(async () => {
    coordination = memoryCoordination()
    published = []
    setModuleSwitch([])
    for (const table of [tables.queueOutbox, tables.moduleSwitches, tables.errorLogHours, tables.errorLog, tables.securityAlerts, tables.auditLog]) await test.owner.delete(table)
  })
  afterEach(() => {
    setModuleSwitch([])
    resetPermissions()
  })

  const context = (role: 'admin' | 'editor' | null = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'Admin' } : null,
    via: 'admin',
    files: undefined as never,
    rebuild: { request: () => {}, flush: async () => {} },
    cache: coordination.cache,
    messages,
    mail: { send: async () => {} }
  } as unknown as ServiceContext)
  const schedules = [{ name: 'webhooks.sweep', feature: 'webhooks' }, { name: 'retention.purge' }]
  const host = (values: Partial<ModuleHealthHost> = {}): ModuleHealthHost => ({
    db: test.db,
    cache: coordination.cache,
    schedules: () => schedules,
    system: systemContext(context(), 'modules.health'),
    ...values
  })
  /** `count` errors of a part's schedule or queue, in the hour of `at`. */
  async function fail(part: string, count: number, at = new Date()) {
    for (let i = 0; i < count; i++) await recordError(context(null), { source: 'job', scope: `${part}.job`, feature: part, error: new Error('Broke') }, at)
  }
  const healthOf = async (module: string, now = new Date()) => (await measureModules(test.db, coordination.cache, schedules, now)).find(row => row.module === module)!
  const stored = (module: string) => test.owner.select().from(tables.moduleSwitches).where(eq(tables.moduleSwitches.name, module))
  const auditActions = async () => (await test.owner.select({ action: tables.auditLog.action }).from(tables.auditLog).where(eq(tables.auditLog.targetType, 'module'))).map(row => row.action)

  it('measures every module by name with its state, healthy while nothing fails, and no part on its own', async () => {
    const list = await measureModules(test.db, coordination.cache, schedules, new Date())
    expect(list.map(row => row.module)).toContain('webhooks')
    expect(list.map(row => row.module)).toContain('content')
    expect(list.map(row => row.module)).not.toContain('entries')
    expect(list.every(row => row.healthy && row.state === 'on' && !row.problems.length)).toBe(true)
    expect(list.find(row => row.module === 'webhooks')).toMatchObject({ optional: true, measured: { schedules: [{ schedule: 'webhooks.sweep', lastRun: null }], errors: 0, failedJobs: 0 } })
    expect(list.find(row => row.module === 'content')?.optional).toBe(false)
  })

  it('counts each part\'s errors and jobs to its module (moduleOfPart)', async () => {
    // `entries` and `paths` are parts of `content`.
    await fail('entries', 6)
    await fail('paths', 5)
    expect(await healthOf('content')).toMatchObject({ healthy: false, problems: [{ kind: 'errors', count: 11 }], measured: { errors: 11 } })
  })

  it('measures a round with three round trips (six statements), however many modules and parts there are', async () => {
    const client = (test.db as unknown as { session: { client: { unsafe: (...args: unknown[]) => unknown } } }).session.client
    const unsafe = client.unsafe.bind(client)
    let queries = 0
    client.unsafe = (...args: unknown[]) => {
      queries++
      return unsafe(...args)
    }
    try {
      await runModuleHealth(host())
    } finally {
      client.unsafe = unsafe
    }
    // Each query runs scoped on the pool, the switches and the failed jobs as the kernel and the error log's as the errors
    // module: its settings go as a statement of its own in the same round trip.
    expect(queries).toBe(6)
  })

  it('pauses a failing module through the ports: the errors part\'s count in, its alert out', async () => {
    const alerts: string[][] = []
    setModuleFaultPorts({
      errorHours: async () => [{ part: 'webhooks', hour: new Date(), count: PLUGIN_ERRORS_UNHEALTHY }],
      alert: async (_ctx, finding) => void alerts.push(finding.items)
    })
    try {
      expect(await runModuleHealth(host())).toEqual(['webhooks'])
      expect(moduleState('webhooks')).toBe('paused')
      expect(await auditActions()).toEqual(['modules.pause'])
      expect(alerts).toEqual([[expect.stringContaining('The webhooks module was paused: 10 errors')]])
      // Without the errors part's answers the round refuses to run rather than pause nothing, unseen.
      setModuleFaultPorts(null)
      await expect(runModuleHealth(host())).rejects.toThrow('No error counts or alert are installed')
    } finally {
      setModuleFaults()
    }
  })

  it('pauses a switchable module at 10 errors in the hour, not at 9: stored, audited, announced, alerted', async () => {
    await fail('webhooks', PLUGIN_ERRORS_UNHEALTHY - 1)
    expect(await runModuleHealth(host())).toEqual([])
    expect(moduleState('webhooks')).toBe('on')
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: PLUGIN_ERRORS_UNHEALTHY - 1 } })

    await fail('webhooks', 1)
    expect(await runModuleHealth(host())).toEqual(['webhooks'])
    expect(moduleState('webhooks')).toBe('paused')
    expect(await stored('webhooks')).toMatchObject([{ enabled: true, pausedReason: [{ kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }] }])
    expect(await auditActions()).toEqual(['modules.pause'])
    expect(published).toEqual([['modules', { kind: 'paused' }]])
    const [alert] = (await listAlerts(context())).filter(row => row.rule === 'module-health')
    expect(alert!.items[0]).toContain('The webhooks module was paused: 10 errors in its tasks and jobs in the last two hours')
    expect(await healthOf('webhooks')).toMatchObject({ state: 'paused', healthy: false, pausedReason: [{ kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }] })
  })

  it('pauses it when a schedule\'s last run failed, and when a job gave up', async () => {
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() })
    expect(await runModuleHealth(host())).toEqual(['webhooks'])
    expect(await stored('webhooks')).toMatchObject([{ pausedReason: [{ kind: 'schedule', schedule: 'webhooks.sweep' }] }])

    await test.owner.insert(tables.queueOutbox).values({ queue: 'webhooks.deliver', payload: {}, finishedAt: new Date(), outcome: 'gave-up', attempts: 5 })
    // Already paused: nothing new.
    expect(await runModuleHealth(host())).toEqual([])
    expect((await healthOf('webhooks')).measured.failedJobs).toBe(1)
    await resumeModule(context(), 'webhooks')
    // Counted from the resume on: a job that gave up before it is not held against the module again.
    expect((await healthOf('webhooks')).measured.failedJobs).toBe(0)
  })

  it('keeps a paused module paused until an admin resumes it: no flapping, no second audit entry, no second alert', async () => {
    await fail('webhooks', 12)
    await runModuleHealth(host())
    expect(await runModuleHealth(host())).toEqual([])
    // Even when nothing fails any more.
    const later = new Date(Date.now() + 3 * 3_600_000)
    await runModuleHealth(host(), later)
    expect(moduleState('webhooks')).toBe('paused')
    expect(await auditActions()).toEqual(['modules.pause'])
    expect(published).toHaveLength(1)
    expect((await listAlerts(context())).filter(row => row.rule === 'module-health')).toHaveLength(1)
  })

  it('counts from the resume on: the same old errors do not pause it again, new ones do', async () => {
    await fail('webhooks', 12)
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() - 1000 })
    await runModuleHealth(host())
    await resumeModule(context(), 'webhooks')
    expect(moduleState('webhooks')).toBe('on')
    expect(await auditActions()).toEqual(['modules.pause', 'modules.resume'])
    // Still in the log, still the last run, but before the resume.
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: 0 } })
    expect(await runModuleHealth(host())).toEqual([])
    expect(moduleState('webhooks')).toBe('on')
    // New errors, in a later hour: it is paused again.
    const later = new Date(Date.now() + 2 * 3_600_000)
    await fail('webhooks', 10, later)
    expect(await runModuleHealth(host(), later)).toEqual(['webhooks'])
    expect(moduleState('webhooks')).toBe('paused')
  })

  it('starts fresh when a paused module is switched off and on again: its old failures do not pause it again', async () => {
    await fail('webhooks', 12)
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() - 1000 })
    await test.owner.insert(tables.queueOutbox).values({ queue: 'webhooks.deliver', payload: {}, finishedAt: new Date(Date.now() - 1000), outcome: 'gave-up', attempts: 5 })
    expect(await runModuleHealth(host())).toEqual(['webhooks'])
    await setModule(context(), 'webhooks', { enabled: false })
    await setModule(context(), 'webhooks', { enabled: true })
    // Still in the log, still the last run (nothing ran while it was off), but before it was switched on.
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: 0, failedJobs: 0 } })
    expect(await runModuleHealth(host())).toEqual([])
    expect(moduleState('webhooks')).toBe('on')
  })

  it('reports a module without a switch and never pauses it; its alert comes after 10 minutes, once per stretch', async () => {
    const start = new Date()
    await fail('entries', 12, start)
    expect(await runModuleHealth(host(), start)).toEqual([])
    expect(moduleState('content')).toBe('on')
    expect(await stored('content')).toEqual([])
    expect(await healthOf('content', start)).toMatchObject({ optional: false, state: 'on', healthy: false, problems: [{ kind: 'errors', count: 12 }] })
    expect(await runModuleHealth(host(), new Date(start.getTime() + PLUGIN_UNHEALTHY_ALERT_MS))).toEqual(['content'])
    expect(await runModuleHealth(host(), new Date(start.getTime() + PLUGIN_UNHEALTHY_ALERT_MS + 5 * 60_000))).toEqual([])
    const [alert] = (await listAlerts(context())).filter(row => row.rule === 'module-health')
    expect(alert!.items[0]).toContain('The content module has needed attention for 10 minutes')
    expect(await auditActions()).toEqual([])
  })

  it('leaves a module that an admin switched off alone, and does not count what goes wrong with others', async () => {
    await fail('webhooks', 12)
    await setModule(context(), 'webhooks', { enabled: false })
    expect(await runModuleHealth(host())).toEqual([])
    expect(moduleState('webhooks')).toBe('off')
    expect(await healthOf('webhooks')).toMatchObject({ state: 'off', healthy: true })
    // Errors of a browser, or tagged with no part, are no module's.
    await recordError(context(null), { source: 'site', error: new Error('Broke'), reported: 'browser', feature: 'realtime' })
    await fail('realtime', 3)
    expect(await healthOf('realtime')).toMatchObject({ healthy: true, measured: { errors: 3 } })
  })

  it('runs as a schedule on the worker every 5 minutes, as the system', async () => {
    const schedule = moduleHealthSchedule(host())
    expect(schedule).toMatchObject({ name: 'modules.health', intervalMs: 5 * 60_000 })
    await fail('webhooks', 11)
    await schedule.run(context(), new AbortController().signal)
    expect(moduleState('webhooks')).toBe('paused')
  })
})
