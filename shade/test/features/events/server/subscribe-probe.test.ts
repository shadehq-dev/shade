import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { createEntry, deleteEntry, publishEntry, unpublishEntry } from '../../../../features/entries/server/collections.ts'
import { pluginKv } from '../../../../features/kv/server/index.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { testContext } from '../../../testing/context.ts'
import probe from '../../../testing/fixtures/plugins/subscribe-probe/plugin.ts'

/* The `subscribe-probe` fixture (decision 0002 point 2): a plugin hearing core's events through the public SDK. */

describe('subscribe-probe: a plugin that hears the entries', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db, { plugins: [probe] })
  })
  afterAll(async () => {
    resetEntryProbe()
    await test.drop()
  })
  const context = (): ServiceContext => testContext(test.db)
  const indexed = (id: string) => pluginKv(asPlugin(context(), 'subscribe-probe')).get(`indexed:${id}`)

  it('indexes a published entry on the worker, as itself, and takes a deleted one out', async () => {
    const post = await createEntry(context(), POSTS, { data: { title: 'Open dag', slug: 'open-dag' } })
    await publishEntry(context(), POSTS, post.id, {})
    expect(await indexed(post.id)).toBeNull()
    await runQueuedJobs(context())
    expect(await indexed(post.id)).toEqual({ by: 'subscribe-probe' })
    await unpublishEntry(context(), POSTS, post.id)
    await deleteEntry(context(), POSTS, post.id)
    await runQueuedJobs(context())
    expect(await indexed(post.id)).toBeNull()
  })
})
