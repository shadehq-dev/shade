// The ai part registers its pending changes with the review queue when it loads, as it does in the API.
import '../../../../features/ai/server/ai-changes.ts'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPage, deletePage, getPage, loadEntryProbe, PAGES, POSTS, resetEntryProbe, saveDraft } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { pluginActor } from '../../../../kernel/actor.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { roleGrants, setCustomRoles } from '../../../../kernel/permissions.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { createTeamMember } from '../../../../features/team/server/team.ts'
import type { TeamMember } from '../../../../features/team/shared/auth.ts'
import { approveReview, countReviewQueue, getReviewQueue, listReviewRequests, sendBackReview, submitForReview, withdrawReview } from '../../../../features/publishing/server/reviews.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { subscribe, unsubscribe } from '../../../../features/events/server/index.ts'

/** A page's tree of one heading. */
const hero = (id: string, headline: string) => ({ version: 2, nodes: [{ id, type: 'element', tag: 'h1', children: [{ id: `${id}-text`, type: 'text', value: { kind: 'literal', value: { nl: headline } } }] }] })

describe('review workflows', () => {
  let test: TestDatabase
  let writer: TeamMember
  let reviewer: TeamMember
  let bot: TeamMember

  afterAll(() => {
    resetEntryProbe()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db)
    // A writer role: may edit pages, not publish them (decision 0006).
    setCustomRoles([{ key: 'writer', actions: ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.update', 'media.read'] }])
    await test.db.insert(tables.customRoles).values({ key: 'writer', name: 'Writer', grants: roleGrants({ actions: ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.update', 'media.read'] }) })
    writer = await createTeamMember(system(), { email: 'wendy@example.test', name: 'Wendy', role: 'editor', customRole: 'writer' })
    reviewer = await createTeamMember(system(), { email: 'rita@example.test', name: 'Rita', role: 'editor' })
    bot = await createTeamMember(system(), { email: 'bot@example.test', name: 'Bot', role: 'ai' })
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: ServiceContext['actor']): ServiceContext {
    return {
      db: test.db,
      log,
      trace,
      actor,
      via: 'admin',
      get files(): never {
        throw new Error('unused')
      },
      rebuild: { request: () => {}, flush: async () => {} }
    }
  }
  function system() {
    return context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })
  }
  const asWriter = () => context({ id: writer.id, role: 'editor', name: 'Wendy', customRole: 'writer' })
  const asReviewer = () => context({ id: reviewer.id, role: 'editor', name: 'Rita' })
  const asBot = () => context({ id: bot.id, role: 'ai', name: 'Bot' })

  it('a writer submits, a reviewer approves: the submitted version is published, by the reviewer', async () => {
    const page = await createPage(asWriter(), { title: 'Opening hours', slug: 'opening-hours' })
    const v2 = await saveDraft(asWriter(), page.id, { content: hero('h1', 'Open daily'), baseVersionId: page.draft!.id })
    const request = await submitForReview(asWriter(), { collection: PAGES, id: page.id, note: 'Ready' })
    expect(request).toMatchObject({ status: 'pending', versionId: v2.id, title: 'Opening hours', note: 'Ready', submittedBy: { name: 'Wendy' }, changedSince: false })

    // The writer may not approve; the reviewer sees it waiting.
    await expect(approveReview(asWriter(), request.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await getReviewQueue(asReviewer())).requests.map(item => item.id)).toEqual([request.id])
    expect((await getReviewQueue(asWriter())).requests).toEqual([])
    // A plugin acting as itself has no review queue (decision 0008), whatever it may publish.
    await expect(getReviewQueue(context(pluginActor('shop')))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await countReviewQueue(asReviewer())).toEqual({ count: 1 })

    // Edited after submitting: approving still publishes the reviewed version.
    await saveDraft(asWriter(), page.id, { content: hero('h1', 'Open daily, not on Sunday'), baseVersionId: v2.id })
    expect((await getReviewQueue(asReviewer())).requests[0]!.changedSince).toBe(true)
    const approved = await approveReview(asReviewer(), request.id, { comment: 'Nice' })
    expect(approved).toMatchObject({ status: 'approved', comment: 'Nice', reviewedBy: { name: 'Rita' } })
    expect((await getPage(asReviewer(), page.id)).publishedVersionId).toBe(v2.id)
    const actions = (await test.db.select().from(tables.auditLog)).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['reviews.submit', 'reviews.approve', 'collections.entry-probe-pages.publish']))
    await expect(approveReview(asReviewer(), request.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('lists what a reviewer may publish however many others wait, and counts it alike (codebase review F5)', async () => {
    setCustomRoles([{ key: 'post-reviewer', actions: ['content.read', 'collections.entry-probe-posts.read', 'collections.entry-probe-posts.publish'] }])
    const long = new Date('2026-01-01T00:00:00Z')
    await test.db.insert(tables.reviewRequests).values(Array.from({ length: 205 }, () => ({ collection: PAGES, entryId: randomUUID(), versionId: randomUUID(), createdAt: long })))
    const [post] = await test.db.insert(tables.reviewRequests).values({ collection: POSTS, entryId: randomUUID(), versionId: randomUUID() }).returning()
    const postReviewer = context({ id: reviewer.id, role: 'editor', name: 'Rita', customRole: 'post-reviewer' })
    expect((await getReviewQueue(postReviewer)).requests.map(request => request.id)).toEqual([post!.id])
    expect(await countReviewQueue(postReviewer)).toEqual({ count: 1 })
    expect(await countReviewQueue(asReviewer())).toEqual({ count: 206 })
  })

  it('refuses to withdraw a request decided meanwhile, and audits nothing (codebase review F5)', async () => {
    const page = await createPage(asWriter(), { title: 'Hours', slug: 'hours' })
    const request = await submitForReview(asWriter(), { collection: PAGES, id: page.id })
    const db = Object.create(test.db, {
      transaction: { value: async (run: never, config?: never) => {
        await test.db.update(tables.reviewRequests).set({ status: 'sent-back' }).where(eq(tables.reviewRequests.id, request.id))
        return test.db.transaction(run, config)
      } }
    }) as typeof test.db
    const withdrawing = Object.create(asWriter(), { db: { value: db } }) as ServiceContext
    await expect(withdrawReview(withdrawing, request.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'reviews.withdraw'))).toEqual([])
    await expect(approveReview(asReviewer(), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('withdraws the pending requests of a page that is deleted (codebase review F5)', async () => {
    const page = await createPage(asWriter(), { title: 'Gone', slug: 'gone' })
    const request = await submitForReview(asWriter(), { collection: PAGES, id: page.id })
    await deletePage(asReviewer(), page.id)
    // Heard durably (decision 0051): the worker withdraws them.
    await runQueuedJobs(asReviewer())
    const [row] = await test.db.select().from(tables.reviewRequests).where(eq(tables.reviewRequests.id, request.id))
    expect(row!.status).toBe('withdrawn')
    expect(await countReviewQueue(asReviewer())).toEqual({ count: 0 })
  })

  it('approves and publishes together: a withdrawal in between leaves neither half done (state machines S1)', async () => {
    const page = await createPage(asWriter(), { title: 'Prices', slug: 'prices' })
    const request = await submitForReview(asWriter(), { collection: PAGES, id: page.id })
    // The writer withdraws the moment the page is heard to be live: an immediate subscriber of the publish's event,
    // right after its commit, as a plugin's would be (decision 0051).
    let withdrawal: string | undefined
    subscribe('entries.entry.published', 'test.reviews.withdraw', async () => {
      withdrawal = await withdrawReview(asWriter(), request.id).then(() => 'withdrawn', (error: { code?: string }) => error.code)
    }, { delivery: 'immediate', repair: 'none: a test' })
    try {
      await approveReview(asReviewer(), request.id)
    } finally {
      unsubscribe('entries.entry.published', 'test.reviews.withdraw')
    }
    // Approved and published in one commit, so the request was decided before anyone heard the page was live.
    expect(withdrawal).toBe('CONFLICT')
    const [row] = await test.db.select().from(tables.reviewRequests)
    expect(row!.status).toBe('approved')
    expect((await getPage(asReviewer(), page.id)).publishedVersionId).toBe(row!.versionId)
  })

  it('sends back with a comment, which the writer sees; resubmitting replaces a pending request', async () => {
    const page = await createPage(asWriter(), { title: 'Prices', slug: 'prices' })
    await expect(sendBackReview(asReviewer(), (await submitForReview(asWriter(), { collection: PAGES, id: page.id })).id, { comment: '' })).rejects.toMatchObject({ code: 'VALIDATION' })
    const pending = (await listReviewRequests(asWriter(), { collection: PAGES, id: page.id }))[0]!
    const sentBack = await sendBackReview(asReviewer(), pending.id, { comment: 'Add the VAT note' })
    expect(sentBack).toMatchObject({ status: 'sent-back', comment: 'Add the VAT note' })
    expect((await getPage(asWriter(), page.id)).status).toBe('draft')

    const first = await submitForReview(asWriter(), { collection: PAGES, id: page.id })
    const second = await submitForReview(asWriter(), { collection: PAGES, id: page.id, note: 'Again' })
    const history = await listReviewRequests(asWriter(), { collection: PAGES, id: page.id })
    expect(history.find(item => item.id === first.id)?.status).toBe('superseded')
    expect(history[0]).toMatchObject({ id: second.id, status: 'pending' })
    expect((await withdrawReview(asWriter(), second.id)).status).toBe('withdrawn')
  })

  it('refuses what cannot be reviewed', async () => {
    const page = await createPage(asReviewer(), { title: 'Live', slug: 'live' })
    const { publishPage } = await import('../../../testing/fixtures/plugins/entry-probe/testing.ts')
    await publishPage(asReviewer(), page.id, {})
    await expect(submitForReview(asWriter(), { collection: PAGES, id: page.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(submitForReview(asBot(), { collection: 'navigation', id: '1' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('puts the AI\'s unreviewed changes in the same queue', async () => {
    const page = await createPage(asBot(), { title: 'Drafted by AI', slug: 'drafted-by-ai' })
    const queue = await getReviewQueue(asReviewer())
    expect(queue.aiChanges.map(change => change.entryId)).toEqual([page.id])
    // The writer may not publish pages: no AI changes to review.
    expect((await getReviewQueue(asWriter())).aiChanges).toEqual([])
  })
})
