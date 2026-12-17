import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { log } from '../../../../../kernel/log.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { cancelQueuedJob } from '../../../../../modules/operations/queue/server/cancel.ts'

/* The console's `queue --cancel`: an operator takes back a job not finished, kept as `cancelled` without its data. */

describe('cancelling a queued job', () => {
  let test: TestDatabase
  const ctx = (role: 'admin' | 'editor'): ServiceContext => ({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' }, via: 'cli', log }) as unknown as ServiceContext
  const row = async (id: string) => (await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.id, id)))[0]!

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('takes back a job waiting and one in flight: finished as cancelled, its data cleared, audited', async () => {
    const [waiting, inFlight] = await test.owner.insert(tables.queueOutbox).values([
      { queue: 'email.send', payload: { to: 'someone@example.org' }, runAt: new Date(Date.now() + 3_600_000), key: 'reminder-1' },
      { queue: 'webhooks.deliver', payload: { endpoint: 'a' }, sentAt: new Date() }
    ]).returning({ id: tables.queueOutbox.id })

    await cancelQueuedJob(ctx('admin'), waiting!.id)
    await cancelQueuedJob(ctx('admin'), inFlight!.id.toUpperCase())

    for (const id of [waiting!.id, inFlight!.id]) {
      expect(await row(id)).toMatchObject({ outcome: 'cancelled', payload: {}, finishedAt: expect.any(Date) })
    }
    const audit = await test.owner.select({ action: tables.auditLog.action, targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId, meta: tables.auditLog.meta }).from(tables.auditLog)
    expect(audit).toEqual([
      { action: 'queue.cancel', targetType: 'job', targetId: waiting!.id, meta: { queue: 'email.send', sent: false } },
      { action: 'queue.cancel', targetType: 'job', targetId: inFlight!.id, meta: { queue: 'webhooks.deliver', sent: true } }
    ])
  })

  it('frees the key: a new job with the same key may wait again', async () => {
    const [first] = await test.owner.insert(tables.queueOutbox).values({ queue: 'email.send', payload: {}, key: 'reminder-2' }).returning({ id: tables.queueOutbox.id })
    await cancelQueuedJob(ctx('admin'), first!.id)
    await expect(test.owner.insert(tables.queueOutbox).values({ queue: 'email.send', payload: {}, key: 'reminder-2' })).resolves.toBeDefined()
  })

  it('refuses a job that finished, an unknown id and something that is no id, leaving the finished one as it was', async () => {
    const [done] = await test.owner.insert(tables.queueOutbox).values({ queue: 'email.send', payload: {}, finishedAt: new Date(), outcome: 'done', attempts: 1 }).returning({ id: tables.queueOutbox.id })
    for (const id of [done!.id, '00000000-0000-4000-8000-0000000000ff', 'job-1']) {
      await expect(cancelQueuedJob(ctx('admin'), id)).rejects.toMatchObject({ code: 'CONFLICT', key: 'queue.errors.finished' })
    }
    expect((await row(done!.id)).outcome).toBe('done')
  })

  it('is for those who manage the error log', async () => {
    const [job] = await test.owner.insert(tables.queueOutbox).values({ queue: 'email.send', payload: {} }).returning({ id: tables.queueOutbox.id })
    await expect(cancelQueuedJob(ctx('editor'), job!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await row(job!.id)).finishedAt).toBeNull()
  })
})
