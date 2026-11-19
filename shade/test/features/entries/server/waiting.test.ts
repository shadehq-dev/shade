import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { PAGES, POSTS, loadEntryProbe, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import type { SaveCheck } from '../../../../features/entries/server/save-checks.ts'
import { localParts } from '../../../../kernel/time.ts'
import { addToRelease, createRelease, publishRelease } from '../../../../features/publishing/server/releases.ts'
import { approveReview, sendBackReview, submitForReview } from '../../../../features/publishing/server/reviews.ts'
import { cancelSchedule, createSchedule } from '../../../../features/publishing/server/scheduled-publications.ts'
import { versionsAwaitingPublish } from '../../../../features/entries/server/waiting.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * The versions waiting to be published (decision 0013; the SDK's `versionsAwaitingPublish`): what a plugin keeps beside
 * an entry's versions (the website's local styles of its nodes) stays while one of them has it. Every owner's, a union:
 * core's publishing (its releases, schedules and reviews) and each plugin's `keptVersions` (E4 point 2).
 */
describe('versions waiting to be published', () => {
  let test: TestDatabase

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const later = localParts(new Date(Date.now() + 7 * 24 * 3_600_000), 'Europe/Amsterdam')

  it('names the versions an open release, a pending schedule and a pending review hold, and none once they are done', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Spring', slug: 'spring' } })
    const v1 = page.meta.latestVersionId!
    const waiting = () => versionsAwaitingPublish(test.db, PAGES, page.id)
    expect(await waiting()).toEqual([])

    // A release keeps V1; a later save makes V2, which a schedule keeps; V3 goes to review.
    const release = await createRelease(admin(), { name: 'Spring' })
    await addToRelease(admin(), release.id, { collection: PAGES, id: page.id })
    const v2 = await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Spring 2' }, baseVersionId: v1 })
    const schedule = await createSchedule(admin(), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...later })
    const v3 = await saveEntry(admin(), PAGES, page.id, { data: { ...v2.data, title: 'Spring 3' }, baseVersionId: v2.meta.latestVersionId })
    const review = await submitForReview(admin(), { collection: PAGES, id: page.id })
    expect(await waiting()).toEqual([v1, v2.meta.latestVersionId!, v3.meta.latestVersionId!].sort())
    // Only this entry's: another collection, or another entry, holds none of them.
    expect(await versionsAwaitingPublish(test.db, POSTS, page.id)).toEqual([])
    expect(await versionsAwaitingPublish(test.db, PAGES, '00000000-0000-4000-8000-000000000000')).toEqual([])

    // A review sent back, a schedule canceled, a release published: none waits any more.
    await sendBackReview(admin(), review.id, { comment: 'Not yet' })
    await cancelSchedule(admin(), schedule.id)
    await publishRelease(admin(), release.id)
    expect(await waiting()).toEqual([])

    // A review approved (it publishes) holds nothing after.
    const current = await getEntry(admin(), PAGES, page.id)
    const v4 = await saveEntry(admin(), PAGES, page.id, { data: { ...current.data, title: 'Spring 4' }, baseVersionId: current.meta.latestVersionId })
    const again = await submitForReview(admin(), { collection: PAGES, id: page.id })
    expect(await waiting()).toEqual([v4.meta.latestVersionId!])
    await approveReview(admin(), again.id)
    expect(await waiting()).toEqual([])
  })

  it('never keeps a version a save is replacing: a release, a schedule or a review waits for the save, then refuses with CONFLICT', async () => {
    // A save that holds the entry's row (FOR UPDATE, in its transaction) until the test lets it go.
    let gate: { begun: () => void, open: Promise<void> } | null = null
    const holding: SaveCheck = async () => {
      if (gate) {
        gate.begun()
        await gate.open
      }
      return []
    }
    await loadEntryProbe(test.db, { extend: { saveChecks: { [PAGES]: holding } } })
    /** Whether a statement of another connection waits for a lock. */
    const waitingForLock = async () => {
      for (let tries = 0; tries < 100; tries++) {
        const [row] = await test.db.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)
        if (row!.waiting > 0) return 'waiting'
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      return 'not waiting'
    }
    const page = await createEntry(admin(), PAGES, { data: { title: 'Winter', slug: 'winter' } })
    const holders = {
      release: async () => addToRelease(admin(), (await createRelease(admin(), { name: 'Winter' })).id, { collection: PAGES, id: page.id }),
      schedule: async () => createSchedule(admin(), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...later }),
      review: async () => submitForReview(admin(), { collection: PAGES, id: page.id })
    }
    for (const [name, hold] of Object.entries(holders)) {
      const before = await getEntry(admin(), PAGES, page.id)
      let open!: () => void
      const begun = new Promise<void>((resolve) => {
        gate = { begun: resolve, open: new Promise<void>((go) => {
          open = go
        }) }
      })
      const saving = saveEntry(admin(), PAGES, page.id, { data: { ...before.data, title: `Winter (${name})` }, baseVersionId: before.meta.latestVersionId })
      await begun
      // It reads the version the save is replacing, then waits for the save's row lock.
      const kept = hold().then(() => 'kept', (error: { code?: string }) => error.code)
      expect([name, await Promise.race([kept, waitingForLock()])]).toEqual([name, 'waiting'])
      gate = null
      open()
      await saving
      expect([name, await kept]).toEqual([name, 'CONFLICT'])
      expect(await versionsAwaitingPublish(test.db, PAGES, page.id)).toEqual([])
    }
  })

  it('adds what a plugin waits to publish, for as long as the plugin is loaded', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Summer', slug: 'summer' } })
    const v1 = page.meta.latestVersionId!
    const release = await createRelease(admin(), { name: 'Summer' })
    await addToRelease(admin(), release.id, { collection: PAGES, id: page.id })
    const v2 = (await saveEntry(admin(), PAGES, page.id, { data: { ...page.data, title: 'Summer 2' }, baseVersionId: v1 })).meta.latestVersionId!
    // The plugin waits for V2 (in capitals, as some column might keep it) and for V1 too: each once.
    await loadEntryProbe(test.db, { extend: { keptVersions: (_db, collection, entryId) => sql`select lower(v) from (values (${v2.toUpperCase()}), (${v1})) as kept(v) where ${collection} = ${PAGES} and ${entryId ?? page.id} = ${page.id}` } })
    expect(await versionsAwaitingPublish(test.db, PAGES, page.id)).toEqual([v1, v2].sort())
    expect(await versionsAwaitingPublish(test.db, POSTS, page.id)).toEqual([])
    // Loaded again without it: only the release's.
    await loadEntryProbe(test.db)
    expect(await versionsAwaitingPublish(test.db, PAGES, page.id)).toEqual([v1])
  })

  it('leaves out unpublishing: a release item or a schedule that takes the entry off keeps no version', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Autumn', slug: 'autumn' } })
    const release = await createRelease(admin(), { name: 'Autumn' })
    await addToRelease(admin(), release.id, { collection: PAGES, id: page.id, action: 'unpublish' })
    await createSchedule(admin(), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'unpublish', ...later })
    expect(await versionsAwaitingPublish(test.db, PAGES, page.id)).toEqual([])
  })
})
