// Every feature's manifest part, as the API loads them (the rebuild target among them).
import '../../../../exports/manifest-parts.ts'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination, type MemoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { RebuildTrigger } from '../../../../kernel/ports.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { QueueConsumer } from '../../../../kernel/queue/consumer.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { createRebuildTrigger } from '../../../../features/content-delivery/server/rebuild-trigger.ts'
import { consumedQueues, relayOutbox, settleJob } from '../../../../features/queue/server/index.ts'
import { loadEntryProbe, NOTES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { testContext } from '../../../testing/context.ts'

/*
 * Two worker containers (`--scale worker=2`, decision 0004) share one Redis: the rebuild subscriber's deliveries are
 * jobs on one stream, each claimed by one worker's consumer, and each worker has a rebuild trigger of its own.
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
  let workers: { trigger: RebuildTrigger, consumer: QueueConsumer }[]
  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    builds.length = 0
    await loadEntryProbe(test.db, { plugins: [counter] })
    ports = memoryCoordination()
    workers = ['w1', 'w2'].map((name) => {
      const trigger = createRebuildTrigger({ db: test.db, debounceMs: 50, maxWaitMs: 5_000, pendingPollMs: 10 })
      const consumer = new QueueConsumer({ queue: ports.queue, consumer: name, pollMs: 10, onSettled: job => settleJob(test.db, job), onError: () => {} })
      // One job at a time each, so a burst is shared out between the two.
      consumer.start(consumedQueues(() => testContext(test.db, { rebuild: trigger })).filter(queue => queue.name === REBUILD_QUEUE).map(queue => ({ ...queue, concurrency: 1 })))
      return { trigger, consumer }
    })
  })
  afterEach(async () => {
    await Promise.all(workers.map(worker => worker.consumer.stop()))
    await test.drop()
  })
  /** The admin's request: it writes the change and its event, with no rebuild of its own. */
  const admin = (): ServiceContext => testContext(test.db)
  /** The relay sends the deliveries to Redis, both workers claim, and each trigger's quiet period runs out. */
  const settle = async () => {
    await relayOutbox(test.db, ports.queue)
    await new Promise(resolve => setTimeout(resolve, 300))
    await Promise.all(workers.map(worker => worker.trigger.flush()))
  }

  it('builds once for one change', async () => {
    await createEntry(admin(), NOTES, { data: { title: 'Open dag' } })
    await settle()
    expect(builds).toEqual([['create note "Open dag"']])
  })

  it('builds once for each worker that took part of a burst', async () => {
    for (const title of ['Een', 'Twee', 'Drie', 'Vier']) await createEntry(admin(), NOTES, { data: { title } })
    await settle()
    expect(builds.flat().sort()).toEqual(['create note "Drie"', 'create note "Een"', 'create note "Twee"', 'create note "Vier"'])
    expect(builds).toHaveLength(2)
  })
})
