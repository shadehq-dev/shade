import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../../exports/features.ts'
import { systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { featureState, setFeatureSwitch } from '../../../../kernel/features.ts'
import { log } from '../../../../kernel/log.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../../kernel/ports.ts'
import { trace } from '../../../../kernel/trace.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { listAlerts } from '../../../../features/errors/server/alerts.ts'
import { recordError } from '../../../../features/errors/server/errors.ts'
import '../../../../features/webhooks/server/webhooks.ts'
import { featureHealthSchedule, listFeatureHealth, runFeatureHealth, type FeatureHealthHost } from '../../../../features/health/server/feature-health.ts'
import { PLUGIN_ERRORS_UNHEALTHY, PLUGIN_UNHEALTHY_ALERT_MS, recordScheduleRun } from '../../../../features/health/server/measures.ts'
import { resumeFeature, setFeature } from '../../../../features/settings/server/features.ts'

/*
 * The fault boundary per feature (decision 0003, point 20.6): a feature's schedules, queued jobs and errors are counted as a
 * plugin's are; an optional feature that keeps failing is paused (stored, audited, announced), a required one is only
 * reported; an admin resumes it, and what failed before is not counted against it again.
 */
describe('feature health (decision 0003 point 20.6)', () => {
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
    setFeatureSwitch([])
    for (const table of [tables.queueOutbox, tables.featureSwitches, tables.errorLogHours, tables.errorLog, tables.securityAlerts, tables.auditLog]) await test.db.delete(table)
  })
  afterEach(() => {
    setFeatureSwitch([])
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
  const host = (values: Partial<FeatureHealthHost> = {}): FeatureHealthHost => ({
    db: test.db,
    cache: coordination.cache,
    schedules: () => schedules,
    system: systemContext(context(), 'features.health'),
    ...values
  })
  /** `count` errors of a feature's schedule or queue, in the hour of `at`. */
  async function fail(feature: string, count: number, at = new Date()) {
    for (let i = 0; i < count; i++) await recordError(context(null), { source: 'job', scope: `${feature}.job`, feature, error: new Error('Broke') }, at)
  }
  const healthOf = async (feature: string, now = new Date()) => (await listFeatureHealth(context(), schedules, now)).find(row => row.feature === feature)!
  const stored = (feature: string) => test.db.select().from(tables.featureSwitches).where(eq(tables.featureSwitches.name, feature))
  const auditActions = async () => (await test.db.select({ action: tables.auditLog.action }).from(tables.auditLog).where(eq(tables.auditLog.targetType, 'feature'))).map(row => row.action)

  it('lists every feature with its state, healthy while nothing fails, for those who may read the plugins\' health', async () => {
    const list = await listFeatureHealth(context(), schedules)
    expect(list.map(row => row.feature)).toContain('webhooks')
    expect(list.map(row => row.feature)).toContain('entries')
    expect(list.every(row => row.healthy && row.state === 'on' && !row.problems.length)).toBe(true)
    expect(list.find(row => row.feature === 'webhooks')).toMatchObject({ optional: true, measured: { schedules: [{ schedule: 'webhooks.sweep', lastRun: null }], errors: 0, failedJobs: 0 } })
    expect(list.find(row => row.feature === 'entries')?.optional).toBe(false)
    await expect(listFeatureHealth(context('editor'), schedules)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listFeatureHealth(context(null), schedules)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('pauses an optional feature at 10 errors in the hour, not at 9: stored, audited, announced, alerted', async () => {
    await fail('webhooks', PLUGIN_ERRORS_UNHEALTHY - 1)
    expect(await runFeatureHealth(host())).toEqual([])
    expect(featureState('webhooks')).toBe('on')
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: PLUGIN_ERRORS_UNHEALTHY - 1 } })

    await fail('webhooks', 1)
    expect(await runFeatureHealth(host())).toEqual(['webhooks'])
    expect(featureState('webhooks')).toBe('paused')
    expect(await stored('webhooks')).toMatchObject([{ enabled: true, pausedReason: [{ kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }] }])
    expect(await auditActions()).toEqual(['features.pause'])
    expect(published).toEqual([['features', { kind: 'paused' }]])
    const [alert] = (await listAlerts(context())).filter(row => row.rule === 'feature-health')
    expect(alert!.items[0]).toContain('The webhooks feature was paused: 10 errors in its tasks and jobs in the last two hours')
    expect(await healthOf('webhooks')).toMatchObject({ state: 'paused', healthy: false, pausedReason: [{ kind: 'errors', count: PLUGIN_ERRORS_UNHEALTHY }] })
  })

  it('pauses it when a schedule\'s last run failed, and when a job gave up', async () => {
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() })
    expect(await runFeatureHealth(host())).toEqual(['webhooks'])
    expect(await stored('webhooks')).toMatchObject([{ pausedReason: [{ kind: 'schedule', schedule: 'webhooks.sweep' }] }])

    await test.db.insert(tables.queueOutbox).values({ queue: 'webhooks.deliver', payload: {}, finishedAt: new Date(), outcome: 'gave-up', attempts: 5 })
    // Already paused: nothing new.
    expect(await runFeatureHealth(host())).toEqual([])
    expect((await healthOf('webhooks')).measured.failedJobs).toBe(1)
    await resumeFeature(context(), 'webhooks')
    // Counted from the resume on: a job that gave up before it is not held against the feature again.
    expect((await healthOf('webhooks')).measured.failedJobs).toBe(0)
  })

  it('keeps a paused feature paused until an admin resumes it: no flapping, no second audit entry, no second alert', async () => {
    await fail('webhooks', 12)
    await runFeatureHealth(host())
    expect(await runFeatureHealth(host())).toEqual([])
    // Even when nothing fails any more.
    const later = new Date(Date.now() + 3 * 3_600_000)
    await runFeatureHealth(host(), later)
    expect(featureState('webhooks')).toBe('paused')
    expect(await auditActions()).toEqual(['features.pause'])
    expect(published).toHaveLength(1)
    expect((await listAlerts(context())).filter(row => row.rule === 'feature-health')).toHaveLength(1)
  })

  it('counts from the resume on: the same old errors do not pause it again, new ones do', async () => {
    await fail('webhooks', 12)
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() - 1000 })
    await runFeatureHealth(host())
    await resumeFeature(context(), 'webhooks')
    expect(featureState('webhooks')).toBe('on')
    expect(await auditActions()).toEqual(['features.pause', 'features.resume'])
    // Still in the log, still the last run, but before the resume.
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: 0 } })
    expect(await runFeatureHealth(host())).toEqual([])
    expect(featureState('webhooks')).toBe('on')
    // New errors, in a later hour: it is paused again.
    const later = new Date(Date.now() + 2 * 3_600_000)
    await fail('webhooks', 10, later)
    expect(await runFeatureHealth(host(), later)).toEqual(['webhooks'])
    expect(featureState('webhooks')).toBe('paused')
  })

  it('starts fresh when a paused feature is switched off and on again: its old failures do not pause it again', async () => {
    await fail('webhooks', 12)
    await recordScheduleRun(coordination.cache, 'webhooks.sweep', { ok: false, at: Date.now() - 1000 })
    await test.db.insert(tables.queueOutbox).values({ queue: 'webhooks.deliver', payload: {}, finishedAt: new Date(Date.now() - 1000), outcome: 'gave-up', attempts: 5 })
    expect(await runFeatureHealth(host())).toEqual(['webhooks'])
    await setFeature(context(), 'webhooks', { enabled: false })
    await setFeature(context(), 'webhooks', { enabled: true })
    // Still in the log, still the last run (nothing ran while it was off), but before it was switched on.
    expect(await healthOf('webhooks')).toMatchObject({ healthy: true, measured: { errors: 0, failedJobs: 0 } })
    expect(await runFeatureHealth(host())).toEqual([])
    expect(featureState('webhooks')).toBe('on')
  })

  it('reports a required feature and never pauses it; its alert comes after 10 minutes, once per stretch', async () => {
    const start = new Date()
    await fail('entries', 12, start)
    expect(await runFeatureHealth(host(), start)).toEqual([])
    expect(featureState('entries')).toBe('on')
    expect(await stored('entries')).toEqual([])
    expect(await healthOf('entries', start)).toMatchObject({ optional: false, state: 'on', healthy: false, problems: [{ kind: 'errors', count: 12 }] })
    expect(await runFeatureHealth(host(), new Date(start.getTime() + PLUGIN_UNHEALTHY_ALERT_MS))).toEqual(['entries'])
    expect(await runFeatureHealth(host(), new Date(start.getTime() + PLUGIN_UNHEALTHY_ALERT_MS + 5 * 60_000))).toEqual([])
    const [alert] = (await listAlerts(context())).filter(row => row.rule === 'feature-health')
    expect(alert!.items[0]).toContain('The entries feature has needed attention for 10 minutes')
    expect(await auditActions()).toEqual([])
  })

  it('leaves a feature that an admin switched off alone, and does not count what goes wrong with others', async () => {
    await fail('webhooks', 12)
    await setFeature(context(), 'webhooks', { enabled: false })
    expect(await runFeatureHealth(host())).toEqual([])
    expect(featureState('webhooks')).toBe('off')
    expect(await healthOf('webhooks')).toMatchObject({ state: 'off', healthy: true })
    // Errors of a browser, or tagged with no feature, are no feature's.
    await recordError(context(null), { source: 'site', error: new Error('Broke'), reported: 'browser', feature: 'realtime' })
    await fail('realtime', 3)
    expect(await healthOf('realtime')).toMatchObject({ healthy: true, measured: { errors: 3 } })
  })

  it('runs as a schedule on the worker every 5 minutes, as the system', async () => {
    const schedule = featureHealthSchedule(host())
    expect(schedule).toMatchObject({ name: 'features.health', intervalMs: 5 * 60_000 })
    await fail('webhooks', 11)
    await schedule.run(context(), new AbortController().signal)
    expect(featureState('webhooks')).toBe('paused')
  })
})
