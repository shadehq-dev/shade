// Every feature's manifest part, as the API loads them (the rebuild target among them).
import '../../../../exports/manifest-parts.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination, type MemoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { RebuildTrigger } from '../../../../kernel/ports.ts'
import { REBUILD_LEASE } from '../../../../kernel/rebuild-lease.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { QueueConsumer } from '../../../../kernel/queue/consumer.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { createRebuildTrigger } from '../../../../features/content-delivery/server/rebuild-trigger.ts'
import { consumedQueues, relayOutbox, settleJob } from '../../../../features/queue/server/index.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { loadEntryProbe, NOTES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { testContext } from '../../../testing/context.ts'

/*
 * Two worker containers (`--scale worker=2`, decision 0004) share one Redis: the rebuild subscriber's deliveries are
 * jobs on one stream, each claimed by one worker's consumer, and each worker has a rebuild trigger of its own. The
 * rebuild lease (`kernel/rebuild-lease.ts`) sends them all to the trigger of the worker that holds it.
 */

const builds: string[][] = []
const counter = definePlugin({
  name: 'builds-probe',
  version: '0.1.0',
  description: 'Test only: counts the builds',
  uses: ['rebuild.request'],
  capabilities: { rebuild: {} },
  rebuild: async (_ctx, { reasons }) => void builds.push([...reasons])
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
    await loadEntryProbe(test.db, { plugins: [counter] })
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
    await test.drop()
  })
  /** The admin's request: it writes the change and its event, with no rebuild of its own. */
  const admin = (): ServiceContext => testContext(test.db)
  /**
   * The relay sends the deliveries to Redis and the worker with the lease claims them, until every rebuild delivery is
   * done; then each trigger's burst is built.
   */
  const settle = async () => {
    await relayOutbox(test.db, ports.queue)
    for (let round = 0; round < 100; round++) {
      if (!(await test.db.select().from(tables.queueOutbox).where(and(eq(tables.queueOutbox.queue, REBUILD_QUEUE), isNull(tables.queueOutbox.finishedAt)))).length) break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await Promise.all(workers.map(worker => worker.trigger.flush()))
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

  it('builds on the other worker once the holder is gone', async () => {
    await createEntry(admin(), NOTES, { data: { title: 'Een' } })
    await settle()
    const holder = (await ports.leases.holderOf(REBUILD_LEASE))?.holder
    expect(holder).toMatch(/^w[12]$/)
    // The holder stops answering and its lease runs out (here: Redis forgets it).
    const gone = workers[holder === 'w1' ? 0 : 1]!
    gone.stopped = true
    await gone.consumer.stop()
    ports.restart()
    builds.length = 0
    await createEntry(admin(), NOTES, { data: { title: 'Twee' } })
    await settle()
    expect(builds).toEqual([['create note "Twee"']])
    expect((await ports.leases.holderOf(REBUILD_LEASE))?.holder).toBe(holder === 'w1' ? 'w2' : 'w1')
  })
})
