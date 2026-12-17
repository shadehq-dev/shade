import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import * as tables from '../../../exports/tables-all.ts'
import { defineModule } from '../../../kernel/module.ts'
import { registerModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { SYSTEM_ACTOR_ID } from '../../../kernel/actor.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { currentRequestId, runWithRequestId } from '../../../kernel/log-context.ts'
import { span as traceSpan } from '../../../kernel/trace.ts'
import { recordSpans } from '../../testing/trace.ts'
import { recordError } from '../../../modules/errors/errors/server/errors.ts'
import { QueueConsumer } from '../../../kernel/queue/consumer.ts'
import { purgeExpired } from '../../../features/retention/server/retention.ts'
import { cancelJob, consumedQueues, defineQueue, enqueue, enqueueMany, failedJobsOfParts, featureOfQueue, OUTBOX_RESEND_MS, queueBacklog, queueNames, relayOutbox, runQueuedJobs, settleJob } from '../../../kernel/queue/queue.ts'
import '../../../modules/operations/queue/server/kept-data.ts'

// The parts these tests tag are the parts of switchable modules of the same name.
registerModules([defineModule({ name: 'forms', parts: ['forms'], always: false, switch: true })])

/*
 * Core's queues (decision 0013 point 15, decision 0007 point 8): a job is written with its change (the outbox), exists only when
 * the change commits, waits in Postgres until it is due, is sent to the queue once while it is in flight, again when
 * Redis lost it, and is kept finished, without its data, for its retention period.
 */

const seen: string[] = []
let failures = 0
/** What a job saw of the request that queued it (decision 0018 point 11.1): the async context and the context it got. */
const requests: { inContext: string | undefined, onCtx: string | undefined }[] = []
const asked = defineQueue<{ fail?: boolean }>({
  name: 'test.asked',
  concurrency: 3,
  retries: 0,
  backoffMs: 1000,
  timeoutMs: 1000,
  handle: async (ctx, { fail }) => {
    requests.push({ inContext: currentRequestId(), onCtx: ctx.requestId })
    if (fail) throw new Error('Failed in a job')
  },
  giveUp: async (ctx, _data, error) => void await recordError(ctx, { source: 'job', scope: 'test.asked', error })
})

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

/** A queue of a switchable module (decision 0003 point 20.5). */
const ofForms = defineQueue<{ text: string }>({
  name: 'test.of-forms',
  feature: 'forms',
  concurrency: 1,
  retries: 0,
  backoffMs: 1000,
  timeoutMs: 1000,
  handle: async (_ctx, { text }) => void seen.push(text),
  giveUp: async () => {}
})

describe('core\'s queues (decision 0013 point 15)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.queueOutbox)
    seen.length = 0
    requests.length = 0
    failures = 0
  })
  const ctx = (): ServiceContext => ({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'queue' }, via: 'cli' } as ServiceContext)
  /** The jobs not finished, by their data. */
  const waiting = async () => (await test.owner.select().from(tables.queueOutbox)).filter(row => !row.finishedAt).map(row => row.payload)

  it('writes a job only when its change commits', async () => {
    await test.db.transaction(async (tx) => {
      await enqueue(tx, probe, { text: 'kept' })
    })
    await expect(test.db.transaction(async (tx) => {
      await enqueue(tx, probe, { text: 'rolled back' })
      throw new Error('The change failed')
    })).rejects.toThrow('The change failed')
    expect((await test.owner.select().from(tables.queueOutbox)).map(row => row.payload)).toEqual([{ text: 'kept' }])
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
    // Finished: kept without its data.
    expect(await test.owner.select().from(tables.queueOutbox)).toMatchObject([{ outcome: 'done', attempts: 1, payload: {}, error: null }])
  })

  it('sends the jobs in flight again at once when Redis lost them, and runs each once', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    await enqueue(test.db, probe, { text: 'one' })
    await enqueue(test.db, probe, { text: 'two' })
    await enqueue(test.db, asked, {})
    const now = new Date()
    expect(await relayOutbox(test.db, ports.queue, now)).toBe(3)
    // Redis restarted and kept nothing: its streams, groups and dedupe keys are gone. Well within the hour, every job
    // sent and not finished goes again.
    ports.restart()
    expect(await ports.queue.depth('test.probe')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    const soon = new Date(now.getTime() + 5_000)
    expect(await relayOutbox(test.db, ports.queue, soon)).toBe(3)
    // Sent again once: the next round finds them in Redis.
    expect(await relayOutbox(test.db, ports.queue, soon)).toBe(0)
    expect(await ports.queue.depth('test.probe')).toMatchObject({ ready: 2 })

    const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, onSettled: job => settleJob(test.db, job), onError: () => {} })
    consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.probe'))
    // One at a time (its concurrency): the second runs once the first frees its place.
    for (let wait = 0; wait < 50 && seen.length < 2; wait++) await new Promise(resolve => setTimeout(resolve, 10))
    await consumer.stop()
    expect(seen).toEqual(['one', 'two'])
    expect(await relayOutbox(test.db, ports.queue, soon)).toBe(0)
  })

  it('sends nothing again while Redis holds the jobs in flight, however many rounds', async () => {
    const ports = memoryCoordination(manualClock())
    await enqueue(test.db, probe, { text: 'one' })
    const now = new Date()
    expect(await relayOutbox(test.db, ports.queue, now)).toBe(1)
    const [job] = await ports.queue.claim('test.probe', 'w1', { max: 1, visibilityMs: 60_000 })
    await ports.queue.retry('test.probe', job!, 60_000)
    for (let round = 1; round <= 3; round++) {
      expect(await relayOutbox(test.db, ports.queue, new Date(now.getTime() + round * 5_000))).toBe(0)
    }
    expect(await ports.queue.depth('test.probe')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
  })

  it('runs the outbox in tests one try at a time, keeping a job that has tries left', async () => {
    await enqueue(test.db, probe, { text: 'late' })
    failures = 2
    expect(await runQueuedJobs(ctx(), 1)).toEqual(['test.probe'])
    expect(seen).toEqual([])
    expect(await waiting()).toHaveLength(1)
    // Its last try fails too: given up, kept with its last error.
    await runQueuedJobs(ctx(), 2)
    expect(seen).toEqual(['gave up late'])
    expect(await waiting()).toEqual([])
    expect(await test.owner.select().from(tables.queueOutbox)).toMatchObject([{ outcome: 'gave-up', attempts: 2, error: 'Not yet', payload: {} }])
  })

  it('leaves the jobs of a feature that is switched off in the outbox, unsent and kept, until it is on again (decision 0003 point 20.5)', async () => {
    const ports = memoryCoordination(manualClock())
    await enqueue(test.db, ofForms, { text: 'later' })
    await enqueue(test.db, probe, { text: 'now' })
    setModuleSwitch(['forms'])
    try {
      expect(await relayOutbox(test.db, ports.queue)).toBe(1)
      expect(await runQueuedJobs(ctx())).toEqual(['test.probe'])
      expect(await ports.queue.depth('test.of-forms')).toMatchObject({ ready: 0, delayed: 0 })
      expect(await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'test.of-forms'))).toMatchObject([{ sentAt: null, finishedAt: null }])
      setModuleSwitch([])
      expect(await relayOutbox(test.db, ports.queue)).toBe(1)
      expect(await runQueuedJobs(ctx())).toEqual(['test.of-forms'])
      expect(seen).toEqual(['now', 'later'])
    } finally {
      setModuleSwitch([])
    }
  })

  it('keeps the jobs of a paused feature in the outbox too, and counts the ones that gave up per feature (decision 0003 point 20.6)', async () => {
    const ports = memoryCoordination(manualClock())
    await enqueue(test.db, ofForms, { text: 'later' })
    setModuleSwitch([], ['forms'])
    try {
      expect(await relayOutbox(test.db, ports.queue)).toBe(0)
      expect(await runQueuedJobs(ctx())).toEqual([])
    } finally {
      setModuleSwitch([])
    }
    const since = new Date(Date.now() - 60_000)
    const failed = (from = since) => failedJobsOfParts(test.db, new Map([['forms', from], ['realtime', from]]))
    expect(await failed()).toEqual(new Map())
    await test.owner.update(tables.queueOutbox).set({ finishedAt: new Date(), outcome: 'gave-up', attempts: 3 }).where(eq(tables.queueOutbox.queue, 'test.of-forms'))
    expect(await failed()).toEqual(new Map([['forms', 1]]))
    // Each part counts from its own time (its module's last resume): a job that gave up before is not counted.
    expect(await failed(new Date(Date.now() + 60_000))).toEqual(new Map())
    expect(featureOfQueue('test.of-forms')).toBe('forms')
    expect(featureOfQueue('test.probe')).toBeNull()
  })

  it('keeps a job for later in Postgres until it is due (decision 0007 point 8)', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    const now = new Date()
    await enqueue(test.db, probe, { text: 'tomorrow' }, { runAt: new Date(now.getTime() + 24 * 3600_000) })
    expect(await relayOutbox(test.db, ports.queue, now)).toBe(0)
    expect(await ports.queue.depth('test.probe')).toMatchObject({ ready: 0, delayed: 0 })
    expect(await runQueuedJobs(ctx(), 1, now)).toEqual([])
    // Due: sent and run.
    const later = new Date(now.getTime() + 24 * 3600_000 + 1)
    expect(await relayOutbox(test.db, ports.queue, later)).toBe(1)
    expect(await runQueuedJobs(ctx(), 1, later)).toEqual(['test.probe'])
    expect(seen).toEqual(['tomorrow'])
  })

  it('keeps one waiting job per key, replaced by the next, and takes it back (decision 0007 point 8)', async () => {
    const now = Date.now()
    await enqueue(test.db, probe, { text: 'at nine' }, { key: 'reminder:1', runAt: new Date(now + 3600_000) })
    await enqueue(test.db, probe, { text: 'at ten' }, { key: 'reminder:1', runAt: new Date(now + 7200_000) })
    await enqueue(test.db, probe, { text: 'other' }, { key: 'reminder:2', runAt: new Date(now + 3600_000) })
    expect(await waiting()).toEqual([{ text: 'at ten' }, { text: 'other' }])
    expect((await test.owner.select().from(tables.queueOutbox)).find(row => row.key === 'reminder:1')?.runAt).toEqual(new Date(now + 7200_000))

    expect(await cancelJob(test.db, probe, 'reminder:2')).toBe(true)
    expect(await cancelJob(test.db, probe, 'reminder:2')).toBe(false)
    expect(await waiting()).toEqual([{ text: 'at ten' }])

    // Once it ran, the key is free again: a new job, the finished one kept.
    await runQueuedJobs(ctx(), 1, new Date(now + 7200_001))
    await enqueue(test.db, probe, { text: 'next week' }, { key: 'reminder:1', runAt: new Date(now + 7 * 24 * 3600_000) })
    expect(await waiting()).toEqual([{ text: 'next week' }])
    expect(await cancelJob(test.db, probe, 'reminder:1')).toBe(true)
    expect(await test.owner.select().from(tables.queueOutbox)).toMatchObject([{ key: 'reminder:1', outcome: 'done' }])
  })

  // Read and publish speed RP4: several keyed jobs in two statements (an event's deliveries, emitted together).
  it('relays more than one batch in one go: a bulk of 250 jobs is all sent, not 100 per tick', async () => {
    const ports = memoryCoordination(manualClock())
    await enqueueMany(test.db, probe, Array.from({ length: 250 }, (_, index) => ({ data: { text: `bulk ${index}` }, key: `bulk:${index}` })))
    expect(await relayOutbox(test.db, ports.queue, new Date())).toBe(250)
    expect(await ports.queue.depth('test.probe')).toMatchObject({ ready: 250 })
  })

  it('writes keyed jobs together as enqueue writes each, replacing what waits under a key, and refuses a key twice', async () => {
    const now = Date.now()
    await enqueue(test.db, probe, { text: 'old' }, { key: 'reminder:1', runAt: new Date(now + 3600_000) })
    const ids = await enqueueMany(test.db, probe, [
      { data: { text: 'new' }, key: 'reminder:1', runAt: new Date(now + 7200_000) },
      { data: { text: 'other' }, key: 'reminder:2', runAt: new Date(now + 3600_000) }
    ])
    expect(ids).toHaveLength(2)
    expect(await waiting()).toEqual([{ text: 'new' }, { text: 'other' }])
    const rows = await test.owner.select().from(tables.queueOutbox)
    expect(rows.find(row => row.key === 'reminder:1')).toMatchObject({ id: ids[0], runAt: new Date(now + 7200_000) })
    expect(rows.find(row => row.key === 'reminder:2')?.id).toBe(ids[1])
    await expect(enqueueMany(test.db, probe, [{ data: { text: 'a' }, key: 'same' }, { data: { text: 'b' }, key: 'same' }])).rejects.toThrow(/keys of their own/)
    expect(await enqueueMany(test.db, probe, [])).toEqual([])
  })

  it('keeps a job that replaces one already sent: the old one ending does not finish the new one (state machines S1)', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    await enqueue(test.db, probe, { text: 'at nine' }, { key: 'reminder:1' })
    expect(await relayOutbox(test.db, ports.queue)).toBe(1)
    const [sent] = await test.owner.select().from(tables.queueOutbox)
    // Moved while the first is in flight: a new job, the sent one finished as replaced.
    await enqueue(test.db, probe, { text: 'at ten' }, { key: 'reminder:1', runAt: new Date(Date.now() + 3600_000) })
    expect(await waiting()).toEqual([{ text: 'at ten' }])
    // The first one ends: it leaves the new job alone.
    await settleJob(test.db, { id: 'old', queue: 'test.probe', attempt: 1, enqueuedAt: Date.now(), payload: { outbox: sent!.id, data: { text: 'at nine' } } })
    expect(await waiting()).toEqual([{ text: 'at ten' }])
    expect((await test.owner.select().from(tables.queueOutbox)).find(row => row.id === sent!.id)).toMatchObject({ outcome: 'replaced', payload: {} })
  })

  it('sends a job moved while the relay sends it with its new data: the relay never marks data it did not send', async () => {
    const ports = memoryCoordination(manualClock())
    await enqueue(test.db, probe, { text: 'at nine' }, { key: 'reminder:1' })
    // The reminder is moved while the relay is between reading the row and marking it sent.
    const queue = { ...ports.queue, add: async (...args: Parameters<typeof ports.queue.add>) => {
      const id = await ports.queue.add(...args)
      await enqueue(test.db, probe, { text: 'at ten' }, { key: 'reminder:1' })
      return id
    } }
    expect(await relayOutbox(test.db, queue)).toBe(1)
    // The moved job waits to be sent; the one sent before ends as replaced, apart from it.
    expect((await test.owner.select().from(tables.queueOutbox)).filter(row => !row.finishedAt)).toMatchObject([{ payload: { text: 'at ten' }, sentAt: null }])
    expect(await relayOutbox(test.db, ports.queue)).toBe(1)
    const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', onSettled: job => settleJob(test.db, job), onError: () => {} })
    consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.probe'))
    await new Promise(resolve => setTimeout(resolve, 50))
    await consumer.stop()
    // The copy of 'at nine' already in the queue is skipped: its row was replaced.
    expect(seen).toEqual(['at ten'])
  })

  it('skips a job cancelled after it was sent, when its next try comes', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    await enqueue(test.db, probe, { text: 'reminder' }, { key: 'reminder:1' })
    expect(await relayOutbox(test.db, ports.queue)).toBe(1)
    expect(await cancelJob(test.db, probe, 'reminder:1')).toBe(true)
    const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, onSettled: job => settleJob(test.db, job), onError: () => {} })
    consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.probe'))
    await clock.advance(0)
    await consumer.stop()
    expect(seen).toEqual([])
    expect(await ports.queue.depth('test.probe')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    expect(await test.owner.select().from(tables.queueOutbox)).toEqual([])
  })

  it('never sends the jobs of a queue no longer defined (a removed module\'s): they wait, unsent', async () => {
    const ports = memoryCoordination(manualClock())
    await test.owner.insert(tables.queueOutbox).values({ queue: 'package:gone:sync', payload: {} })
    expect(await relayOutbox(test.db, ports.queue)).toBe(0)
    expect(await ports.queue.depth('package:gone:sync')).toEqual({ ready: 0, delayed: 0, claimed: 0 })
    expect(await test.owner.select().from(tables.queueOutbox)).toMatchObject([{ sentAt: null, finishedAt: null }])
  })

  it('sends no second copy of a job in flight for more than a day (postponed by an open breaker, then retried)', async () => {
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    const hours = (n: number) => n * 3600_000
    const start = Date.now()
    await enqueue(test.db, probe, { text: 'patient' })
    expect(await relayOutbox(test.db, ports.queue, new Date(start))).toBe(1)
    for (const [step, at] of [['postpone', 20], ['retry', 40], ['postpone', 60]] as const) {
      const [job] = await ports.queue.claim('test.probe', 'w1', { max: 1, visibilityMs: 60_000 })
      expect(job).toBeDefined()
      await ports.queue[step]('test.probe', job!, hours(20))
      await clock.advance(hours(20))
      // The hourly resend finds it sent long ago and not finished: still one job, as its dedupe key holds.
      expect(await relayOutbox(test.db, ports.queue, new Date(start + hours(at)))).toBe(1)
      expect(await ports.queue.depth('test.probe')).toEqual({ ready: 0, delayed: 1, claimed: 0 })
    }
  })

  it('purges finished jobs after 7 days, never waiting ones (decision 0007 point 8)', async () => {
    await enqueue(test.db, probe, { text: 'old' })
    await runQueuedJobs(ctx())
    await test.owner.update(tables.queueOutbox).set({ finishedAt: new Date(Date.now() - 8 * 24 * 3600_000) })
    await enqueue(test.db, probe, { text: 'waiting' }, { runAt: new Date(Date.now() - 30 * 24 * 3600_000) })
    await purgeExpired(systemContext(ctx(), 'retention'))
    expect((await test.owner.select().from(tables.queueOutbox)).map(row => row.payload)).toEqual([{ text: 'waiting' }])
  })

  it('carries the request id of the request that queued a job to its handler and its error (decision 0018 point 11.1)', async () => {
    await runWithRequestId('req-queued', () => enqueue(test.db, asked, {}))
    await runWithRequestId('req-failing', () => enqueue(test.db, asked, { fail: true }))
    await enqueue(test.db, asked, {})
    expect((await test.owner.select().from(tables.queueOutbox)).map(row => row.causedBy)).toEqual(['req-queued', 'req-failing', null])

    // Through the relay and the consumer, as on the worker: the id crosses in the job's payload.
    const clock = manualClock()
    const ports = memoryCoordination(clock)
    await relayOutbox(test.db, ports.queue)
    const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, onSettled: job => settleJob(test.db, job), onError: () => {} })
    consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.asked'))
    await clock.advance(0)
    await consumer.stop()
    // The three run at once (the queue's concurrency), in any order.
    const [own, ...fromRequests] = [...requests].sort((a, b) => Number(a.inContext?.startsWith('req-')) - Number(b.inContext?.startsWith('req-')) || String(b.inContext).localeCompare(String(a.inContext)))
    expect(fromRequests).toEqual([{ inContext: 'req-queued', onCtx: 'req-queued' }, { inContext: 'req-failing', onCtx: 'req-failing' }])
    // A job nobody asked for gets an id of its own.
    expect(own!.inContext).toMatch(/^[0-9a-f-]{36}$/)
    expect(own!.onCtx).toBe(own!.inContext)
    // The error log of the job that gave up knows the request that queued it.
    expect(await test.owner.select({ requestId: tables.errorLog.requestId }).from(tables.errorLog)).toEqual([{ requestId: 'req-failing' }])
  })

  it('runs a job in a span of its own that links to the span that queued it (decision 0018 point 11.3)', async () => {
    const recording = recordSpans()
    try {
      await runWithRequestId('req-traced', () => traceSpan('request', {}, () => enqueue(test.db, asked, { fail: true }), { root: true }))
      await enqueue(test.db, asked, {})
      const [request] = recording.spans
      const [queued, unasked] = await test.owner.select().from(tables.queueOutbox)
      // The `traceparent` of the request's span travels with the job; a job nobody asked for from a span has none.
      expect(queued!.traceParent).toBe(`00-${request!.traceId}-${request!.spanId}-01`)
      expect(unasked!.traceParent).toBeNull()

      const clock = manualClock()
      const ports = memoryCoordination(clock)
      await relayOutbox(test.db, ports.queue)
      const consumer = new QueueConsumer({ queue: ports.queue, consumer: 'w1', clock, onSettled: job => settleJob(test.db, job), onError: () => {} })
      consumer.start(consumedQueues(() => ctx()).filter(queue => queue.name === 'test.asked'))
      await clock.advance(0)
      await consumer.stop()
      const jobs = recording.spans.filter(item => item.name.startsWith('job'))
      expect(jobs.map(item => [item.name, item.attributes.queue])).toEqual(expect.arrayContaining([['job test.asked', 'test.asked'], ['job give-up test.asked', 'test.asked']]))
      const linked = jobs.find(item => item.name === 'job test.asked' && item.links.length)!
      // A trace of its own, linked to the request's span.
      expect(linked.options).toMatchObject({ root: true, kind: 'consumer' })
      expect(linked.links).toEqual([`00-${request!.traceId}-${request!.spanId}-01`])
      expect(linked.failed).toBe(true)
      expect(jobs.filter(item => !item.links.length).length).toBeGreaterThan(0)
    } finally {
      recording.restore()
    }
  })

  it('runs a job in tests under the id that queued it too', async () => {
    await runWithRequestId('req-test-run', () => enqueue(test.db, asked, {}))
    await runQueuedJobs(ctx())
    expect(requests).toEqual([{ inContext: 'req-test-run', onCtx: 'req-test-run' }])
  })

  it('defines a queue once', () => {
    expect(() => defineQueue({ ...probe })).toThrow('The queue test.probe is registered twice')
  })

  it('refuses a finished job without an outcome (check violation)', async () => {
    const insert = test.owner.insert(tables.queueOutbox).values({ queue: 'test.probe', payload: {}, finishedAt: new Date() })
    await expect(insert).rejects.toMatchObject({ cause: { code: '23514' } })
    await test.owner.insert(tables.queueOutbox).values({ queue: 'test.probe', payload: {}, finishedAt: new Date(), outcome: 'done' })
  })
})

describe('the outbox backlog for the metrics (decision 0018 point 11.4)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('counts the unfinished jobs whose time has come per queue, with the oldest one, and leaves later and finished ones out', async () => {
    const now = new Date('2026-11-11T12:00:00Z')
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000)
    await test.owner.insert(tables.queueOutbox).values([
      { queue: 'test.probe', payload: {}, runAt: at(-30) },
      { queue: 'test.probe', payload: {}, runAt: at(-5) },
      { queue: 'test.probe', payload: {}, runAt: at(10) },
      { queue: 'test.probe', payload: {}, runAt: at(-90), finishedAt: at(-80), outcome: 'done' },
      { queue: 'test.asked', payload: {}, runAt: at(-1) }
    ])
    const backlog = (await queueBacklog(test.db, now)).sort((a, b) => a.queue.localeCompare(b.queue))
    expect(backlog).toEqual([
      { queue: 'test.asked', waiting: 1, oldestDueAt: at(-1) },
      { queue: 'test.probe', waiting: 2, oldestDueAt: at(-30) }
    ])
    expect(queueNames()).toContain('test.probe')
  })
})
