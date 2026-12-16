import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import * as tables from '../../../../../exports/tables-all.ts'
import { MAIN_TENANT, scopedDb } from '../../../../../kernel/data/scoped.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { deliverBuildHook, INTERRUPTED_ERROR, purgeBuildHookDeliveries, settleBuildReport, sweepBuildHookDeliveries } from '../../../../../modules/delivery/content-delivery/server/build-hooks.ts'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import { retentionTargets } from '../../../../../features/retention/server/retention.ts'

/*
 * The one build-hook path (decision 0016, batch ES5): every call of a build hook, a frontend's or a module's, is a row
 * in one delivery log on the kernel's delivery machine. The module's own calls are tested with the website module.
 */
describe('the build hooks\' delivery log', () => {
  let test: TestDatabase
  let frontendId: string
  // The log's functions take the delivery module's own handle, as its schedule and retention give them.
  const delivery = () => scopedDb(test.db, { owner: 'delivery', tenant: MAIN_TENANT })

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.buildHookDeliveries)
    await test.owner.delete(tables.frontends)
    const [frontend] = await test.owner.insert(tables.frontends).values({ name: 'App', origin: 'https://app.example.org', buildHookUrl: 'https://deploy.example.test/ok' }).returning()
    frontendId = frontend!.id
  })

  const rows = () => test.owner.select().from(tables.buildHookDeliveries)
  const burst = { reasons: ['Published a page'], requestedById: null }

  it('keeps every frontend call of a rebuild with the burst\'s reasons, sent or failed', async () => {
    let answer = 200
    const send = async () => new Response('', { status: answer })
    const trigger = createRebuildTrigger({ db: test.db, debounceMs: 10, network: { send, resolve: async () => ['8.8.8.8'] }, onError: () => {} })
    trigger.request('Published a page', null)
    trigger.request('Published a post', null)
    await trigger.flush()
    answer = 500
    trigger.request('Unpublished a page', null)
    await trigger.flush()

    const log = (await rows()).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    expect(log).toMatchObject([
      { frontendId, module: null, status: 'sent', responseStatus: 200, error: null, reasons: ['Published a page', 'Published a post'] },
      { frontendId, module: null, status: 'failed', responseStatus: 500, error: 'The webhook answered 500', reasons: ['Unpublished a page'] }
    ])
    expect(log.every(row => row.finishedAt)).toBe(true)
  })

  it('is pending while the call is under way, and never marked sent once the sweep failed it', async () => {
    const result = await deliverBuildHook(test, { module: 'site-builder' }, burst, async () => {
      expect(await rows()).toMatchObject([{ module: 'site-builder', status: 'pending', finishedAt: null }])
      // SHADE stopped during the call, as far as the sweep can tell: a minute and more ago.
      await test.owner.update(tables.buildHookDeliveries).set({ createdAt: new Date(Date.now() - 5 * 60_000) })
      expect(await sweepBuildHookDeliveries(delivery())).toBe(1)
      return { ok: true, status: 200, error: null }
    })
    expect(result.ok).toBe(true)
    expect(await rows()).toMatchObject([{ status: 'failed', error: INTERRUPTED_ERROR, responseStatus: null }])
  })

  it('sweeps only the calls cut off during their call', async () => {
    const ago = (ms: number) => new Date(Date.now() - ms)
    await test.owner.insert(tables.buildHookDeliveries).values([
      { frontendId, status: 'pending', reasons: ['before a restart'], createdAt: ago(5 * 60_000) },
      { module: 'site-builder', status: 'pending', reasons: ['under way'], createdAt: new Date() },
      { frontendId, status: 'sent', reasons: ['old, sent'], createdAt: ago(5 * 60_000) },
      { frontendId, status: 'failed', reasons: ['old, failed'], error: 'The webhook answered 500', createdAt: ago(5 * 60_000) }
    ])
    expect(await sweepBuildHookDeliveries(delivery())).toBe(1)
    expect(await sweepBuildHookDeliveries(delivery())).toBe(0)
    const byReason = Object.fromEntries((await rows()).map(row => [row.reasons[0], [row.status, row.error]]))
    expect(byReason).toEqual({
      'before a restart': ['failed', INTERRUPTED_ERROR],
      'under way': ['pending', null],
      'old, sent': ['sent', null],
      'old, failed': ['failed', 'The webhook answered 500']
    })
  })

  it('gives a builder\'s report to its owner\'s calls made before the build started, once, never another owner\'s', async () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 18, 10, minutes))
    await test.owner.insert(tables.buildHookDeliveries).values([
      { frontendId, status: 'sent', reasons: ['early'], createdAt: at(0) },
      { frontendId, status: 'failed', reasons: ['hook down'], createdAt: at(1) },
      { frontendId, status: 'sent', reasons: ['during the build'], createdAt: at(5) },
      { module: 'site-builder', status: 'sent', reasons: ['the site'], createdAt: at(0) }
    ])
    expect(await settleBuildReport(delivery(), { frontendId }, { ok: false, error: 'build exited with 1', startedAt: at(2) })).toHaveLength(1)
    expect(await settleBuildReport(delivery(), { frontendId }, { ok: true, error: null, startedAt: at(6) })).toHaveLength(1)
    expect(await settleBuildReport(delivery(), { frontendId }, { ok: true, error: null, startedAt: at(6) })).toHaveLength(0)
    const byReason = Object.fromEntries((await rows()).map(row => [row.reasons[0], [row.buildStatus, row.buildError]]))
    expect(byReason).toEqual({
      'early': ['failed', 'build exited with 1'],
      'hook down': [null, null],
      'during the build': ['succeeded', null],
      'the site': [null, null]
    })
  })

  it('goes with its frontend', async () => {
    await deliverBuildHook(test, { frontendId }, burst, async () => ({ ok: true, status: 200, error: null }))
    await test.owner.delete(tables.frontends).where(eq(tables.frontends.id, frontendId))
    expect(await rows()).toEqual([])
  })

  it('keeps the calls of the retention period, and always each owner\'s newest', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)
    await test.owner.insert(tables.buildHookDeliveries).values([
      { frontendId, status: 'sent', reasons: ['frontend, a year ago'], createdAt: daysAgo(365) },
      { frontendId, status: 'sent', reasons: ['frontend, last month'], createdAt: daysAgo(30) },
      { module: 'site-builder', status: 'sent', reasons: ['site, a year ago'], createdAt: daysAgo(365) },
      { module: 'site-builder', status: 'failed', reasons: ['site, four months ago'], createdAt: daysAgo(120) }
    ])
    const kind = retentionTargets().find(target => target.key === 'build-hook-deliveries')!
    expect(kind).toMatchObject({ defaultDays: 90, minDays: 7 })
    expect(await purgeBuildHookDeliveries(delivery(), daysAgo(90))).toBe(2)
    expect((await rows()).map(row => row.reasons[0]).sort()).toEqual(['frontend, last month', 'site, four months ago'])
    // A site not rebuilt for longer than the period still shows its last call.
    expect(await purgeBuildHookDeliveries(delivery(), new Date())).toBe(0)
  })
})
