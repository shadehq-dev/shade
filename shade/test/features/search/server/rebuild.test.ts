import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { setFeatureSwitch } from '../../../../kernel/features.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry } from '../../../../features/entries/server/collections.ts'
import { indexEntry, REBUILD_PAGE } from '../../../../features/search/server/index.ts'
import { rebuildSearchIndex, searchRebuildStatus } from '../../../../features/search/server/rebuild.ts'
import { runQueuedJobs } from '../../../../features/queue/server/queue.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Building the search index again from Settings (decision 0005 point 12.4): an admin queues a build of every collection
 * and follows how many entries it indexed until it is done. Postgres; skipped without SHADE_TEST_DATABASE_URL.
 */

describe.skipIf(!TEST_DATABASE_URL)('rebuilding the search index (decision 0005 point 12.4)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
    setFeatureSwitch([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    setFeatureSwitch([])
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => ({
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
  })
  const admin = () => context()
  const editor = () => context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' })

  it('queues a build of every collection, even one already indexed, and counts the entries it indexed until it is done', async () => {
    const ids: string[] = []
    for (let index = 0; index <= REBUILD_PAGE; index++) ids.push((await createEntry(admin(), POSTS, { data: { title: `Bericht ${index}`, slug: `bericht-${index}` } })).id)
    // Indexed already: the schedule would queue nothing, the button builds it all the same.
    for (const id of ids) await indexEntry(admin(), POSTS, id)
    await test.db.delete(tables.queueOutbox)
    expect(await searchRebuildStatus(admin())).toEqual({ rebuilding: false, indexed: 0 })

    expect(await rebuildSearchIndex(admin())).toEqual({ rebuilding: true, indexed: 0 })
    const queued = await test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'search.rebuild'))
    expect(queued.map(row => row.key)).toContain(`rebuild:${POSTS}`)
    // Asked again while it runs: the chains under way go on, none starts over.
    expect(await rebuildSearchIndex(admin())).toEqual({ rebuilding: true, indexed: 0 })
    expect(await test.db.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'search.rebuild'))).toHaveLength(queued.length)

    // The first page of each collection: the posts' first 20 entries, and the next page waiting.
    await runQueuedJobs(admin())
    const halfway = await searchRebuildStatus(admin())
    expect(halfway.rebuilding).toBe(true)
    expect(halfway.indexed).toBeGreaterThanOrEqual(REBUILD_PAGE)
    for (let round = 0; round < 10 && (await runQueuedJobs(admin())).length; round++);
    expect(await searchRebuildStatus(admin())).toEqual({ rebuilding: false, indexed: 0 })

    const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'search.rebuild'))
    expect(entry).toMatchObject({ targetType: 'search-index', summary: 'Rebuilt the search index' })
  })

  it('is for admins only', async () => {
    await expect(rebuildSearchIndex(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(searchRebuildStatus(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
