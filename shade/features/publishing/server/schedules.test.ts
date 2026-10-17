import '../../../blocks'
import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createEntry, getEntry, publishEntry, saveEntry } from '../../entries/server/collections'
import { builtinCollections, clearCollections, registerCollections } from '../../entries/shared'
import { createPage, deletePage, getPage } from '../../pages/server/pages'
import { localParts } from '../../scheduling/server/time'
import { createCustomRole, updateCustomRole } from '../../users/server/roles'
import { createUser, updateUser } from '../../users/server/users'
import type { User } from '../../users/shared/auth'
import { cancelSchedule, createSchedule, listSchedules, listUpcomingSchedules, runDueSchedules } from './schedules'

describe.skipIf(!TEST_DATABASE_URL)('scheduled publishing', () => {
  let test: TestDatabase
  let deploys: string[]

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
    hooks: { run: async () => {} }
  })
  const system = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  const as = (user: User) => context({ id: user.id, role: user.role, name: user.name })
  const editor = () => createUser(system(), { email: `editor-${Math.random()}@example.test`, name: 'Eva', role: 'editor', password: 'a-long-enough-password' })

  /** A moment in the site's time zone (Europe/Amsterdam), `minutes` from now. */
  const inMinutes = (minutes: number) => localParts(new Date(Date.now() + minutes * 60_000), 'Europe/Amsterdam')

  it('publishes a page at its time, as the editor who scheduled it, and the site rebuilds', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Winter sale', slug: 'winter-sale' })
    const at = inMinutes(10)
    const schedule = await createSchedule(as(eva), { target: { type: 'entry', collection: 'pages', id: page.id }, action: 'publish', ...at })
    expect(schedule).toMatchObject({ status: 'pending', action: 'publish', timeZone: 'Europe/Amsterdam', createdBy: { id: eva.id, name: 'Eva' } })
    expect(localParts(new Date(schedule.runAt), 'Europe/Amsterdam')).toEqual(at)

    // Not yet due.
    expect(await runDueSchedules(system())).toBe(0)
    expect((await getPage(as(eva), page.id)).status).toBe('draft')

    expect(await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))).toBe(1)
    expect((await getPage(as(eva), page.id)).status).toBe('published')
    expect(deploys).toEqual(['publish page "Winter sale"'])
    const [done] = await listSchedules(as(eva), { type: 'entry', collection: 'pages', id: page.id })
    expect(done).toMatchObject({ status: 'done', error: null })
    // Audited as Eva's publish, run by the job.
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'collections.pages.publish'))
    expect(audit[0]).toMatchObject({ actorId: eva.id, via: 'cli' })
    expect(audit[0]!.summary).toContain('Scheduled')
  })

  it('publishes the version saved when it was scheduled; later edits wait (decision 0035, amended)', async () => {
    const eva = await editor()
    const post = await createEntry(as(eva), 'posts', { data: { title: 'Scheduled', slug: 'scheduled', date: '2026-12-01' } })
    const scheduled = await createSchedule(as(eva), { target: { type: 'entry', collection: 'posts', id: post.id }, action: 'publish', ...inMinutes(10) })
    expect(scheduled.versionId).toBe(post.meta.latestVersionId)
    const target = { type: 'entry', collection: 'posts', id: post.id } as const
    expect((await listSchedules(system(), target))[0]).toMatchObject({ hasNewerEdits: false })

    // Edited after scheduling: the schedule says so, and those edits do not go live with it.
    await saveEntry(system(), 'posts', post.id, { data: { title: 'Edited later' }, baseVersionId: post.meta.latestVersionId })
    expect((await listSchedules(system(), target))[0]).toMatchObject({ hasNewerEdits: true })
    await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))
    const live = await getEntry(system(), 'posts', post.id)
    expect(live.meta).toMatchObject({ status: 'published', publishedVersionId: post.meta.latestVersionId, hasUnpublishedChanges: true })

    // Nothing saved yet: nothing to schedule. An older schedule without a version publishes the latest.
    await test.db.update(tables.scheduledPublications).set({ versionId: null })
    expect((await listSchedules(system(), target))[0]).toMatchObject({ versionId: null, hasNewerEdits: false })
  })

  it('moves a page’s schedule saved before onto the pages collection (migration 0005, cleanup step 4)', async () => {
    const page = await createPage(system(), { title: 'Oud schema', slug: 'oud-schema' })
    await test.db.insert(tables.scheduledPublications).values({ targetType: 'page', collection: '', targetId: page.id, action: 'publish', runAt: new Date(Date.now() + 60 * 60_000) })
    await test.db.execute(sql.raw(readFileSync(new URL('../../../platform/db/migrations/0005_schedules_target_page_entries.sql', import.meta.url), 'utf8')))
    expect((await listSchedules(system(), { type: 'entry', collection: 'pages', id: page.id }))[0]).toMatchObject({ target: { type: 'entry', collection: 'pages', id: page.id }, status: 'pending' })
  })

  it('unpublishes an entry at its time, and keeps one pending schedule per action', async () => {
    const eva = await editor()
    const post = await createEntry(as(eva), 'posts', { data: { title: 'Holiday hours', slug: 'holiday-hours', date: '2026-12-20' } })
    const first = await createSchedule(as(eva), { target: { type: 'entry', collection: 'posts', id: post.id }, action: 'unpublish', ...inMinutes(30) })
    const second = await createSchedule(as(eva), { target: { type: 'entry', collection: 'posts', id: post.id }, action: 'unpublish', ...inMinutes(20) })
    const listed = await listSchedules(as(eva), { type: 'entry', collection: 'posts', id: post.id })
    expect(listed.map(schedule => [schedule.id, schedule.status])).toEqual([[second.id, 'pending'], [first.id, 'canceled']])
    expect(listed[1]!.error).toBe('Replaced by a new schedule')

    await publishEntry(as(eva), 'posts', post.id, {})
    await runDueSchedules(system(), new Date(Date.now() + 25 * 60_000))
    expect((await getEntry(as(eva), 'posts', post.id)).meta.status).toBe('draft')
  })

  it('refuses times in the past or more than a year ahead, collections without drafts, and editors without the right', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Later', slug: 'later' })
    const target = { type: 'entry' as const, collection: 'pages', id: page.id }
    await expect(createSchedule(as(eva), { target, action: 'publish', ...inMinutes(-5) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSchedule(as(eva), { target, action: 'publish', ...inMinutes(400 * 24 * 60) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSchedule(context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' }), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createSchedule(as(eva), { target: { type: 'entry', collection: 'pages', id: '00000000-0000-4000-8000-000000000000' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const noDrafts = builtinCollections.find(collection => collection.drafts === false)
    if (noDrafts) {
      await expect(createSchedule(as(eva), { target: { type: 'entry', collection: noDrafts.slug, id: '1' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('cancels when the page is gone, and fails visibly when the editor was deactivated', async () => {
    const eva = await editor()
    const kept = await createPage(as(eva), { title: 'Kept', slug: 'kept' })
    const gone = await createPage(as(eva), { title: 'Gone', slug: 'gone' })
    await createSchedule(as(eva), { target: { type: 'entry', collection: 'pages', id: gone.id }, action: 'publish', ...inMinutes(5) })
    await createSchedule(as(eva), { target: { type: 'entry', collection: 'pages', id: kept.id }, action: 'publish', ...inMinutes(8) })
    await deletePage(as(eva), gone.id)
    await runDueSchedules(system(), new Date(Date.now() + 6 * 60_000))
    const admin = system()
    expect((await listSchedules(admin, { type: 'entry', collection: 'pages', id: gone.id }))[0]).toMatchObject({ status: 'canceled', error: 'The page or entry no longer exists' })

    await updateUser(system(), eva.id, { active: false })
    await runDueSchedules(system(), new Date(Date.now() + 9 * 60_000))
    expect((await listSchedules(admin, { type: 'entry', collection: 'pages', id: kept.id }))[0]).toMatchObject({ status: 'failed', error: 'The editor who scheduled this is no longer active' })
    expect((await getPage(admin, kept.id)).status).toBe('draft')
  })

  it('runs with the custom role the editor has then (decision 0036)', async () => {
    const actions = ['site.read', 'collections.pages.read', 'collections.pages.create', 'collections.pages.update', 'collections.pages.publish']
    await createCustomRole(system(), { key: 'page-publisher', name: 'Page publisher', actions })
    const pia = await createUser(system(), { email: 'pia@example.test', name: 'Pia', role: 'editor', customRole: 'page-publisher', password: 'a-long-enough-password' })
    const asPia = context({ id: pia.id, role: 'editor', name: 'Pia', customRole: 'page-publisher' })
    const page = await createPage(asPia, { title: 'Spring sale', slug: 'spring-sale' })
    await createSchedule(asPia, { target: { type: 'entry', collection: 'pages', id: page.id }, action: 'publish', ...inMinutes(5) })
    // The role loses publishing before the time: it fails, though a plain editor could publish.
    await updateCustomRole(system(), 'page-publisher', { name: 'Page publisher', actions: actions.filter(action => action !== 'collections.pages.publish') })
    await runDueSchedules(system(), new Date(Date.now() + 6 * 60_000))
    expect((await listSchedules(system(), { type: 'entry', collection: 'pages', id: page.id }))[0]).toMatchObject({ status: 'failed' })
    expect((await getPage(system(), page.id)).status).toBe('draft')
  })

  it('reports why a publish failed, and can be canceled before it runs', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Cancel me', slug: 'cancel-me' })
    const schedule = await createSchedule(as(eva), { target: { type: 'entry', collection: 'pages', id: page.id }, action: 'publish', ...inMinutes(15) })
    expect((await listUpcomingSchedules(as(eva))).map(item => item.id)).toEqual([schedule.id])
    const canceled = await cancelSchedule(as(eva), schedule.id)
    expect(canceled).toMatchObject({ status: 'canceled', error: 'Canceled' })
    await expect(cancelSchedule(as(eva), schedule.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await runDueSchedules(system(), new Date(Date.now() + 20 * 60_000))).toBe(0)
    const actions = (await test.db.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['publishing.schedule', 'publishing.unschedule']))
  })
})
