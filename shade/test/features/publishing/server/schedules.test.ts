import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { roleGrants } from '../../../../kernel/permissions.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { PAGES, POSTS, createPage, deletePage, getPage, loadEntryProbe, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createEntry, getEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import { builtinCollections } from '../../../../features/entries/shared/index.ts'
import { localParts } from '../../../../kernel/time.ts'
import { createCustomRole, updateCustomRole } from '../../../../features/team/server/roles.ts'
import { createTeamMember, updateTeamMember } from '../../../../features/team/server/team.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { cancelSchedule, createSchedule, listSchedules, runDueSchedules, RUNNING_GIVES_UP_MS } from '../../../../features/publishing/server/schedules.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

describe.skipIf(!TEST_DATABASE_URL)('scheduled publishing', () => {
  let test: TestDatabase
  let rebuilds: string[]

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
  const as = (user: TeamMember) => context({ id: user.id, role: user.role, name: user.name })
  /** The worker's rounds: the entries' events reach the rebuild (decision 0051), and paths' moves ask for theirs. */
  const settle = async () => {
    for (let round = 0; round < 6 && (await runQueuedJobs(system())).length; round++);
  }
  const editor = () => createTeamMember(system(), { email: `editor-${Math.random()}@example.test`, name: 'Eva', role: 'editor', password: 'a-long-enough-password' })

  /** A moment in the site's time zone (Europe/Amsterdam), `minutes` from now. */
  const inMinutes = (minutes: number) => localParts(new Date(Date.now() + minutes * 60_000), 'Europe/Amsterdam')

  it('publishes a page at its time, as the editor who scheduled it, and the site rebuilds', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Winter sale', slug: 'winter-sale' })
    const at = inMinutes(10)
    const schedule = await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...at })
    expect(schedule).toMatchObject({ status: 'pending', action: 'publish', timeZone: 'Europe/Amsterdam', createdBy: { id: eva.id, name: 'Eva' } })
    expect(localParts(new Date(schedule.runAt), 'Europe/Amsterdam')).toEqual(at)

    // Not yet due.
    expect(await runDueSchedules(system())).toBe(0)
    expect((await getPage(as(eva), page.id)).status).toBe('draft')

    expect(await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))).toBe(1)
    expect((await getPage(as(eva), page.id)).status).toBe('published')
    await settle()
    expect(rebuilds).toEqual(['publish page "Winter sale"'])
    const [done] = await listSchedules(as(eva), { type: 'entry', collection: PAGES, id: page.id })
    expect(done).toMatchObject({ status: 'done', error: null })
    // Audited as Eva's publish, run by the job.
    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'collections.entry-probe-pages.publish'))
    expect(audit[0]).toMatchObject({ actorId: eva.id, via: 'cli' })
    expect(audit[0]!.summary).toContain('Scheduled')
  })

  it('publishes the version saved when it was scheduled; later edits wait (decision 0012)', async () => {
    const eva = await editor()
    const post = await createEntry(as(eva), POSTS, { data: { title: 'Scheduled', slug: 'scheduled', date: '2026-12-01' } })
    const scheduled = await createSchedule(as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'publish', ...inMinutes(10) })
    expect(scheduled.versionId).toBe(post.meta.latestVersionId)
    const target = { type: 'entry', collection: POSTS, id: post.id } as const
    expect((await listSchedules(system(), target))[0]).toMatchObject({ hasNewerEdits: false })

    // Edited after scheduling: the schedule says so, and those edits do not go live with it.
    await saveEntry(system(), POSTS, post.id, { data: { title: 'Edited later' }, baseVersionId: post.meta.latestVersionId })
    expect((await listSchedules(system(), target))[0]).toMatchObject({ hasNewerEdits: true })
    await runDueSchedules(system(), new Date(Date.now() + 11 * 60_000))
    const live = await getEntry(system(), POSTS, post.id)
    expect(live.meta).toMatchObject({ status: 'published', publishedVersionId: post.meta.latestVersionId, hasUnpublishedChanges: true })

    // Nothing saved yet: nothing to schedule. An older schedule without a version publishes the latest.
    await test.db.update(tables.scheduledPublications).set({ versionId: null })
    expect((await listSchedules(system(), target))[0]).toMatchObject({ versionId: null, hasNewerEdits: false })
  })

  it('unpublishes an entry at its time, and keeps one pending schedule per action', async () => {
    const eva = await editor()
    const post = await createEntry(as(eva), POSTS, { data: { title: 'Holiday hours', slug: 'holiday-hours', date: '2026-12-20' } })
    const first = await createSchedule(as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'unpublish', ...inMinutes(30) })
    const second = await createSchedule(as(eva), { target: { type: 'entry', collection: POSTS, id: post.id }, action: 'unpublish', ...inMinutes(20) })
    const listed = await listSchedules(as(eva), { type: 'entry', collection: POSTS, id: post.id })
    expect(listed.map(schedule => [schedule.id, schedule.status])).toEqual([[second.id, 'pending'], [first.id, 'canceled']])
    expect(listed[1]!.error).toBe('Replaced by a new schedule')

    await publishEntry(as(eva), POSTS, post.id, {})
    await runDueSchedules(system(), new Date(Date.now() + 25 * 60_000))
    expect((await getEntry(as(eva), POSTS, post.id)).meta.status).toBe('draft')
  })

  it('lists the pending schedules and the last ten that ran, each once', async () => {
    const eva = await editor()
    const post = await createEntry(as(eva), POSTS, { data: { title: 'Many plans', slug: 'many-plans', date: '2026-12-20' } })
    const target = { type: 'entry' as const, collection: POSTS, id: post.id }
    // Each schedule replaces the one before it: eleven canceled, one pending.
    const made = []
    for (let minutes = 20; minutes < 32; minutes++) made.push(await createSchedule(as(eva), { target, action: 'unpublish', ...inMinutes(minutes) }))
    const listed = await listSchedules(as(eva), target)
    expect(listed.map(schedule => schedule.status)).toEqual(['pending', ...Array.from({ length: 10 }, () => 'canceled')])
    expect(listed[0]!.id).toBe(made.at(-1)!.id)
    expect(new Set(listed.map(schedule => schedule.id)).size).toBe(11)
  })

  it('refuses times in the past or more than a year ahead, collections without drafts, and editors without the right', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Later', slug: 'later' })
    const target = { type: 'entry' as const, collection: PAGES, id: page.id }
    await expect(createSchedule(as(eva), { target, action: 'publish', ...inMinutes(-5) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSchedule(as(eva), { target, action: 'publish', ...inMinutes(400 * 24 * 60) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(createSchedule(context({ id: SYSTEM_ACTOR_ID, role: 'ai', name: 'Bot' }), { target, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: '00000000-0000-4000-8000-000000000000' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const noDrafts = builtinCollections.find(collection => collection.drafts === false)
    if (noDrafts) {
      await expect(createSchedule(as(eva), { target: { type: 'entry', collection: noDrafts.slug, id: '1' }, action: 'publish', ...inMinutes(10) })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('cancels when the page is gone, and fails visibly when the editor was deactivated', async () => {
    const eva = await editor()
    const kept = await createPage(as(eva), { title: 'Kept', slug: 'kept' })
    const gone = await createPage(as(eva), { title: 'Gone', slug: 'gone' })
    await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: gone.id }, action: 'publish', ...inMinutes(5) })
    await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: kept.id }, action: 'publish', ...inMinutes(8) })
    await deletePage(as(eva), gone.id)
    await runDueSchedules(system(), new Date(Date.now() + 6 * 60_000))
    const admin = system()
    expect((await listSchedules(admin, { type: 'entry', collection: PAGES, id: gone.id }))[0]).toMatchObject({ status: 'canceled', error: 'The page or entry no longer exists' })

    await updateTeamMember(system(), eva.id, { active: false })
    await runDueSchedules(system(), new Date(Date.now() + 9 * 60_000))
    expect((await listSchedules(admin, { type: 'entry', collection: PAGES, id: kept.id }))[0]).toMatchObject({ status: 'failed', error: 'The editor who scheduled this is no longer active' })
    expect((await getPage(admin, kept.id)).status).toBe('draft')
  })

  it('runs with the custom role the editor has then (decision 0006)', async () => {
    const actions = ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.update', 'collections.entry-probe-pages.publish']
    await createCustomRole(system(), { key: 'page-publisher', name: 'Page publisher', grants: roleGrants({ actions }) })
    const pia = await createTeamMember(system(), { email: 'pia@example.test', name: 'Pia', role: 'editor', customRole: 'page-publisher', password: 'a-long-enough-password' })
    const asPia = context({ id: pia.id, role: 'editor', name: 'Pia', customRole: 'page-publisher' })
    const page = await createPage(asPia, { title: 'Spring sale', slug: 'spring-sale' })
    await createSchedule(asPia, { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...inMinutes(5) })
    // The role loses publishing before the time: it fails, though a plain editor could publish.
    await updateCustomRole(system(), 'page-publisher', { name: 'Page publisher', grants: roleGrants({ actions: actions.filter(action => action !== 'collections.entry-probe-pages.publish') }) })
    await runDueSchedules(system(), new Date(Date.now() + 6 * 60_000))
    expect((await listSchedules(system(), { type: 'entry', collection: PAGES, id: page.id }))[0]).toMatchObject({ status: 'failed' })
    expect((await getPage(system(), page.id)).status).toBe('draft')
  })

  it('reports why a publish failed, and can be canceled before it runs', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Cancel me', slug: 'cancel-me' })
    const schedule = await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...inMinutes(15) })
    const canceled = await cancelSchedule(as(eva), schedule.id)
    expect(canceled).toMatchObject({ status: 'canceled', error: 'Canceled' })
    await expect(cancelSchedule(as(eva), schedule.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // An id that is no uuid: NOT_FOUND, never a database error (codebase review F5).
    await expect(cancelSchedule(as(eva), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await runDueSchedules(system(), new Date(Date.now() + 20 * 60_000))).toBe(0)
    const actions = (await test.db.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['publishing.schedule', 'publishing.unschedule']))
  })

  it('claims a schedule before it runs: two runs at once publish once, a stale claim is run again, a fresh one is not', async () => {
    const eva = await editor()
    const page = await createPage(as(eva), { title: 'Winter sale', slug: 'winter-sale' })
    const schedule = await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'publish', ...inMinutes(10) })
    const later = new Date(Date.now() + 11 * 60_000)
    const ran = await Promise.all([runDueSchedules(system(), later), runDueSchedules(system(), later)])
    expect(ran.reduce((sum, count) => sum + count, 0)).toBe(1)
    await settle()
    expect(rebuilds).toEqual(['publish page "Winter sale"'])
    expect(await test.db.select().from(tables.scheduledPublications)).toMatchObject([{ id: schedule.id, status: 'done' }])

    // A run that crashed left its claim: a fresh one is waited for, one past the time-out is run again.
    const again = await createSchedule(as(eva), { target: { type: 'entry', collection: PAGES, id: page.id }, action: 'unpublish', ...inMinutes(20) })
    const due = new Date(Date.now() + 21 * 60_000)
    const claim = (claimedAt: Date) => test.db.update(tables.scheduledPublications).set({ status: 'running', claimedAt }).where(eq(tables.scheduledPublications.id, again.id))
    await claim(new Date(due.getTime() - RUNNING_GIVES_UP_MS + 60_000))
    expect(await runDueSchedules(system(), due)).toBe(0)
    expect((await getPage(as(eva), page.id)).status).toBe('published')
    await claim(new Date(due.getTime() - RUNNING_GIVES_UP_MS - 60_000))
    expect(await runDueSchedules(system(), due)).toBe(1)
    expect((await getPage(as(eva), page.id)).status).toBe('draft')
    expect(await test.db.select().from(tables.scheduledPublications).where(eq(tables.scheduledPublications.id, again.id))).toMatchObject([{ status: 'done' }])
  })
})
