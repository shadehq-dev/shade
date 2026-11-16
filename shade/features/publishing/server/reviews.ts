import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import type { Action } from '../../../kernel/actions.ts'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import { subscribe } from '../../events/server/index.ts'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { assertCan, can, assertSignedIn } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { assertMayChangeEntry, getEntry, lockLatestVersion, precheckPublish, publishEntryPrechecked, resolveModel, titleOf } from '../../entries/server/index.ts'
import { getCollection, listCollections } from '../../entries/shared/index.ts'
import type { AiChange } from '../shared/ai-changes.ts'
import { ApproveReviewInput, ReviewTargetQuery, SendBackReviewInput, SubmitReviewInput, type ReviewQueue, type ReviewRequest, type ReviewStatus } from '../shared/reviews.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { deferredContext } from './deferred.ts'
import { reviewRequests } from './reviews.sql.ts'

/*
 * Review workflows (decision 0012): a writer who may update but not publish submits the latest version of a page or
 * entry; those who may publish it approve (which publishes that version) or send it back with a comment. The AI's
 * unreviewed changes are reviewed in the same queue.
 */

type Row = typeof reviewRequests.$inferSelect

const actionOn = (collection: string, verb: 'read' | 'update' | 'publish') =>
  `collections.${collection}.${verb}` as Action

/** The item's title and versions now. NOT_FOUND when it is gone; VALIDATION for a collection without drafts. */
async function stateOf(ctx: ServiceContext, collection: string, id: string): Promise<{ title: string, latest: string | null, published: string | null }> {
  const config = getCollection(collection)
  if (!config) throw notFound({ key: 'publishing.errors.collectionNotFound' }, 'Collection not found')
  if (config.drafts === false) throw validation({ key: 'publishing.errors.liveNoReview' }, 'Entries of this collection are live when saved: there is nothing to review')
  const entry = await getEntry(ctx, collection, id)
  return { title: titleOf(resolveModel(collection), entry.data), latest: entry.meta.latestVersionId, published: entry.meta.publishedVersionId }
}

async function namesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Map<string, string>> {
  return teamMemberNames(ctx.db, rows.flatMap(row => [row.submittedBy, row.reviewedBy]))
}

async function requestOf(ctx: ServiceContext, row: Row, names: ReadonlyMap<string, string>): Promise<ReviewRequest> {
  const state = await stateOf(ctx, row.collection, row.entryId).catch(() => ({ title: '', latest: null, published: null }))
  const person = (id: string | null) => (id ? { id, name: names.get(id) ?? '' } : null)
  return {
    id: row.id,
    collection: row.collection,
    entryId: row.entryId,
    title: state.title,
    versionId: row.versionId,
    publishedVersionId: state.published,
    changedSince: row.status === 'pending' && !!state.latest && state.latest !== row.versionId,
    status: row.status as ReviewStatus,
    note: row.note,
    comment: row.comment,
    submittedBy: person(row.submittedBy),
    reviewedBy: person(row.reviewedBy),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null
  }
}

/**
 * Submits the latest version of a page or entry for review.
 * - Permission: updating it (`collections.<slug>.update`). NOT_FOUND; VALIDATION for a collection
 *   without drafts; CONFLICT when the latest version is already live (nothing to review), or when it was saved again
 *   while it was being submitted (the version is read again with the entry's row locked).
 * - Replaces a pending request for the same item (superseded). Audit `reviews.submit`.
 */
export async function submitForReview(ctx: ServiceContext, input: z.input<typeof SubmitReviewInput>): Promise<ReviewRequest> {
  const { collection, id, note } = parseInput(SubmitReviewInput, input)
  assertCan(ctx.actor, actionOn(collection, 'update'))
  // Submitting is a change of the entry: within the actor's entry limit (decision 0006 point 17).
  await assertMayChangeEntry(ctx, collection, id, 'update')
  const state = await stateOf(ctx, collection, id)
  if (!state.latest) throw validation({ key: 'publishing.errors.saveFirst' }, 'Save the page or entry first')
  if (state.latest === state.published) throw conflict({ key: 'publishing.errors.nothingNewToReview' }, 'Nothing new to review: the latest version is already live')
  const t = reviewRequests
  const row = await ctx.db.transaction(async (tx) => {
    // Kept only while it is still the latest, the entry's row held until the request is in (`lockLatestVersion`).
    if (await lockLatestVersion(tx, collection, id) !== state.latest) throw conflict({ key: 'publishing.errors.savedAgain' }, 'This was saved again just now: try again')
    await tx.update(t).set({ status: 'superseded', decidedAt: new Date() })
      .where(and(eq(t.collection, collection), eq(t.entryId, id), eq(t.status, 'pending')))
    const [created] = await tx.insert(t).values({ collection, entryId: id, versionId: state.latest!, note: note || null, submittedBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'reviews.submit', targetType: collection, targetId: id, summary: `Submitted "${state.title}" for review`, meta: { reviewId: created!.id, versionId: state.latest, ...(note ? { note } : {}) } })
    return created!
  })
  return requestOf(ctx, row, await namesOf(ctx, [row]))
}

/** The review requests of one page or entry, newest first (the last ten). Permission: reading it. */
export async function listReviewRequests(ctx: ServiceContext, query: z.input<typeof ReviewTargetQuery>): Promise<ReviewRequest[]> {
  const { collection, id } = parseInput(ReviewTargetQuery, query)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const t = reviewRequests
  const rows = await ctx.db.select().from(t).where(and(eq(t.collection, collection), eq(t.entryId, id))).orderBy(desc(t.createdAt)).limit(10)
  const names = await namesOf(ctx, rows)
  return Promise.all(rows.map(row => requestOf(ctx, row, names)))
}

/**
 * How the queue lists unreviewed AI changes (every one, oldest first). The ai part registers it when it loads: it sits
 * above publishing, so reviews cannot import it. Not registered: none.
 */
let pendingAiChanges: ((ctx: ServiceContext) => Promise<AiChange[]>) | null = null

export function registerPendingAiChanges(list: (ctx: ServiceContext) => Promise<AiChange[]>): void {
  pendingAiChanges = list
}

/** The collections this reviewer may publish: their requests are the queue's. */
function publishable(ctx: ServiceContext): string[] {
  return listCollections().map(collection => collection.slug).filter(slug => can(ctx.actor, actionOn(slug, 'publish')))
}

/** The pending requests this reviewer may decide, filtered in SQL before any limit (decision 0012 point 14). */
function pendingFor(collections: readonly string[]) {
  return and(eq(reviewRequests.status, 'pending'), inArray(reviewRequests.collection, [...collections]))
}

/** The unreviewed AI changes of what this reviewer may publish, oldest first. */
async function aiChangesFor(ctx: ServiceContext): Promise<AiChange[]> {
  // The AI change list needs `content.read`; a role that reviews only posts sees its requests without it.
  const ai = can(ctx.actor, 'content.read') && pendingAiChanges ? await pendingAiChanges(ctx) : []
  return ai.filter(change => can(ctx.actor, actionOn(change.collection, 'publish')))
}

/**
 * What waits for this reviewer: pending review requests (the oldest 200) and unreviewed AI changes of what they may
 * publish, oldest request first. Any signed-in user; an empty queue for those who may publish nothing.
 */
export async function getReviewQueue(ctx: ServiceContext): Promise<ReviewQueue> {
  assertSignedIn(ctx.actor)
  const collections = publishable(ctx)
  const rows = collections.length ? await ctx.db.select().from(reviewRequests).where(pendingFor(collections)).orderBy(reviewRequests.createdAt).limit(200) : []
  const names = await namesOf(ctx, rows)
  const requests = await Promise.all(rows.map(row => requestOf(ctx, row, names)))
  return { requests, aiChanges: await aiChangesFor(ctx) }
}

/** For the sidebar badge: how much waits for this reviewer, counted without loading the requests. */
export async function countReviewQueue(ctx: ServiceContext): Promise<{ count: number }> {
  assertSignedIn(ctx.actor)
  const collections = publishable(ctx)
  const [requests] = collections.length ? await ctx.db.select({ total: count() }).from(reviewRequests).where(pendingFor(collections)) : [{ total: 0 }]
  return { count: requests!.total + (await aiChangesFor(ctx)).length }
}

async function pendingRow(ctx: ServiceContext, id: string): Promise<Row> {
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(reviewRequests).where(eq(reviewRequests.id, key)) : []
  if (!row) throw notFound({ key: 'publishing.errors.reviewNotFound' }, 'Review request not found')
  if (row.status !== 'pending') throw conflict({ key: 'publishing.errors.reviewDecided' }, 'This review request was already decided')
  return row
}

/**
 * Approves a review request: publishes the submitted version as the reviewer.
 * - Permission: publishing the item. NOT_FOUND; CONFLICT when already decided; the publish's own checks apply
 *   (VALIDATION with the issues, e.g. required fields).
 * - Audit `reviews.approve` (with the comment); the publish is audited as the reviewer's.
 */
export async function approveReview(ctx: ServiceContext, id: string, input: z.input<typeof ApproveReviewInput> = {}): Promise<ReviewRequest> {
  // Nobody signed in is refused before the request is looked up (decision 0019).
  assertSignedIn(ctx.actor)
  const { comment } = parseInput(ApproveReviewInput, input)
  const row = await pendingRow(ctx, id)
  assertCan(ctx.actor, actionOn(row.collection, 'publish'))
  // Approving is publishing: within the reviewer's entry limit (decision 0006 point 17).
  await assertMayChangeEntry(ctx, row.collection, row.entryId, 'publish')
  const publishing = { versionId: row.versionId, note: 'Approved review' }
  // The slow checks (the website's accessibility check) before the transaction, as a release's.
  const prechecked = await precheckPublish(ctx, row.collection, row.entryId, publishing)
  let flush = async () => {}
  const updated = await inTransaction(ctx, async ({ db: tx }) => {
    // Approved and published together, or neither: the request stays pending until this commits, and one withdrawn or
    // decided meanwhile is refused here (state machines audit, S1).
    const [changed] = await tx.update(reviewRequests).set({ status: 'approved', comment: comment || null, reviewedBy: teamMemberIdOf(ctx), decidedAt: new Date() })
      .where(and(eq(reviewRequests.id, id), eq(reviewRequests.status, 'pending'))).returning()
    if (!changed) throw conflict({ key: 'publishing.errors.reviewDecided' }, 'This review request was already decided')
    const deferred = deferredContext(ctx, tx)
    flush = deferred.flush
    await publishEntryPrechecked(deferred.inner, row.collection, row.entryId, publishing, prechecked)
    await recordAudit(tx, ctx, { action: 'reviews.approve', targetType: row.collection, targetId: row.entryId, summary: 'Approved and published a review request', meta: { reviewId: id, versionId: row.versionId, ...(comment ? { comment } : {}) } })
    return changed
  })
  await flush()
  return requestOf(ctx, updated, await namesOf(ctx, [updated]))
}

/** Sends a review request back with a comment; nothing is published. Permission: publishing the item. Audit `reviews.send-back`. */
export async function sendBackReview(ctx: ServiceContext, id: string, input: z.input<typeof SendBackReviewInput>): Promise<ReviewRequest> {
  // Nobody signed in is refused before the request is looked up (decision 0019).
  assertSignedIn(ctx.actor)
  const { comment } = parseInput(SendBackReviewInput, input)
  const row = await pendingRow(ctx, id)
  assertCan(ctx.actor, actionOn(row.collection, 'publish'))
  await assertMayChangeEntry(ctx, row.collection, row.entryId, 'publish')
  const [updated] = await ctx.db.transaction(async (tx) => {
    const changed = await tx.update(reviewRequests).set({ status: 'sent-back', comment, reviewedBy: teamMemberIdOf(ctx), decidedAt: new Date() })
      .where(and(eq(reviewRequests.id, id), eq(reviewRequests.status, 'pending'))).returning()
    if (!changed.length) throw conflict({ key: 'publishing.errors.reviewDecided' }, 'This review request was already decided')
    await recordAudit(tx, ctx, { action: 'reviews.send-back', targetType: row.collection, targetId: row.entryId, summary: 'Sent a review request back', meta: { reviewId: id, comment } })
    return changed
  })
  return requestOf(ctx, updated!, await namesOf(ctx, [updated!]))
}

/** Withdraws a pending request: the writer who submitted it, or a reviewer. Audit `reviews.withdraw`. */
export async function withdrawReview(ctx: ServiceContext, id: string): Promise<ReviewRequest> {
  // Nobody signed in is refused before the request is looked up (decision 0019).
  assertSignedIn(ctx.actor)
  const row = await pendingRow(ctx, id)
  if (!(ctx.actor && row.submittedBy === ctx.actor.id)) {
    assertCan(ctx.actor, actionOn(row.collection, 'publish'))
    await assertMayChangeEntry(ctx, row.collection, row.entryId, 'publish')
  }
  const [updated] = await ctx.db.transaction(async (tx) => {
    const changed = await tx.update(reviewRequests).set({ status: 'withdrawn', decidedAt: new Date() })
      .where(and(eq(reviewRequests.id, id), eq(reviewRequests.status, 'pending'))).returning()
    if (!changed.length) throw conflict({ key: 'publishing.errors.reviewDecided' }, 'This review request was already decided')
    await recordAudit(tx, ctx, { action: 'reviews.withdraw', targetType: row.collection, targetId: row.entryId, summary: 'Withdrew a review request', meta: { reviewId: id } })
    return changed
  })
  return requestOf(ctx, updated!, await namesOf(ctx, [updated!]))
}

// A deleted page or entry has nothing left to review: its pending requests are withdrawn, so no queue keeps them.
// Durable (decision 0051): delivered on the worker after the commit.
subscribe('entries.entry.deleted', 'publishing.reviews', async (ctx, event) => {
  await ctx.db.update(reviewRequests).set({ status: 'withdrawn', decidedAt: new Date() })
    .where(and(eq(reviewRequests.collection, (event.data as { collection: string }).collection), eq(reviewRequests.entryId, event.subject.id), eq(reviewRequests.status, 'pending')))
})
