import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { writeWorkerHeartbeat } from '../../../../../modules/errors/errors/server/background.ts'
import { setLimits } from '../../../../../modules/operations/limits/server/limits.ts'
import { getSystemStatus } from '../../../../../modules/operations/status/server/status.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The System status page's collector (decision 0018 point 11.8): queues and the jobs that gave up this week, the
 * worker, the database and storage, the last backup and today's emails, for admins.
 */
describe('system status (decision 0018 point 11.8)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  let coordination = memoryCoordination()
  beforeEach(async () => {
    coordination = memoryCoordination()
    for (const table of [tables.queueOutbox, tables.backupRuns, tables.emailLog]) await test.owner.delete(table)
  })
  afterEach(() => setLimits())

  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role, 'Admin'),
    cache: coordination.cache
  })
  const now = new Date('2026-11-24T12:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms)
  const HOUR = 3_600_000
  const DAY = 24 * HOUR

  it('is for admins only', async () => {
    await expect(getSystemStatus(context('editor'), { here: false, backups: true }, now)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('counts waiting jobs per queue, their oldest, and the jobs that gave up in the last 7 days', async () => {
    await test.owner.insert(tables.queueOutbox).values([
      { queue: 'probe.jobs', payload: {}, runAt: ago(10 * 60_000) },
      { queue: 'probe.jobs', payload: {}, runAt: ago(60_000) },
      // Not due yet: it is not waiting.
      { queue: 'probe.jobs', payload: {}, runAt: new Date(now.getTime() + HOUR) },
      { queue: 'probe.jobs', payload: {}, runAt: ago(3 * DAY), finishedAt: ago(3 * DAY), outcome: 'gave-up' },
      // Gave up before the week: not counted.
      { queue: 'probe.jobs', payload: {}, runAt: ago(8 * DAY), finishedAt: ago(8 * DAY), outcome: 'gave-up' },
      { queue: 'probe.other', payload: {}, runAt: ago(2 * DAY), finishedAt: ago(2 * DAY), outcome: 'gave-up' },
      { queue: 'probe.done', payload: {}, runAt: ago(HOUR), finishedAt: ago(HOUR), outcome: 'done' }
    ])
    const status = await getSystemStatus(context(), { here: false, backups: true }, now)
    expect(status.failedSince).toBe(ago(7 * DAY).toISOString())
    expect(status.queues.find(queue => queue.queue === 'probe.jobs')).toEqual({ queue: 'probe.jobs', waiting: 2, oldestDueAt: ago(10 * 60_000).toISOString(), failed: 1 })
    expect(status.queues.find(queue => queue.queue === 'probe.other')).toEqual({ queue: 'probe.other', waiting: 0, oldestDueAt: null, failed: 1 })
    expect(status.queues.find(queue => queue.queue === 'probe.done')).toBeUndefined()
    const names = status.queues.map(queue => queue.queue)
    expect(names).toEqual([...names].sort())
  })

  it('says whether the worker answers, and when it was last seen', async () => {
    expect((await getSystemStatus(context(), { here: false, backups: true }, now)).worker).toEqual({ running: false, lastSeenAt: null, worker: null })
    await writeWorkerHeartbeat(coordination.cache, 'worker-1', now.getTime() - 30_000)
    expect((await getSystemStatus(context(), { here: false, backups: true }, now)).worker).toEqual({ running: true, lastSeenAt: ago(30_000).toISOString(), worker: 'worker-1' })
    await writeWorkerHeartbeat(coordination.cache, 'worker-1', now.getTime() - 5 * 60_000)
    expect((await getSystemStatus(context(), { here: false, backups: true }, now)).worker.running).toBe(false)
    // On the `all` container role background work runs in the same process.
    expect((await getSystemStatus(context(), { here: true, backups: true }, now)).worker.running).toBe(true)
  })

  it('gives the database size and the storage used, with the operator\'s limits', async () => {
    let status = await getSystemStatus(context(), { here: false, backups: true }, now)
    expect(status.database.bytes).toBeGreaterThan(0)
    expect(status.database.maxBytes).toBeNull()
    expect(status.storage).toEqual({ bytes: 0, maxBytes: null })
    setLimits({ database: 500, storage: 2 })
    status = await getSystemStatus(context(), { here: false, backups: true }, now)
    expect(status.database.maxBytes).toBe(500 * 1024 * 1024)
    expect(status.storage.maxBytes).toBe(2 * 1024 * 1024)
  })

  it('gives the last backup, and whether no good one is younger than 26 hours', async () => {
    const unknown = { generated: [], known: false, confirmed: false, confirmedAt: null }
    expect((await getSystemStatus(context(), { here: false, backups: false }, now)).backups).toEqual({ enabled: false, keptCopy: unknown, last: null, lastGoodAt: null, stale: false })
    // Generated secrets are named, and their copy stays not confirmed until the owner confirms it, backups on or not.
    const keptSecrets = { generated: ['APP_SECRET', 'SHADE_BACKUP_KEY'], fingerprint: 'f'.repeat(64) }
    expect((await getSystemStatus(context(), { here: false, backups: false, keptSecrets }, now)).backups.keptCopy).toEqual({ generated: keptSecrets.generated, known: true, confirmed: false, confirmedAt: null })
    expect((await getSystemStatus(context(), { here: false, backups: true }, now)).backups).toMatchObject({ enabled: true, last: null, stale: true })
    await test.owner.insert(tables.backupRuns).values([
      { kind: 'backup', outcome: 'ok', backupId: 'backup-a', bytes: 2048, startedAt: ago(30 * HOUR), finishedAt: ago(30 * HOUR) },
      { kind: 'backup', outcome: 'failed', error: 'Bucket refused', startedAt: ago(6 * HOUR), finishedAt: ago(6 * HOUR) }
    ])
    let status = await getSystemStatus(context(), { here: false, backups: true }, now)
    expect(status.backups).toMatchObject({ enabled: true, lastGoodAt: ago(30 * HOUR).toISOString(), stale: true })
    expect(status.backups.last).toMatchObject({ outcome: 'failed', error: 'Bucket refused', at: ago(6 * HOUR).toISOString() })
    await test.owner.insert(tables.backupRuns).values({ kind: 'backup', outcome: 'ok', backupId: 'backup-b', bytes: 4096, startedAt: ago(HOUR), finishedAt: ago(HOUR) })
    status = await getSystemStatus(context(), { here: false, backups: true }, now)
    expect(status.backups).toMatchObject({ lastGoodAt: ago(HOUR).toISOString(), stale: false, last: { outcome: 'ok', bytes: 4096 } })
  })

  it('counts the emails sent and bounced since midnight in the site\'s time zone, bulk mail too', async () => {
    const entry = (status: string, createdAt: Date, kind = 'transactional') => ({ to: ['ann@example.org'], subject: 'Hello', source: 'test', status, kind, createdAt })
    await test.owner.insert(tables.emailLog).values([
      entry('sent', ago(HOUR)),
      entry('sent', ago(2 * HOUR), 'bulk'),
      entry('retrying', ago(HOUR)),
      entry('bounced', ago(3 * HOUR)),
      entry('complained', ago(3 * HOUR)),
      // Never left: not sent.
      entry('failed', ago(HOUR)),
      entry('suppressed', ago(HOUR)),
      entry('limited', ago(HOUR)),
      // Yesterday.
      entry('sent', ago(2 * DAY)),
      entry('bounced', ago(2 * DAY))
    ])
    const status = await getSystemStatus(context(), { here: false, backups: true }, now)
    // The test database's site time zone is Europe/Amsterdam: the day began at 23:00 UTC.
    expect(status.emails).toEqual({ since: '2026-11-23T23:00:00.000Z', sent: 5, bounced: 1 })
  })
})
