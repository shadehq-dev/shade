import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { roleGrants } from '../../../../kernel/permissions.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { PAGES, POSTS, createPage, deletePage, getPage, loadEntryProbe, publishPage, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { registerPublishPrecheck, unregisterPublishPrechecks } from '../../../../features/entries/server/publish-checks.ts'
import { localParts } from '../../../../kernel/time.ts'
import { createCustomRole } from '../../../../features/team/server/roles.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import { addToRelease, createRelease, deleteRelease, getRelease, listReleases, publishRelease, releaseOfItem, removeFromRelease, updateRelease } from '../../../../features/publishing/server/releases.ts'
import { createSchedule, listSchedules, runDueSchedules } from '../../../../features/publishing/server/schedules.ts'
import { contextBeforeQuery } from '../../../testing/interleave.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('releases', () => {
  let test: TestDatabase
  let rebuilds: string[]
  /** The events the changes wrote (decision 0051): what the plugins' hooks hear, as their aliases. */
  const eventNames = async () => (await test.db.select({ name: tables.events.name }).from(tables.events)).map(row => row.name)

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    rebuilds = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: (reason: string) => void rebuilds.push(reason), flush: async () => {} }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  /** The worker's rounds: the entries' events reach the rebuild (decision 0051), and paths' moves ask for theirs. */
  const settle = async () => {
    for (let round = 0; round < 6 && (await runQueuedJobs(system())).length; round++);
  }
  let eva: ServiceContext
  beforeEach(async () => {
    const user = await createTeamMember(system(), { email: 'eva@example.test', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    eva = context({ id: user.id, role: 'editor', name: 'Eva' })
  })
  const post = (title: string, slug: string) => createEntry(eva, POSTS, { data: { title, slug, date: '2026-12-01' } })

  it('publishes and unpublishes everything in it at once, with rebuilds after the commit and the events of its items', async () => {
    const sale = await createPage(eva, { title: 'Spring sale', slug: 'spring-sale' })
    const winter = await createPage(eva, { title: 'Winter sale', slug: 'winter-sale' })
    await publishPage(eva, winter.id, {})
    const news = await post('Spring is here', 'spring-is-here')
    await settle()
    rebuilds = []

    const release = await createRelease(eva, { name: 'Spring campaign', description: 'Goes live on 1 March' })
    await addToRelease(eva, release.id, { collection: PAGES, id: sale.id })
    await addToRelease(eva, release.id, { collection: PAGES, id: winter.id, action: 'unpublish' })
    const full = await addToRelease(eva, release.id, { collection: POSTS, id: news.id })
    expect(full.items.map(item => [item.title, item.action, item.status])).toEqual([
      ['Spring sale', 'publish', 'draft'],
      ['Winter sale', 'unpublish', 'published'],
      ['Spring is here', 'publish', 'draft']
    ])
    expect(await releaseOfItem(eva, { collection: PAGES, id: sale.id })).toMatchObject({ release: { id: release.id, name: 'Spring campaign' }, item: { action: 'publish' } })
    expect(rebuilds).toEqual([])

    const published = await publishRelease(eva, release.id, { note: 'Campaign start' })
    expect(published).toMatchObject({ status: 'published', publishedBy: { name: 'Eva' }, error: null })
    expect((await getPage(eva, sale.id)).status).toBe('published')
    expect((await getPage(eva, winter.id)).status).toBe('draft')
    expect((await getEntry(eva, POSTS, news.id)).meta.status).toBe('published')
    await settle()
    expect(rebuilds.length).toBeGreaterThan(0)
    expect(await eventNames()).toEqual(expect.arrayContaining(['entries.entry.published', 'entries.entry.unpublished']))
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.action)).toEqual(expect.arrayContaining(['releases.create', 'releases.add', 'releases.publish', 'collections.entry-probe-pages.publish', 'collections.entry-probe-posts.publish']))
    expect(audit.find(entry => entry.action === 'collections.entry-probe-pages.publish' && entry.targetId === sale.id)?.summary).toContain('Release "Spring campaign": Campaign start')

    // Published releases are a record: no more changes, and the items are free for a next release.
    await expect(publishRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(addToRelease(eva, release.id, { collection: PAGES, id: sale.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deleteRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await releaseOfItem(eva, { collection: PAGES, id: sale.id })).toBeNull()
  })

  it('publishes the version saved when an item was added; later edits wait (decision 0012)', async () => {
    const news = await post('Pinned', 'pinned')
    const release = await createRelease(eva, { name: 'Pinned', description: '' })
    const added = await addToRelease(eva, release.id, { collection: POSTS, id: news.id })
    expect(added.items[0]).toMatchObject({ versionId: news.meta.latestVersionId, hasNewerEdits: false })

    await saveEntry(eva, POSTS, news.id, { data: { title: 'Edited later' }, baseVersionId: news.meta.latestVersionId })
    expect((await getRelease(eva, release.id)).items[0]).toMatchObject({ hasNewerEdits: true })
    await publishRelease(eva, release.id)
    expect((await getEntry(eva, POSTS, news.id)).meta).toMatchObject({ status: 'published', publishedVersionId: news.meta.latestVersionId, hasUnpublishedChanges: true })
  })

  it('stops at a precheck that breaks (not a refusal) with its own error, before the transaction, never running it again inside (mess review 4d)', async () => {
    const news = await post('Checked', 'checked')
    const release = await createRelease(eva, { name: 'Checked' })
    await addToRelease(eva, release.id, { collection: POSTS, id: news.id })
    let runs = 0
    registerPublishPrecheck(POSTS, async () => {
      runs++
      throw new Error('The database is gone')
    })
    try {
      await expect(publishRelease(eva, release.id)).rejects.toThrow('The database is gone')
      expect(runs).toBe(1)
      expect((await getEntry(eva, POSTS, news.id)).meta.status).toBe('draft')
    } finally {
      unregisterPublishPrechecks(POSTS)
    }
  })

  it('publishes nothing when one item cannot go live, and says which and why', async () => {
    // May publish pages, not posts.
    await createCustomRole(system(), { key: 'page-publisher', name: 'Page publisher', grants: roleGrants({ actions: ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.update', 'collections.entry-probe-pages.publish', 'collections.entry-probe-posts.read', 'releases.read', 'releases.manage'] }) })
    const pia = await createTeamMember(system(), { email: 'pia@example.test', name: 'Pia', role: 'editor', customRole: 'page-publisher', password: 'a-long-enough-password' })
    const asPia = context({ id: pia.id, role: 'editor', name: 'Pia', customRole: 'page-publisher' })
    const page = await createPage(eva, { title: 'Opening', slug: 'opening' })
    const gone = await createPage(eva, { title: 'Gone soon', slug: 'gone-soon' })
    const news = await post('Opening news', 'opening-news')
    const release = await createRelease(asPia, { name: 'Opening' })
    await addToRelease(asPia, release.id, { collection: PAGES, id: page.id })
    const goneItem = (await addToRelease(asPia, release.id, { collection: PAGES, id: gone.id })).items[1]!
    const newsItem = (await addToRelease(asPia, release.id, { collection: POSTS, id: news.id })).items[2]!
    await deletePage(eva, gone.id)
    await settle()
    rebuilds = []
    const eventsBefore = (await eventNames()).length

    const error = await publishRelease(asPia, release.id).catch((cause: unknown) => cause)
    expect(error).toMatchObject({ code: 'VALIDATION', message: 'Nothing was published: some pages or entries cannot go live yet' })
    const issues = (error as { issues: { path: string, message: string }[] }).issues
    expect(issues.map(issue => issue.path).sort()).toEqual([goneItem.id, newsItem.id].sort())
    expect(issues.find(issue => issue.path === newsItem.id)?.message).toMatch(/^Opening news: .*collections\.entry-probe-posts\.publish/)

    expect((await getPage(eva, page.id)).status).toBe('draft')
    await settle()
    expect(rebuilds).toEqual([])
    // Nothing went live, so nothing was said: the items' events rolled back with them.
    expect((await eventNames()).slice(eventsBefore)).toEqual([])
    const after = await getRelease(asPia, release.id)
    expect(after).toMatchObject({ status: 'open' })
    expect(after.error).toContain('Opening news')
    expect(after.items.find(item => item.id === goneItem.id)?.status).toBe('missing')

    // Fixed: the deleted page out, the post published by someone who may. Then it goes.
    await removeFromRelease(asPia, release.id, goneItem.id)
    await removeFromRelease(asPia, release.id, newsItem.id)
    expect(await publishRelease(asPia, release.id)).toMatchObject({ status: 'published', error: null })
    expect((await getPage(eva, page.id)).status).toBe('published')
  })

  it('goes live at a set time through the scheduler, as the editor who scheduled it', async () => {
    const page = await createPage(eva, { title: 'Summer', slug: 'summer' })
    const release = await createRelease(eva, { name: 'Summer' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    const at = localParts(new Date(Date.now() + 10 * 60_000), 'Europe/Amsterdam')
    await expect(createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'unpublish', ...at })).rejects.toMatchObject({ code: 'VALIDATION' })
    const schedule = await createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'publish', ...at })
    expect((await listReleases(eva))[0]).toMatchObject({ id: release.id, scheduleId: schedule.id, scheduledAt: schedule.runAt, itemCount: 1 })

    await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))
    expect((await listSchedules(eva, { type: 'release', id: release.id }))[0]).toMatchObject({ status: 'done' })
    expect(await getRelease(eva, release.id)).toMatchObject({ status: 'published', publishedBy: { name: 'Eva' } })
    expect((await getPage(eva, page.id)).status).toBe('published')

    // A scheduled empty release fails visibly and stays open.
    const empty = await createRelease(eva, { name: 'Empty' })
    await createSchedule(eva, { target: { type: 'release', id: empty.id }, action: 'publish', ...at })
    await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))
    expect((await listSchedules(eva, { type: 'release', id: empty.id }))[0]).toMatchObject({ status: 'failed', error: 'Add a page or entry to the release first' })
    expect((await getRelease(eva, empty.id)).status).toBe('open')
  })

  /** `ctx` whose next transaction starts only after `change` ran: what another request committed meanwhile. */
  const meanwhile = (ctx: ServiceContext, change: () => Promise<unknown>): ServiceContext => {
    let done = false
    const db = Object.create(test.db, {
      transaction: { value: async (run: (tx: unknown) => Promise<unknown>, config?: unknown) => {
        if (!done) {
          done = true
          await change()
        }
        return test.db.transaction(run as never, config as never)
      } }
    }) as typeof test.db
    return Object.create(ctx, { db: { value: db } }) as ServiceContext
  }
  const publishedMeanwhile = (id: string) => () => test.db.update(tables.releases).set({ status: 'published', publishedAt: new Date() }).where(eq(tables.releases.id, id))

  it('never deletes, adds to or takes from a release published meanwhile (codebase review F5)', async () => {
    const page = await createPage(eva, { title: 'Later', slug: 'later' })
    const other = await createPage(eva, { title: 'Other', slug: 'other' })
    const release = await createRelease(eva, { name: 'Launch' })
    const added = await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    await expect(addToRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id, { collection: PAGES, id: other.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.db.update(tables.releases).set({ status: 'open', publishedAt: null }).where(eq(tables.releases.id, release.id))
    await expect(removeFromRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id, added.items[0]!.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.db.update(tables.releases).set({ status: 'open', publishedAt: null }).where(eq(tables.releases.id, release.id))
    await expect(deleteRelease(meanwhile(eva, publishedMeanwhile(release.id)), release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // The record of what went live together stays.
    expect(await getRelease(eva, release.id)).toMatchObject({ status: 'published', items: [{ entryId: page.id }] })
  })

  it('schedules no release published or deleted while it was being scheduled (concurrency pass)', async () => {
    const page = await createPage(eva, { title: 'Later', slug: 'later' })
    const release = await createRelease(eva, { name: 'Launch' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    const at = localParts(new Date(Date.now() + 10 * 60_000), 'Europe/Amsterdam')
    const target = { type: 'release', id: release.id } as const
    await expect(createSchedule(meanwhile(eva, publishedMeanwhile(release.id)), { target, action: 'publish', ...at })).rejects.toMatchObject({ code: 'CONFLICT' })
    await test.db.update(tables.releases).set({ status: 'open', publishedAt: null }).where(eq(tables.releases.id, release.id))
    await expect(createSchedule(meanwhile(eva, () => deleteRelease(eva, release.id)), { target, action: 'publish', ...at })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await test.db.select().from(tables.scheduledPublications)).toEqual([])
  })

  it('keeps a failed publish\'s error off a release another publish put live meanwhile (concurrency pass)', async () => {
    const gone = await createPage(eva, { title: 'Gone soon', slug: 'gone-soon' })
    const release = await createRelease(eva, { name: 'Launch' })
    await addToRelease(eva, release.id, { collection: PAGES, id: gone.id })
    await deletePage(eva, gone.id)
    // The publish fails on the deleted page; before its error is written, another publish of the release committed.
    const racing = contextBeforeQuery(eva, 'update', tables.releases, publishedMeanwhile(release.id))
    await expect(publishRelease(racing, release.id)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await getRelease(eva, release.id)).toMatchObject({ status: 'published', error: null })
  })

  it('keeps an item in one open release when two adds race (codebase review F5)', async () => {
    const page = await createPage(eva, { title: 'Race', slug: 'race' })
    const first = await createRelease(eva, { name: 'First' })
    const second = await createRelease(eva, { name: 'Second' })
    const racing = meanwhile(eva, () => test.db.insert(tables.releaseItems).values({ releaseId: first.id, collection: PAGES, entryId: page.id, action: 'unpublish' }))
    await expect(addToRelease(racing, second.id, { collection: PAGES, id: page.id, action: 'unpublish' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await getRelease(eva, second.id)).items).toEqual([])
    // An id that is no uuid finds nothing, as an unknown one: NOT_FOUND, never a database error.
    await expect(getRelease(eva, 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(removeFromRelease(eva, second.id, 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('marks the schedule of a release it publishes done, also one the scheduler had claimed (codebase review F5)', async () => {
    const page = await createPage(eva, { title: 'Claimed', slug: 'claimed' })
    const release = await createRelease(eva, { name: 'Claimed' })
    await addToRelease(eva, release.id, { collection: PAGES, id: page.id })
    const at = localParts(new Date(Date.now() + 10 * 60_000), 'Europe/Amsterdam')
    const schedule = await createSchedule(eva, { target: { type: 'release', id: release.id }, action: 'publish', ...at })
    // The scheduler claimed it and then stopped before it could record the outcome.
    await test.db.update(tables.scheduledPublications).set({ status: 'running', claimedAt: new Date() }).where(eq(tables.scheduledPublications.id, schedule.id))
    await publishRelease(eva, release.id)
    expect((await listSchedules(eva, { type: 'release', id: release.id }))[0]).toMatchObject({ status: 'done' })
  })

  it('keeps an item in one open release, and refuses the ai role', async () => {
    const page = await createPage(eva, { title: 'About', slug: 'about' })
    const first = await createRelease(eva, { name: 'First' })
    const second = await createRelease(eva, { name: 'Second' })
    await addToRelease(eva, first.id, { collection: PAGES, id: page.id })
    await expect(addToRelease(eva, second.id, { collection: PAGES, id: page.id })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Already in the release "First"' })
    await expect(addToRelease(eva, second.id, { collection: 'nonsense', id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(publishRelease(eva, second.id)).rejects.toMatchObject({ code: 'VALIDATION', message: 'Add a page or entry to the release first' })

    expect(await updateRelease(eva, first.id, { name: 'First, renamed' })).toMatchObject({ name: 'First, renamed' })
    const at = localParts(new Date(Date.now() + 10 * 60_000), 'Europe/Amsterdam')
    const schedule = await createSchedule(eva, { target: { type: 'release', id: first.id }, action: 'publish', ...at })
    await deleteRelease(eva, first.id)
    expect((await listSchedules(eva, { type: 'release', id: first.id })).find(item => item.id === schedule.id)).toMatchObject({ status: 'canceled', error: 'The release was deleted' })
    expect(await releaseOfItem(eva, { collection: PAGES, id: page.id })).toBeNull()
    await expect(getRelease(eva, first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const bot = context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' })
    await expect(listReleases(bot)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createRelease(bot, { name: 'By AI' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
