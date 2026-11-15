import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { DATA_TASK_HAND_BACK_MS, DATA_TASK_RETRIES, dataMigrationIds, listDataTasks, pauseDataTask, queueDataTasks, registerDataMigration, resumeDataTask, retryDataTask, runDataTaskBatch, unregisterDataMigration, type DataMigration } from '../../../../features/data-tasks/server/index.ts'
import { consumedQueues, failedJobsOfFeature, relayOutbox, runQueuedJobs, settleJob } from '../../../../features/queue/server/queue.ts'
import { manualClock, memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { QueueConsumer } from '../../../../kernel/queue/consumer.ts'
import { createProbeRows, fillTask, probeRowsFilled } from '../../../testing/fixtures/data-tasks.ts'

/*
 * Background data tasks (decision 0002 point 6.1): registered, queued at the worker's start, run a batch per job with
 * the cursor carried over, resumable, one at a time, paused and retried from Settings. Postgres; skipped without
 * SHADE_TEST_DATABASE_URL.
 */

const ID = 'core:fill-probe'

describe.skipIf(!TEST_DATABASE_URL)('background data tasks (decision 0002 point 6.1)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.queueOutbox)
    await test.db.delete(tables.dataTasks)
    await createProbeRows(test.db, 25)
  })
  afterEach(() => {
    for (const id of dataMigrationIds()) unregisterDataMigration(id)
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Ada' }): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: { run: async () => {} }
  } as ServiceContext)
  const system = () => systemContext(context(null), 'queue.data-tasks.run')
  const row = async (id = ID) => (await test.db.select().from(tables.dataTasks).where(eq(tables.dataTasks.id, id)))[0]
  /** The task's batch jobs not finished yet. */
  const unfinishedJobs = async () => test.db.select().from(tables.queueOutbox).where(and(eq(tables.queueOutbox.queue, 'data-tasks.run'), eq(tables.queueOutbox.key, `task:${ID}`), isNull(tables.queueOutbox.finishedAt)))
  /** Runs the queued batches as the worker does, one try each, until none is left (at most `max` rounds). */
  async function runBatches(max = 20, attempt = 1): Promise<number> {
    let rounds = 0
    while (rounds < max) {
      const ran = await runQueuedJobs(system(), attempt, new Date(Date.now() + 3600_000))
      if (!ran.includes('data-tasks.run')) break
      rounds++
    }
    return rounds
  }

  it('runs a task batch by batch, each from the cursor the last one reached, and records its progress', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    expect(await queueDataTasks(system())).toEqual([ID])
    expect(await row()).toMatchObject({ version: 1, state: 'pending', processed: 0, total: null, cursor: null, batches: 0 })

    expect(await runQueuedJobs(system(), 1, new Date(Date.now() + 3600_000))).toEqual(['data-tasks.run'])
    expect(await row()).toMatchObject({ state: 'running', processed: 10, total: 25, cursor: 10, batches: 1 })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 10, twice: 0 })

    expect(await runBatches()).toBe(2)
    expect(await row()).toMatchObject({ state: 'done', processed: 25, total: 25, cursor: null, batches: 3 })
    expect((await row())!.finishedAt).not.toBeNull()
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 25, twice: 0 })
    expect(await unfinishedJobs()).toEqual([])
  })

  it('loses only the batch a worker dropped mid-way, and resumes from the last cursor when its job comes back', async () => {
    let crash = false
    registerDataMigration('fill-probe', fillTask(10, {
      afterWrite: () => {
        if (crash) throw new Error('The worker died')
      }
    }))
    await queueDataTasks(system())
    await runBatches(1)
    const job = { id: ID, version: 1, batches: 1 }
    // The second batch wrote rows, then its worker went: nothing of it stays.
    crash = true
    await expect(runDataTaskBatch(system(), job, new AbortController().signal)).rejects.toThrow('The worker died')
    expect(await row()).toMatchObject({ state: 'running', processed: 10, cursor: 10, batches: 1 })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 10, twice: 0 })

    // The job comes back (its claim ran out, or the relay sent it again): it starts from the last cursor.
    crash = false
    await runDataTaskBatch(system(), job, new AbortController().signal)
    expect(await row()).toMatchObject({ processed: 20, cursor: 20, batches: 2, attempts: 0, lastError: null })
    // The same job delivered again after its batch is done is skipped.
    await runDataTaskBatch(system(), job, new AbortController().signal)
    expect(await row()).toMatchObject({ processed: 20, batches: 2 })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 20, twice: 0 })
  })

  it('runs one batch of a task at a time across containers', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let started = () => {}
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    let runs = 0
    registerDataMigration('fill-probe', fillTask(10, {
      afterWrite: async () => {
        runs++
        started()
        await held
      }
    }))
    await queueDataTasks(system())
    const job = { id: ID, version: 1, batches: 0 }
    // Two containers got the same job (a claim ran out while the first still ran it).
    const first = runDataTaskBatch(system(), job, new AbortController().signal)
    await running
    await expect(runDataTaskBatch(system(), job, new AbortController().signal)).rejects.toThrow('runs a batch elsewhere')
    release()
    await first
    // Tried again later, it finds its batch done.
    await runDataTaskBatch(system(), job, new AbortController().signal)
    expect(runs).toBe(1)
    expect(await row()).toMatchObject({ processed: 10, batches: 1, attempts: 0, lastError: null })
  })

  it('rolls a batch back when the worker stops, without counting it, and goes on from there', async () => {
    const stop = new AbortController()
    let stopping = true
    registerDataMigration('fill-probe', fillTask(10, {
      afterWrite: () => {
        if (stopping) stop.abort(new Error('Its worker stopped before it was done'))
      }
    }))
    await queueDataTasks(system())
    const job = { id: ID, version: 1, batches: 0 }
    await expect(runDataTaskBatch(system(), job, stop.signal)).rejects.toThrow('Its worker stopped')
    expect(await row()).toMatchObject({ state: 'pending', processed: 0, batches: 0, attempts: 0, lastError: null })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 0, twice: 0 })

    // Given back to the queue, another worker runs it.
    stopping = false
    await runDataTaskBatch(system(), job, new AbortController().signal)
    expect(await row()).toMatchObject({ state: 'running', processed: 10, batches: 1 })
  })

  it('tries a failing batch again with its error shown, marks the task failed past its tries, and an admin retries it', async () => {
    let failing = true
    const base = fillTask(10)
    registerDataMigration('fill-probe', { ...base, run: async (ctx, input) => {
      if (failing) throw new Error('The price list is not there yet')
      return base.run(ctx, input)
    } })
    await queueDataTasks(system())

    await runQueuedJobs(system(), 1)
    expect(await row()).toMatchObject({ state: 'pending', attempts: 1, lastError: 'The price list is not there yet' })
    for (let attempt = 2; attempt <= DATA_TASK_RETRIES + 1; attempt++) await runQueuedJobs(system(), attempt)
    expect(await row()).toMatchObject({ state: 'failed', attempts: DATA_TASK_RETRIES + 1, lastError: 'The price list is not there yet', processed: 0 })
    expect((await row())!.finishedAt).not.toBeNull()
    expect(await runBatches()).toBe(0)
    // A failed task shows in its feature's health (decision 0004 point 20.6) until an admin retries it.
    const since = new Date(Date.now() - 60_000)
    expect(await failedJobsOfFeature(test.db, 'data-tasks', since)).toBe(1)

    // Only an admin retries, and only a failed task.
    await expect(retryDataTask(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' }), ID)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    failing = false
    expect(await retryDataTask(context(), ID)).toMatchObject({ id: ID, state: 'pending', attempts: 0, lastError: null, finishedAt: null })
    await expect(retryDataTask(context(), ID)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await failedJobsOfFeature(test.db, 'data-tasks', since)).toBe(0)
    await runBatches()
    expect(await row()).toMatchObject({ state: 'done', processed: 25 })
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'data-tasks.retry'))
    expect(audit).toMatchObject([{ targetType: 'data-task', targetId: ID }])
  })

  it('pauses a task between batches and resumes it from where it stopped', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    await queueDataTasks(system())
    await runBatches(1)
    expect(await pauseDataTask(context(), ID)).toMatchObject({ state: 'paused', processed: 10 })
    // Its waiting batch was taken back.
    expect(await runBatches()).toBe(0)
    expect(await row()).toMatchObject({ state: 'paused', processed: 10 })
    await expect(pauseDataTask(context(), ID)).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await resumeDataTask(context(), ID)).toMatchObject({ state: 'running' })
    await runBatches()
    expect(await row()).toMatchObject({ state: 'done', processed: 25, batches: 3 })
    expect(await listDataTasks(context())).toMatchObject([{ id: ID, state: 'done', processed: 25, total: 25, lastError: null }])
    await expect(listDataTasks(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('queues a task once per version: a new version runs it again from the beginning, an older one never', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    expect(await queueDataTasks(system())).toEqual([ID])
    await runBatches()
    expect(await row()).toMatchObject({ version: 1, state: 'done', processed: 25 })
    // The next start, same version: nothing to do.
    expect(await queueDataTasks(system())).toEqual([])

    unregisterDataMigration(ID)
    registerDataMigration('fill-probe', fillTask(10, {}, 2))
    // Two workers starting at once queue it once.
    expect((await Promise.all([queueDataTasks(system()), queueDataTasks(system())])).flat()).toEqual([ID])
    expect(await row()).toMatchObject({ version: 2, state: 'pending', processed: 0, batches: 0, finishedAt: null })
    await runBatches()
    expect(await row()).toMatchObject({ version: 2, state: 'done', processed: 25 })

    // An older image starting beside the new one leaves it.
    unregisterDataMigration(ID)
    registerDataMigration('fill-probe', fillTask(10, {}, 1))
    expect(await queueDataTasks(system())).toEqual([])
    expect(await row()).toMatchObject({ version: 2, state: 'done' })
  })

  it('leaves a batch to a newer container during a rolling update without using up its tries, and the newer one finishes it', async () => {
    const clock = manualClock(Date.now())
    const { queue } = memoryCoordination(clock)
    const errors: unknown[] = []
    const running: QueueConsumer[] = []
    const consumerOn = (name: string) => {
      const handled = { count: 0 }
      const consumer = new QueueConsumer({ queue, consumer: name, clock, onSettled: (job, outcome) => settleJob(test.db, job, outcome), onError: (_queue, error) => void errors.push(error) })
      consumer.start(consumedQueues(() => system()).filter(consumed => consumed.name === 'data-tasks.run').map(consumed => ({ ...consumed, handle: async (job, signal) => {
        handled.count++
        await consumed.handle(job, signal)
      } })))
      running.push(consumer)
      return { consumer, handled }
    }
    try {
    // The new image queued version 2 at its start…
      registerDataMigration('fill-probe', fillTask(10, {}, 2))
      await queueDataTasks(system())
      expect(await relayOutbox(test.db, queue, new Date(Date.now() + 1000))).toBe(1)
      // …and an older container, with version 1, claims its batches first, many more times than a batch has tries.
      unregisterDataMigration(ID)
      registerDataMigration('fill-probe', fillTask(10, {}, 1))
      const old = consumerOn('old')
      for (let round = 1; round <= DATA_TASK_RETRIES + 3; round++) {
        await vi.waitFor(() => expect(old.handled.count).toBe(round))
        await vi.waitFor(async () => expect(await queue.depth('data-tasks.run')).toMatchObject({ delayed: 1, claimed: 0 }))
        await clock.advance(DATA_TASK_HAND_BACK_MS)
      }
      await old.consumer.stop()
      expect(await row()).toMatchObject({ version: 2, state: 'pending', processed: 0, attempts: 0, lastError: null })

      // The newer container takes it on and finishes it.
      unregisterDataMigration(ID)
      registerDataMigration('fill-probe', fillTask(10, {}, 2))
      const fresh = consumerOn('new')
      for (let round = 0; round < 10 && (await row())!.state !== 'done'; round++) {
        await clock.advance(DATA_TASK_HAND_BACK_MS)
        await vi.waitFor(async () => expect(await queue.depth('data-tasks.run')).toMatchObject({ ready: 0, claimed: 0 }))
        if (await relayOutbox(test.db, queue, new Date(Date.now() + 1000))) fresh.consumer.wake()
        await vi.waitFor(async () => expect(await queue.depth('data-tasks.run')).toMatchObject({ ready: 0, claimed: 0 }))
      }
      await fresh.consumer.stop()
      expect(await row()).toMatchObject({ version: 2, state: 'done', processed: 25, attempts: 0, lastError: null })
      expect(errors).toEqual([])
    } finally {
      // A consumer left running would hold the task's row for the next test.
      for (const consumer of running) await consumer.stop()
    }
  })

  it('fails a batch whose task answers something else than a batch, with what is wrong', async () => {
    registerDataMigration('fill-probe', { version: 1, run: async () => ({ done: false, processed: 1 }) as unknown as ReturnType<DataMigration['run']> })
    await queueDataTasks(system())
    await runQueuedJobs(system(), 1)
    expect((await row())!.lastError).toBe('The task core:fill-probe answered a batch that is not done without a cursor')
  })
})
