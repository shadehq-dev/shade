import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pluginOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { loadEntryProbe, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { entryProbePages } from '../../../testing/fixtures/plugins/entry-probe/server/collections.generated.sql.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { addToRelease, createRelease, publishRelease } from '../../../../features/publishing/server/releases.ts'
import { releases } from '../../../../features/publishing/server/releases.sql.ts'
import { scheduledPublishSchedule } from '../../../../features/publishing/server/schedules.ts'
import { scheduledPublications } from '../../../../features/publishing/server/schedules.sql.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import { createEntry, getEntry, publishEntry, saveEntry } from '../../../../features/entries/server/collections.ts'
import type { PublishCheck, PublishPrecheck } from '../../../../features/entries/server/publish-checks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * A plugin's publish prechecks (the `publishPrechecks` feature part, decision 0013): slow work a publish check needs (the
 * website's accessibility check in a worker thread) runs before the publish's transaction, on the version being
 * published, so it holds no row lock and no pooled connection while it runs or waits; the check in the transaction
 * gets what it gave, and core refuses with CONFLICT when the entry was saved meanwhile.
 */

describe('the publishPrechecks slot (static)', () => {
  it('takes prechecks on the plugin\'s own collections only, as functions', () => {
    const precheck: PublishPrecheck = async () => null
    const plugin = (publishPrechecks: unknown) => definePlugin({ name: 'checker', version: '0.1.0', shade: '*', description: 'Test only', publishPrechecks: publishPrechecks as never })
    expect(() => validatePlugin(plugin({ forms: precheck }))).toThrow('publish precheck on "forms" must be on one of the plugin\'s own collections')
    expect(() => validatePlugin({ ...plugin({}), collections: [{ slug: 'checker-items' } as never], db: { tables: {}, migrationsFolder: 'migrations', collectionTables: { 'checker-items': {} } } as never, publishPrechecks: { 'checker-items': 'no' } as never }))
      .toThrow('publish precheck on "checker-items" must be a function (entry, ctx)')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('publish prechecks', () => {
  let test: TestDatabase
  /** What each precheck saw, and whether the page's row (and the release's) could be locked by others meanwhile. */
  const prechecked: { versionId: string, title: unknown, actor: string | undefined, plugin: string | null, pageFree: boolean, releaseFree: boolean | null }[] = []
  const checked: unknown[] = []
  /** Holds a precheck until the test lets it go. */
  let gate: { begun: Promise<void>, begin: () => void, release: () => void, open: Promise<void>, only?: string } | null = null
  let releaseId: string | null = null

  /** Whether another connection can lock a row right now (`NOWAIT`): false while a transaction holds it. */
  const free = async (query: (tx: TestDatabase['db']) => Promise<unknown>) => test.db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '1ms'`)
    await query(tx as never)
    return true
  }).catch(() => false)

  const precheck: PublishPrecheck = async (entry, ctx) => {
    if (gate && (!gate.only || gate.only === entry.data.title)) {
      gate.begin()
      await gate.open
    }
    prechecked.push({
      versionId: entry.versionId,
      title: entry.data.title,
      actor: ctx.actor?.name,
      plugin: pluginOfContext(ctx),
      pageFree: await free(tx => tx.select().from(entryProbePages).where(eq(entryProbePages.id, entry.id)).for('update', { noWait: true })),
      releaseFree: releaseId ? await free(tx => tx.select().from(releases).where(eq(releases.id, releaseId!)).for('update', { noWait: true })) : null
    })
    return { checkedVersion: entry.versionId }
  }
  const check: PublishCheck = async (_tx, entry) => {
    checked.push(entry.prechecked)
    return []
  }

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    prechecked.length = 0
    checked.length = 0
    gate = null
    releaseId = null
    await loadEntryProbe(test.db, { extend: { publishPrechecks: { [PAGES]: precheck }, publishChecks: { [PAGES]: check } } })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (name: string): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  /** Holds the prechecks (`only`: of the page with that title) until the test lets them go. */
  const hold = (only?: string) => {
    let begin!: () => void
    let release!: () => void
    const begun = new Promise<void>((resolve) => {
      begin = resolve
    })
    const open = new Promise<void>((resolve) => {
      release = resolve
    })
    gate = { begun, begin, release, open, ...(only ? { only } : {}) }
    return gate
  }

  it('runs before the publish\'s transaction, on the version being published, as the plugin\'s code, and hands its result to the check', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await publishEntry(context('Dee'), PAGES, page.id, {})
    // The page's row is free while it runs: no transaction of the publish's holds it.
    expect(prechecked).toEqual([{ versionId: page.meta.latestVersionId, title: 'Over ons', actor: 'Dee', plugin: 'entry-probe', pageFree: true, releaseFree: null }])
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])
    expect((await getEntry(context('Ann'), PAGES, page.id)).meta.status).toBe('published')
  })

  it('lets the entry save while its precheck runs, then refuses with CONFLICT; a version asked for by id still publishes', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    const { begun, release } = hold()
    const publishing = publishEntry(context('Dee'), PAGES, page.id, {}).then(() => 'published', (error: { code?: string }) => error.code)
    await begun
    // Saved meanwhile: it doesn't wait for the publish, which holds nothing yet.
    const saving = saveEntry(context('Ann'), PAGES, page.id, { data: { ...page.data, title: 'Over ons (nieuw)' }, baseVersionId: page.meta.latestVersionId }).then(() => 'saved')
    const outcome = await Promise.race([saving, new Promise(resolve => setTimeout(() => resolve('waiting'), 5000))])
    release()
    expect(outcome).toBe('saved')
    // The latest version is no longer the one checked.
    expect(await publishing).toBe('CONFLICT')
    expect((await getEntry(context('Ann'), PAGES, page.id)).meta.status).toBe('draft')
    expect(checked).toEqual([])

    // A version named by its id is the same whatever was saved since.
    gate = null
    const named = await publishEntry(context('Dee'), PAGES, page.id, { versionId: page.meta.latestVersionId! })
    expect(named.meta.publishedVersionId).toBe(page.meta.latestVersionId)
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])
  })

  it('prechecks each item of a release before the release\'s transaction, and refuses a release changed meanwhile', async () => {
    const page = await createEntry(context('Ann'), PAGES, { data: { title: 'Lente', slug: 'lente' } })
    const release = await createRelease(context('Ann'), { name: 'Spring' })
    releaseId = release.id
    await addToRelease(context('Ann'), release.id, { collection: PAGES, id: page.id })
    await publishRelease(context('Dee'), release.id)
    // Neither the release's row nor the page's was locked while the item was checked.
    expect(prechecked).toEqual([expect.objectContaining({ versionId: page.meta.latestVersionId, pageFree: true, releaseFree: true })])
    expect(checked).toEqual([{ checkedVersion: page.meta.latestVersionId }])

    // An item added while the others were checked: nothing goes live.
    const other = await createEntry(context('Ann'), PAGES, { data: { title: 'Zomer', slug: 'zomer' } })
    const late = await createEntry(context('Ann'), PAGES, { data: { title: 'Herfst', slug: 'herfst' } })
    const next = await createRelease(context('Ann'), { name: 'Summer' })
    releaseId = next.id
    await addToRelease(context('Ann'), next.id, { collection: PAGES, id: other.id })
    const { begun, release: go } = hold()
    const publishing = publishRelease(context('Dee'), next.id).then(() => 'published', (error: { code?: string }) => error.code)
    await begun
    await addToRelease(context('Ann'), next.id, { collection: PAGES, id: late.id })
    go()
    expect(await publishing).toBe('CONFLICT')
    expect((await getEntry(context('Ann'), PAGES, other.id)).meta.status).toBe('draft')
  })

  it('runs a due schedule\'s precheck after the schedules before it committed, never inside the schedules job\'s transaction', async () => {
    const eva = await createTeamMember(context('Ann'), { email: 'eva@example.test', name: 'Eva', role: 'editor', password: 'a-long-enough-password' })
    const spring = await createEntry(context('Ann'), PAGES, { data: { title: 'Lente', slug: 'lente' } })
    const summer = await createEntry(context('Ann'), PAGES, { data: { title: 'Zomer', slug: 'zomer' } })
    const due = new Date(Date.now() - 60_000)
    for (const [page, at] of [[spring, 0], [summer, 1]] as const) {
      await test.db.insert(scheduledPublications).values({ targetType: 'entry', collection: PAGES, targetId: page.id, action: 'publish', versionId: page.meta.latestVersionId, runAt: new Date(due.getTime() + at), createdBy: eva.id })
    }
    const { begun, release } = hold('Zomer')
    // As the `Scheduler` runs a schedule: in a transaction of its own, with its lease's signal.
    const running = test.db.transaction(async (tx) => {
      await scheduledPublishSchedule(test.db).run(Object.create(context('job'), { db: { value: tx } }) as ServiceContext, new AbortController().signal)
    })
    await begun
    // While the second page's check runs (or waits for a worker), the first page's publish holds no row lock.
    expect(await free(tx => tx.select().from(entryProbePages).where(eq(entryProbePages.id, spring.id)).for('update', { noWait: true }))).toBe(true)
    expect((await getEntry(context('Ann'), PAGES, spring.id)).meta.status).toBe('published')
    release()
    await running
    expect((await getEntry(context('Ann'), PAGES, summer.id)).meta.status).toBe('published')
    expect((await test.db.select({ status: scheduledPublications.status }).from(scheduledPublications)).map(row => row.status)).toEqual(['done', 'done'])
  })
})
