import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { setModuleSwitch } from '../../../../../kernel/module-switch.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { indexEntry, REBUILD_PAGE } from '../../../../../modules/search/search/server/index.ts'
import { rebuildSearchIndex, searchRebuildStatus } from '../../../../../modules/search/search/server/rebuild.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { loadEntryProbe, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Building the search index again from Settings (decision 0008 point 12.4): an admin queues a build of every collection
 * and follows how many entries it indexed until it is done. Postgres.
 */

describe('rebuilding the search index (decision 0008 point 12.4)', () => {
  let test: TestDatabase

  afterAll(() => {
    resetEntryProbe()
    setModuleSwitch([])
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test)
    setModuleSwitch([])
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor'] = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }): ServiceContext => testContext(test.db, {
    actor
  })
  const admin = () => context()
  const editor = () => context({ id: SYSTEM_ACTOR_ID, role: 'editor', name: 'Eva' })

  it('queues a build of every collection, even one already indexed, and counts the entries it indexed until it is done', async () => {
    const ids: string[] = []
    for (let index = 0; index <= REBUILD_PAGE; index++) ids.push((await createEntry(admin(), POSTS, { data: { title: `Bericht ${index}`, slug: `bericht-${index}` } })).id)
    // Indexed already: the schedule would queue nothing, the button builds it all the same.
    for (const id of ids) await indexEntry(admin(), POSTS, id)
    await test.owner.delete(tables.queueOutbox)
    expect(await searchRebuildStatus(admin())).toEqual({ rebuilding: false, indexed: 0 })

    expect(await rebuildSearchIndex(admin())).toEqual({ rebuilding: true, indexed: 0 })
    const queued = await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'search.rebuild'))
    expect(queued.map(row => row.key)).toContain(`rebuild:${POSTS}`)
    // Asked again while it runs: the chains under way go on, none starts over.
    expect(await rebuildSearchIndex(admin())).toEqual({ rebuilding: true, indexed: 0 })
    expect(await test.owner.select().from(tables.queueOutbox).where(eq(tables.queueOutbox.queue, 'search.rebuild'))).toHaveLength(queued.length)

    // The first page of each collection: the posts' first 20 entries, and the next page waiting.
    await runQueuedJobs(admin())
    const halfway = await searchRebuildStatus(admin())
    expect(halfway.rebuilding).toBe(true)
    expect(halfway.indexed).toBeGreaterThanOrEqual(REBUILD_PAGE)
    for (let round = 0; round < 10 && (await runQueuedJobs(admin())).length; round++);
    expect(await searchRebuildStatus(admin())).toEqual({ rebuilding: false, indexed: 0 })

    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'search.rebuild'))
    expect(entry).toMatchObject({ targetType: 'search-index', summary: 'Rebuilt the search index' })
  })

  it('is for admins only', async () => {
    await expect(rebuildSearchIndex(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(searchRebuildStatus(editor())).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
