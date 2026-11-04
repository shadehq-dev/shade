import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables'
import { SYSTEM_ACTOR_ID } from '../../../kernel/actor'
import type { ServiceContext } from '../../../kernel/context'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../kernel/db/testing'
import { noopHooks } from '../../../kernel/hooks'
import { QueueConsumer } from '../../../kernel/queue/consumer'
import { consumedQueues, defineQueue, enqueue, OUTBOX_RESEND_MS, relayOutbox, runQueuedJobs, settleJob } from './queue'

/*
 * Core's queues (decision 0010 point 19): a job is written with its change (the outbox), exists only when the change
 * commits, is sent to the queue once while it is in flight, again when Redis lost it, and leaves the outbox when done.
 */

const seen: string[] = []
let failures = 0
const probe = defineQueue<{ text: string }>({
  name: 'test.probe',
  concurrency: 1,
  retries: 1,
  backoffMs: 1000,
  timeoutMs: 1000,
  handle: async (_ctx, { text }) => {
    if (failures > 0) {
      failures--
      throw new Error('Not yet')
    }
    seen.push(text)
  },
  giveUp: async (_ctx, { text }) => void seen.push(`gave up ${text}`)
})

describe.skipIf(!TEST_DATABASE_URL)('core\'s queues (decision 0010 point 19)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.queueOutbox)
    seen.length = 0
    failures = 0
  })
  const ctx = (): ServiceContext => ({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'queue' }, via: 'cli', hooks: noopHooks } as ServiceContext)

  it('writes a job only when its change commits', async () => {
    await test.db.transaction(async (tx) => {
      await enqueue(tx, probe, { text: 'kept' })
    })
    await expect(test.db.transaction(async (tx) => {
      await enqueue(tx, probe, { text: 'rolled back' })
      throw new Error('The change failed')
    })).rejects.toThrow('The change failed')
    expect((await test.db.select().from(tables.queueOutbox)).map(row => row.payload)).toEqual([{ text: 'kept' }])
  })

  it('sends each job to the queue once while it is in flight, again after an hour, and forgets it once done', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    await enqueue(test.db, probe, { text: 'one' })
    const now = new Date()
    expect(await relayOutbox(test.db, ports.queue, now)).toBe(1)
    // Sent: not again on the next round.
    expect(await relayOutbox(test.db, ports.queue, now)).toBe(0)
    expect(await ports.queue.depth('test.probe')).toMatchObject({ ready: 1 })
    // Redis forgot nothing but the hour went by: sent again, still one job (its outbox id is its dedupe key).
    expect(await relayOutbox(test.db, ports.queue, new Date(now.getTime() + OUTBOX_RESEND_MS + 1))).toBe(1)
    expect(await ports.queue.depth('test.probe')).toMatchObject({ ready: 1 })

    // The worker's consumer runs it as the system and forgets it in the outbox.
    const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, onSettled: job => settleJob(test.db, job), onError: () => {} })
    consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.probe'))
    await clock.advance(0)
    await consumer.stop()
    expect(seen).toEqual(['one'])
    expect(await test.db.select().from(tables.queueOutbox)).toEqual([])
  })

  it('runs the outbox in tests one try at a time, keeping a job that has tries left', async () => {
    await enqueue(test.db, probe, { text: 'late' })
    failures = 2
    expect(await runQueuedJobs(ctx(), 1)).toEqual(['test.probe'])
    expect(seen).toEqual([])
    expect(await test.db.select().from(tables.queueOutbox)).toHaveLength(1)
    // Its last try fails too: given up, and gone.
    await runQueuedJobs(ctx(), 2)
    expect(seen).toEqual(['gave up late'])
    expect(await test.db.select().from(tables.queueOutbox)).toEqual([])
  })

  it('defines a queue once', () => {
    expect(() => defineQueue({ ...probe })).toThrow('The queue test.probe is registered twice')
  })
})
