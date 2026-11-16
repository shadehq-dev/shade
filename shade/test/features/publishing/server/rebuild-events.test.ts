// Every feature's manifest part, as the API loads them (the rebuild target among them).
import '../../../../exports/manifest-parts.ts'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import type { RebuildTrigger } from '../../../../kernel/ports.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, deleteEntry, getEntry, publishEntry, saveEntry, unpublishEntry } from '../../../../features/entries/server/collections.ts'
import { createRebuildTrigger } from '../../../../features/publishing/server/rebuild-trigger.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { loadEntryProbe, NOTES, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * The rebuild as a durable subscriber (decision 0051 point 6): the entries' changes ask for it on the worker, and a
 * publish of a collection with addresses only after the path moves, whose deliveries (the website's redirects) the
 * trigger waits for: a site never builds without the redirects of the publish that rebuilt it.
 */

/** What the redirects listener wrote, and what the build saw of it. */
const redirects: string[] = []
const builds: { reasons: string[], redirectsSeen: string[] }[] = []
const listener = definePlugin({
  name: 'redirects-probe',
  version: '0.1.0',
  description: 'Test only: writes redirects for moves, and builds',
  uses: ['rebuild.request'],
  capabilities: { rebuild: {} },
  hooks: { onAddressesMoved: async (_ctx, { moves }) => void redirects.push(...moves.filter(move => move.from).map(move => `${move.from} → ${move.to}`)) },
  rebuild: async (_ctx, { reasons }) => void builds.push({ reasons: [...reasons], redirectsSeen: [...redirects] })
})

describe.skipIf(!TEST_DATABASE_URL)('the rebuild as a subscriber (decision 0051)', () => {
  let test: TestDatabase
  let trigger: RebuildTrigger
  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    redirects.length = 0
    builds.length = 0
    await loadEntryProbe(test.db, { plugins: [listener] })
    trigger = createRebuildTrigger({ db: test.db, debounceMs: 1, maxWaitMs: 5_000, pendingPollMs: 10 })
  })
  afterEach(async () => {
    await test.drop()
  })
  const context = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: trigger,
    hooks: noopHooks
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 100))

  it('builds a publish with addresses only once its moves\' redirects are written', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(context(), PAGES, page.id, {})
    await runQueuedJobs(context())
    await settle()
    await trigger.flush()
    builds.length = 0
    const current = { title: 'Over ons', slug: 'wie-we-zijn' }
    await saveEntry(context(), PAGES, page.id, { data: current, baseVersionId: (await getEntry(context(), PAGES, page.id)).meta.latestVersionId })
    await publishEntry(context(), PAGES, page.id, {})
    // Nothing in the request: the worker asks.
    await settle()
    expect(builds).toEqual([])

    // The path moves run: they follow the addresses and ask for the rebuild, and the moves' delivery is written.
    await runQueuedJobs(context())
    await settle()
    // The build waits for the redirects.
    expect(builds).toEqual([])
    await runQueuedJobs(context())
    await trigger.flush()
    expect(builds).toEqual([{ reasons: ['publish page "Over ons"'], redirectsSeen: ['/over-ons → /wie-we-zijn'] }])
  })

  it('asks on the worker for unpublishing, deleting what was live and saving a collection without drafts', async () => {
    const page = await createEntry(context(), PAGES, { data: { title: 'Prijzen', slug: 'prijzen' } })
    await publishEntry(context(), PAGES, page.id, {})
    await runQueuedJobs(context())
    await trigger.flush()
    builds.length = 0
    await unpublishEntry(context(), PAGES, page.id)
    await deleteEntry(context(), PAGES, page.id)
    await runQueuedJobs(context())
    await trigger.flush()
    // Deleted after it was taken off: it was not live, so only the unpublish rebuilds.
    expect(builds.flatMap(build => build.reasons)).toEqual(['unpublish page "Prijzen"'])

    // Without drafts a save is live at once.
    builds.length = 0
    const note = await createEntry(context(), NOTES, { data: { title: 'Open' } })
    await saveEntry(context(), NOTES, note.id, { data: { title: 'Open dag' }, baseVersionId: null })
    await runQueuedJobs(context())
    await trigger.flush()
    expect(builds.flatMap(build => build.reasons).sort()).toEqual(['create note "Open"', 'update note "Open dag"'])
  })
})
