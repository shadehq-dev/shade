import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { readQueueReport } from '../../../../../modules/operations/queue/server/report.ts'

/* The console's `queue` report: each queue's jobs by state, and the newest that gave up, without their data. */

describe('the queue report', () => {
  let test: TestDatabase
  const now = new Date('2026-11-27T12:00:00Z')
  const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000)
  const since = at(-24 * 7)
  const ctx = (role: 'admin' | 'editor'): ServiceContext => ({ db: test.db, actor: { id: '00000000-0000-4000-8000-000000000001', role, name: 'Someone' }, via: 'cli' }) as ServiceContext

  beforeAll(async () => {
    test = await createTestDatabase()
    const event = '00000000-0000-4000-8000-0000000000e1'
    await test.owner.insert(tables.queueOutbox).values([
      { queue: 'email.send', payload: { to: 'someone@example.org' }, createdAt: at(-2), runAt: at(1) },
      { queue: 'email.send', payload: {}, createdAt: at(-1), sentAt: at(-1) },
      { queue: 'email.send', payload: {}, finishedAt: at(-1), outcome: 'cancelled' },
      { queue: 'email.send', payload: {}, finishedAt: at(-2), outcome: 'done', attempts: 1 },
      { queue: 'email.send', payload: {}, finishedAt: at(-3), outcome: 'gave-up', attempts: 3, error: 'SMTP refused' },
      // Finished before the report's start: not counted.
      { queue: 'email.send', payload: {}, finishedAt: at(-24 * 8), outcome: 'gave-up', attempts: 3 },
      { queue: 'package:shop:deliver', payload: {}, finishedAt: at(-1), outcome: 'gave-up', attempts: 5, error: 'timeout', eventId: event },
      { queue: 'package:shop:deliver', payload: {}, finishedAt: at(-1), outcome: 'retried', attempts: 5, eventId: event }
    ])
  })
  afterAll(async () => {
    await test.drop()
  })

  it('counts each queue\'s jobs waiting, in flight, failed, finished and cancelled since the start, and lists the unfinished and failed ones newest first', async () => {
    const report = await readQueueReport(ctx('admin'), { since, limit: 50 })
    expect(report.since).toBe(since.toISOString())
    expect(report.queues).toEqual([
      { queue: 'email.send', waiting: 1, inFlight: 1, failed: 1, finished: 1, cancelled: 1 },
      { queue: 'package:shop:deliver', waiting: 0, inFlight: 0, failed: 1, finished: 0, cancelled: 0 }
    ])
    expect(report.pending).toEqual([
      { id: expect.any(String), queue: 'email.send', createdAt: at(-1).toISOString(), runAt: expect.any(String), sentAt: at(-1).toISOString() },
      { id: expect.any(String), queue: 'email.send', createdAt: at(-2).toISOString(), runAt: at(1).toISOString(), sentAt: null }
    ])
    expect(report.failed).toEqual([
      { id: expect.any(String), queue: 'package:shop:deliver', attempts: 5, error: 'timeout', failedAt: at(-1).toISOString(), runAgain: true },
      { id: expect.any(String), queue: 'email.send', attempts: 3, error: 'SMTP refused', failedAt: at(-3).toISOString(), runAgain: false }
    ])
    // A job's data is never part of it.
    expect(JSON.stringify(report)).not.toContain('someone@example.org')
  })

  it('lists at most `limit` unfinished and `limit` failed jobs', async () => {
    const report = await readQueueReport(ctx('admin'), { since, limit: 1 })
    expect(report.pending).toHaveLength(1)
    expect(report.failed).toHaveLength(1)
  })

  it('is an admin\'s to read', async () => {
    await expect(readQueueReport(ctx('editor'), { since, limit: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
