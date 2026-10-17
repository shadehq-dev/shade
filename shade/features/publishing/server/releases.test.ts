import '../../../blocks'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createEntry, getEntry, saveEntry } from '../../entries/server/collections'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createPage, deletePage, getPage, publishPage } from '../../pages/server/pages'
import { localParts } from '../../scheduling/server/time'
import { createCustomRole } from '../../users/server/roles'
import { createUser } from '../../users/server/users'
import { addToRelease, createRelease, deleteRelease, getRelease, listReleases, publishRelease, releaseOfItem, removeFromRelease, updateRelease } from './releases'
import { createSchedule, listSchedules, runDueSchedules } from './schedules'

describe.skipIf(!TEST_DATABASE_URL)('releases', () => {
  let test: TestDatabase
  let deploys: string[]
  let hooks: string[]

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    deploys = []
    hooks = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: (reason: string) => void deploys.push(reason), flush: async () => {} },
    hooks: { run: async (_ctx, name) => void hooks.push(name) }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  let eva: ServiceContext
  beforeEach(async () => {
    const user = await createUser(system(), { email: 'eva@example.test', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    eva = context({ id: user.id, role: 'editor', name: 'Eva' })
  })
  const post = (title: string, slug: string) => createEntry(eva, 'posts', { data: { title, slug, date: '2026-12-01' } })

  it('publishes and unpublishes everything in it at once, with deploys and hooks after the commit', async () => {
    const sale = await createPage(eva, { title: 'Spring sale', slug: 'spring-sale' })
    const winter = await createPage(eva, { title: 'Winter sale', slug: 'winter-sale' })
    await publishPage(eva, winter.id, {})
    const news = await post('Spring is here', 'spring-is-here')
    deploys = []
    hooks = []

    const release = await createRelease(eva, { name: 'Spring campaign', description: 'Goes live on 1 March' })
    await addToRelease(eva, release.id, { collection: 'pages', id: sale.id })
    await addToRelease(eva, release.id, { collection: 'pages', id: winter.id, action: 'unpublish' })
    const full = await addToRelease(eva, release.id, { collection: 'posts', id: news.id })
    expect(full.items.map(item => [item.title, item.action, item.status])).toEqual([
      ['Spring sale', 'publish', 'draft'],
      ['Winter sale', 'unpublish', 'published'],
      ['Spring is here', 'publish', 'draft']
    ])
    expect(await releaseOfItem(eva, { collection: 'pages', id: sale.id })).toMatchObject({ release: { id: release.id, name: 'Spring campaign' }, item: { action: 'publish' } })
    expect(deploys).toEqual([])

    const published = await publishRelease(eva, release.id, { note: 'Campaign start' })
    expect(published).toMatchObject({ status: 'published', publishedBy: { name: 'Eva' }, error: null })
    expect((await getPage(eva, sale.id)).status).toBe('published')
    expect((await getPage(eva, winter.id)).status).toBe('draft')
    expect((await getEntry(eva, 'posts', news.id)).meta.status).toBe('published')
    expect(deploys.length).toBeGreaterThan(0)
    expect(hooks).toEqual(expect.arrayContaining(['onPublish', 'onUnpublish', 'onEntryPublish']))
    const audit = await test.db.select().from(tables.auditLog)
    expect(audit.map(entry => entry.action)).toEqual(expect.arrayContaining(['releases.create', 'releases.add', 'releases.publish', 'collections.pages.publish', 'collections.posts.publish']))
    expect(audit.find(entry => entry.action === 'collections.pages.publish' && entry.targetId === sale.id)?.summary).toContain('Release "Spring campaign": Campaign start')

    // Published releases are a record: no more changes, and the items are free for a next release.
    await expect(publishRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(addToRelease(eva, release.id, { collection: 'pages', id: sale.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deleteRelease(eva, release.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await releaseOfItem(eva, { collection: 'pages', id: sale.id })).toBeNull()
  })

  it('publishes the version saved when an item was added; later edits wait (decision 0038, amended)', async () => {
    const news = await post('Pinned', 'pinned')
    const release = await createRelease(eva, { name: 'Pinned', description: '' })
    const added = await addToRelease(eva, release.id, { collection: 'posts', id: news.id })
    expect(added.items[0]).toMatchObject({ versionId: news.meta.latestVersionId, hasNewerEdits: false })

    await saveEntry(eva, 'posts', news.id, { data: { title: 'Edited later' }, baseVersionId: news.meta.latestVersionId })
    expect((await getRelease(eva, release.id)).items[0]).toMatchObject({ hasNewerEdits: true })
    await publishRelease(eva, release.id)
    expect((await getEntry(eva, 'posts', news.id)).meta).toMatchObject({ status: 'published', publishedVersionId: news.meta.latestVersionId, hasUnpublishedChanges: true })
  })

  it('publishes nothing when one item cannot go live, and says which and why', async () => {
    // May publish pages, not posts.
    await createCustomRole(system(), { key: 'page-publisher', name: 'Page publisher', actions: ['site.read', 'collections.pages.read', 'collections.pages.create', 'collections.pages.update', 'collections.pages.publish', 'collections.posts.read', 'releases.read', 'releases.manage'] })
    const pia = await createUser(system(), { email: 'pia@example.test', name: 'Pia', role: 'editor', customRole: 'page-publisher', password: 'a-long-enough-password' })
    const asPia = context({ id: pia.id, role: 'editor', name: 'Pia', customRole: 'page-publisher' })
    const page = await createPage(eva, { title: 'Opening', slug: 'opening' })
    const gone = await createPage(eva, { title: 'Gone soon', slug: 'gone-soon' })
    const news = await post('Opening news', 'opening-news')
    const release = await createRelease(asPia, { name: 'Opening' })
    await addToRelease(asPia, release.id, { collection: 'pages', id: page.id })
    const goneItem = (await addToRelease(asPia, release.id, { collection: 'pages', id: gone.id })).items[1]!
    const newsItem = (await addToRelease(asPia, release.id, { collection: 'posts', id: news.id })).items[2]!
    await deletePage(eva, gone.id)
    deploys = []
    hooks = []

    const error = await publishRelease(asPia, release.id).catch((cause: unknown) => cause)
    expect(error).toMatchObject({ code: 'VALIDATION', message: 'Nothing was published: some pages or entries cannot go live yet' })
    const issues = (error as { issues: { path: string, message: string }[] }).issues
    expect(issues.map(issue => issue.path).sort()).toEqual([goneItem.id, newsItem.id].sort())
    expect(issues.find(issue => issue.path === newsItem.id)?.message).toMatch(/^Opening news: .*collections\.posts\.publish/)

    expect((await getPage(eva, page.id)).status).toBe('draft')
    expect(deploys).toEqual([])
    expect(hooks).toEqual([])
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
    await addToRelease(eva, release.id, { collection: 'pages', id: page.id })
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

  it('keeps an item in one open release, and refuses the ai role', async () => {
    const page = await createPage(eva, { title: 'About', slug: 'about' })
    const first = await createRelease(eva, { name: 'First' })
    const second = await createRelease(eva, { name: 'Second' })
    await addToRelease(eva, first.id, { collection: 'pages', id: page.id })
    await expect(addToRelease(eva, second.id, { collection: 'pages', id: page.id })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Already in the release "First"' })
    await expect(addToRelease(eva, second.id, { collection: 'nonsense', id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(publishRelease(eva, second.id)).rejects.toMatchObject({ code: 'VALIDATION', message: 'Add a page or entry to the release first' })

    expect(await updateRelease(eva, first.id, { name: 'First, renamed' })).toMatchObject({ name: 'First, renamed' })
    const at = localParts(new Date(Date.now() + 10 * 60_000), 'Europe/Amsterdam')
    const schedule = await createSchedule(eva, { target: { type: 'release', id: first.id }, action: 'publish', ...at })
    await deleteRelease(eva, first.id)
    expect((await listSchedules(eva, { type: 'release', id: first.id })).find(item => item.id === schedule.id)).toMatchObject({ status: 'canceled', error: 'The release was deleted' })
    expect(await releaseOfItem(eva, { collection: 'pages', id: page.id })).toBeNull()
    await expect(getRelease(eva, first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const bot = context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' })
    await expect(listReleases(bot)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createRelease(bot, { name: 'By AI' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
