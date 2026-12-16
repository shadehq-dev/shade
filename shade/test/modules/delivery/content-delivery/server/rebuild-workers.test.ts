// Every feature's manifest part, as the API loads them (the rebuild target among them).
import '../../../../../exports/manifest-parts.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { memoryCoordination, type MemoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { RebuildTrigger } from '../../../../../kernel/ports.ts'
import { REBUILD_LEASE, releaseRebuildLease } from '../../../../../kernel/rebuild-lease.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { QueueConsumer } from '../../../../../kernel/queue/consumer.ts'
import { createEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { createRebuildTrigger } from '../../../../../modules/delivery/content-delivery/server/rebuild-trigger.ts'
import { consumedQueues, relayOutbox, settleJob } from '../../../../../kernel/queue/queue.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadEntryProbe, NOTES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Two worker containers (`--scale worker=2`, decision 0004) share one Redis: the rebuild subscriber's deliveries are
 * jobs on one stream, each claimed by one worker's consumer, and each worker has a rebuild trigger of its own. The
 * rebuild lease (`kernel/rebuild-lease.ts`) sends them all to the trigger of the worker that holds it.
 */

const builds: string[][] = []
/** While set, a build waits for it: a build that is running. */
let building: Promise<void> | null = null
const counter = defineModule({
  name: 'builds-probe',
  version: '0.1.0',
  description: 'Test only: counts the builds',
  uses: ['rebuild.request'],
  capabilities: { rebuild: {} },
  rebuild: async (_ctx, { reasons }) => {
    builds.push([...reasons])
    await building
  }
})

/** The durable rebuild subscriber's queue (`events:<subscriber>`). */
const REBUILD_QUEUE = 'events:content-delivery.rebuild'

describe('the rebuild with two workers', () => {
  let test: TestDatabase
  let ports: MemoryCoordination
  let workers: { trigger: RebuildTrigger, consumer: QueueConsumer, stopped: boolean }[]
  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    builds.length = 0
    building = null
    await loadEntryProbe(test, { plugins: [counter] })
    ports = memoryCoordination()
    workers = ['w1', 'w2'].map((name) => {
      // A quiet period longer than the test, so a burst is what `settle` builds.
      const trigger = createRebuildTrigger({ db: test.db, debounceMs: 60_000, maxWaitMs: 60_000, pendingPollMs: 10, lease: { leases: ports.leases, holder: name } })
      const consumer = new QueueConsumer({ queue: ports.queue, consumer: name, pollMs: 10, onSettled: job => settleJob(test.db, job), onError: () => {} })
      // One job at a time each: without the lease, a burst is shared out between the two.
      consumer.start(consumedQueues(() => testContext(test.db, { rebuild: trigger })).filter(queue => queue.name === REBUILD_QUEUE).map(queue => ({ ...queue, concurrency: 1 })))
      return { trigger, consumer, stopped: false }
    })
  })
  afterEach(async () => {
    await Promise.all(workers.filter(worker => !worker.stopped).map(worker => worker.consumer.stop()))
    // Their renewals stop, as a worker's do when it closes.
    await Promise.all(workers.map(worker => releaseRebuildLease(worker.trigger)))
    await test.drop()
  })
  /** The admin's request: it writes the change and its event, with no rebuild of its own. */
  const admin = (): ServiceContext => testContext(test.db)
  /**
   * The relay sends the deliveries to Redis and the worker with the lease claims them, until every rebuild delivery is
   * done; then each trigger's burst is built.
   */
  const settle = async () => {
    await delivered()
    await Promise.all(workers.map(worker => worker.trigger.flush()))
  }
  /** Until every rebuild delivery is done. */
  const delivered = async () => {
    await relayOutbox(test.db, ports.queue)
    for (let round = 0; round < 100; round++) {
      if (!(await test.owner.select().from(tables.queueOutbox).where(and(eq(tables.queueOutbox.queue, REBUILD_QUEUE), isNull(tables.queueOutbox.finishedAt)))).length) break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
  /** The worker that holds the lease now. */
  const holder = async () => {
    const name = (await ports.leases.holderOf(REBUILD_LEASE))?.holder
    return workers[name === 'w1' ? 0 : 1]!
  }

  it('builds once for one change', async () => {
    await createEntry(admin(), NOTES, { data: { title: 'Open dag' } })
    await settle()
    expect(builds).toEqual([['create note "Open dag"']])
  })

  it('builds a burst shared out between the workers once', async () => {
    for (const title of ['Een', 'Twee', 'Drie', 'Vier']) await createEntry(admin(), NOTES, { data: { title } })
    await settle()
    expect(builds).toHaveLength(1)
    expect(builds[0]?.sort()).toEqual(['create note "Drie"', 'create note "Een"', 'create note "Twee"', 'create note "Vier"'])
  })

  it('builds a change that arrives while the holder builds, once that build is done', async () => {
    await createEntry(admin(), NOTES, { data: { title: 'Een' } })
    await delivered()
    let done = () => {}
    building = new Promise<void>((resolve) => {
      done = resolve
    })
    const first = (await holder()).trigger.flush()
    await createEntry(admin(), NOTES, { data: { title: 'Twee' } })
    await delivered()
    expect(builds).toEqual([['create note "Een"']])
    done()
    await first
    await settle()
    expect(builds).toEqual([['create note "Een"'], ['create note "Twee"']])
  })

  it('builds on the other worker once the holder stops and gives the lease back', async () => {
    await createEntry(admin(), NOTES, { data: { title: 'Een' } })
    await settle()
    // A restart or a rolling update: the API closes, flushes and gives the lease back (`runtime.close`).
    const gone = await holder()
    gone.stopped = true
    await gone.consumer.stop()
    await gone.trigger.flush()
    await releaseRebuildLease(gone.trigger)
    builds.length = 0
    await createEntry(admin(), NOTES, { data: { title: 'Twee' } })
    await settle()
    expect(builds).toEqual([['create note "Twee"']])
    expect(await holder()).not.toBe(gone)
  })
})
