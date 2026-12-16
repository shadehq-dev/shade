import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { systemContext, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../modules/audit/audit/server/audit.ts'
import { DATA_MIGRATION_HAND_BACK_MS, DATA_MIGRATION_RETRIES, queueDataMigrations, runDataMigrationBatch } from '../../../kernel/upgrades/data-migration-runner.ts'
import { dataMigrationIds, registerDataMigration, unregisterDataMigration, type DataMigration } from '../../../kernel/upgrades/data-migrations.ts'
import { listDataMigrations, pauseDataMigration, resumeDataMigration, retryDataMigration } from '../../../modules/operations/data-migrations/server/index.ts'
import { consumedQueues, failedJobsOfParts, relayOutbox, runQueuedJobs, settleJob } from '../../../kernel/queue/queue.ts'
import { manualClock, memoryCoordination } from '../../../kernel/coordination/memory.ts'
import { QueueConsumer } from '../../../kernel/queue/consumer.ts'
import { createProbeRows, fillTask, probeRowsFilled } from '../../testing/fixtures/data-migrations.ts'
import { testContext } from '../../testing/context.ts'

/*
 * Background data migrations (decision 0004 point 6.1): registered, queued at the worker's start, run a batch per job with
 * the cursor carried over, resumable, one at a time, paused and retried from Settings. Postgres.
 */

const ID = 'core:fill-probe'

describe('background data migrations (decision 0004 point 6.1)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.queueOutbox)
    await test.owner.delete(tables.dataMigrationsTable)
    await createProbeRows(test.owner, 25)
    // Core's own tasks (registered at import) are not queued here: this test's probe is.
    for (const id of ['core:references-index', 'core:personal-data-index', 'core:counters']) unregisterDataMigration(id)
  })
  afterEach(() => {
    for (const id of dataMigrationIds()) unregisterDataMigration(id)
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Ada' }): ServiceContext =>
    testContext(test.db, { actor })
  const system = () => systemContext(context(null), 'queue.data-migrations.run')
  const row = async (id = ID) => (await test.owner.select().from(tables.dataMigrationsTable).where(eq(tables.dataMigrationsTable.id, id)))[0]
  /** The task's batch jobs not finished yet. */
  const unfinishedJobs = async () => test.owner.select().from(tables.queueOutbox).where(and(eq(tables.queueOutbox.queue, 'data-migrations.run'), eq(tables.queueOutbox.key, `task:${ID}`), isNull(tables.queueOutbox.finishedAt)))
  /** Runs the queued batches as the worker does, one try each, until none is left (at most `max` rounds). */
  async function runBatches(max = 20, attempt = 1): Promise<number> {
    let rounds = 0
    while (rounds < max) {
      const ran = await runQueuedJobs(system(), attempt, new Date(Date.now() + 3600_000))
      if (!ran.includes('data-migrations.run')) break
      rounds++
    }
    return rounds
  }

  it('runs a task batch by batch, each from the cursor the last one reached, and records its progress', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    expect(await queueDataMigrations(system())).toEqual([ID])
    expect(await row()).toMatchObject({ version: 1, state: 'pending', processed: 0, total: null, cursor: null, batches: 0 })

    expect(await runQueuedJobs(system(), 1, new Date(Date.now() + 3600_000))).toEqual(['data-migrations.run'])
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
    await queueDataMigrations(system())
    await runBatches(1)
    const job = { id: ID, version: 1, batches: 1 }
    // The second batch wrote rows, then its worker went: nothing of it stays.
    crash = true
    await expect(runDataMigrationBatch(system(), job, new AbortController().signal)).rejects.toThrow('The worker died')
    expect(await row()).toMatchObject({ state: 'running', processed: 10, cursor: 10, batches: 1 })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 10, twice: 0 })

    // The job comes back (its claim ran out, or the relay sent it again): it starts from the last cursor.
    crash = false
    await runDataMigrationBatch(system(), job, new AbortController().signal)
    expect(await row()).toMatchObject({ processed: 20, cursor: 20, batches: 2, attempts: 0, lastError: null })
    // The same job delivered again after its batch is done is skipped.
    await runDataMigrationBatch(system(), job, new AbortController().signal)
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
    await queueDataMigrations(system())
    const job = { id: ID, version: 1, batches: 0 }
    // Two containers got the same job (a claim ran out while the first still ran it).
    const first = runDataMigrationBatch(system(), job, new AbortController().signal)
    await running
    await expect(runDataMigrationBatch(system(), job, new AbortController().signal)).rejects.toThrow('runs a batch elsewhere')
    release()
    await first
    // Tried again later, it finds its batch done.
    await runDataMigrationBatch(system(), job, new AbortController().signal)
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
    await queueDataMigrations(system())
    const job = { id: ID, version: 1, batches: 0 }
    await expect(runDataMigrationBatch(system(), job, stop.signal)).rejects.toThrow('Its worker stopped')
    expect(await row()).toMatchObject({ state: 'pending', processed: 0, batches: 0, attempts: 0, lastError: null })
    expect(await probeRowsFilled(test.db)).toEqual({ filled: 0, twice: 0 })

    // Given back to the queue, another worker runs it.
    stopping = false
    await runDataMigrationBatch(system(), job, new AbortController().signal)
    expect(await row()).toMatchObject({ state: 'running', processed: 10, batches: 1 })
  })

  it('tries a failing batch again with its error shown, marks the task failed past its tries, and an admin retries it', async () => {
    let failing = true
    const base = fillTask(10)
    registerDataMigration('fill-probe', { ...base, run: async (ctx, input) => {
      if (failing) throw new Error('The price list is not there yet')
      return base.run(ctx, input)
    } })
    await queueDataMigrations(system())

    await runQueuedJobs(system(), 1)
    expect(await row()).toMatchObject({ state: 'pending', attempts: 1, lastError: 'The price list is not there yet' })
    for (let attempt = 2; attempt <= DATA_MIGRATION_RETRIES + 1; attempt++) await runQueuedJobs(system(), attempt)
    expect(await row()).toMatchObject({ state: 'failed', attempts: DATA_MIGRATION_RETRIES + 1, lastError: 'The price list is not there yet', processed: 0 })
    expect((await row())!.finishedAt).not.toBeNull()
    expect(await runBatches()).toBe(0)
    // A failed task shows in its module's health (decision 0003 point 20.6) until an admin retries it.
    const since = new Map([['data-migrations', new Date(Date.now() - 60_000)]])
    expect((await failedJobsOfParts(test.db, since)).get('data-migrations')).toBe(1)

    // Only an admin retries, and only a failed task.
    await expect(retryDataMigration(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' }), ID)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    failing = false
    expect(await retryDataMigration(context(), ID)).toMatchObject({ id: ID, state: 'pending', attempts: 0, lastError: null, finishedAt: null })
    await expect(retryDataMigration(context(), ID)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await failedJobsOfParts(test.db, since)).get('data-migrations')).toBeUndefined()
    await runBatches()
    expect(await row()).toMatchObject({ state: 'done', processed: 25 })
    const audit = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'data-migrations.retry'))
    expect(audit).toMatchObject([{ targetType: 'data-migration', targetId: ID }])
  })

  it('pauses a task between batches and resumes it from where it stopped', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    await queueDataMigrations(system())
    await runBatches(1)
    expect(await pauseDataMigration(context(), ID)).toMatchObject({ state: 'paused', processed: 10 })
    // Its waiting batch was taken back.
    expect(await runBatches()).toBe(0)
    expect(await row()).toMatchObject({ state: 'paused', processed: 10 })
    await expect(pauseDataMigration(context(), ID)).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await resumeDataMigration(context(), ID)).toMatchObject({ state: 'running' })
    await runBatches()
    expect(await row()).toMatchObject({ state: 'done', processed: 25, batches: 3 })
    expect(await listDataMigrations(context())).toMatchObject([{ id: ID, state: 'done', processed: 25, total: 25, lastError: null }])
    await expect(listDataMigrations(context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' }))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('queues a task once per version: a new version runs it again from the beginning, an older one never', async () => {
    registerDataMigration('fill-probe', fillTask(10))
    expect(await queueDataMigrations(system())).toEqual([ID])
    await runBatches()
    expect(await row()).toMatchObject({ version: 1, state: 'done', processed: 25 })
    // The next start, same version: nothing to do.
    expect(await queueDataMigrations(system())).toEqual([])

    unregisterDataMigration(ID)
    registerDataMigration('fill-probe', fillTask(10, {}, 2))
    // Two workers starting at once queue it once.
    expect((await Promise.all([queueDataMigrations(system()), queueDataMigrations(system())])).flat()).toEqual([ID])
    expect(await row()).toMatchObject({ version: 2, state: 'pending', processed: 0, batches: 0, finishedAt: null })
    await runBatches()
    expect(await row()).toMatchObject({ version: 2, state: 'done', processed: 25 })

    // An older image starting beside the new one leaves it.
    unregisterDataMigration(ID)
    registerDataMigration('fill-probe', fillTask(10, {}, 1))
    expect(await queueDataMigrations(system())).toEqual([])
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
      consumer.start(consumedQueues(() => system()).filter(consumed => consumed.name === 'data-migrations.run').map(consumed => ({ ...consumed, handle: async (job, signal) => {
        handled.count++
        await consumed.handle(job, signal)
      } })))
      running.push(consumer)
      return { consumer, handled }
    }
    try {
    // The new image queued version 2 at its start…
      registerDataMigration('fill-probe', fillTask(10, {}, 2))
      await queueDataMigrations(system())
      expect(await relayOutbox(test.db, queue, new Date(Date.now() + 1000))).toBe(1)
      // …and an older container, with version 1, claims its batches first, many more times than a batch has tries.
      unregisterDataMigration(ID)
      registerDataMigration('fill-probe', fillTask(10, {}, 1))
      const old = consumerOn('old')
      for (let round = 1; round <= DATA_MIGRATION_RETRIES + 3; round++) {
        await vi.waitFor(() => expect(old.handled.count).toBe(round))
        await vi.waitFor(async () => expect(await queue.depth('data-migrations.run')).toMatchObject({ delayed: 1, claimed: 0 }))
        await clock.advance(DATA_MIGRATION_HAND_BACK_MS)
      }
      await old.consumer.stop()
      expect(await row()).toMatchObject({ version: 2, state: 'pending', processed: 0, attempts: 0, lastError: null })

      // The newer container takes it on and finishes it.
      unregisterDataMigration(ID)
      registerDataMigration('fill-probe', fillTask(10, {}, 2))
      const fresh = consumerOn('new')
      for (let round = 0; round < 10 && (await row())!.state !== 'done'; round++) {
        await clock.advance(DATA_MIGRATION_HAND_BACK_MS)
        await vi.waitFor(async () => expect(await queue.depth('data-migrations.run')).toMatchObject({ ready: 0, claimed: 0 }))
        if (await relayOutbox(test.db, queue, new Date(Date.now() + 1000))) fresh.consumer.wake()
        await vi.waitFor(async () => expect(await queue.depth('data-migrations.run')).toMatchObject({ ready: 0, claimed: 0 }))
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
    await queueDataMigrations(system())
    await runQueuedJobs(system(), 1)
    expect((await row())!.lastError).toBe('The task core:fill-probe answered a batch that is not done without a cursor')
  })
})
