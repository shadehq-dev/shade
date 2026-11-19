import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import type { Action } from '../../../kernel/actions.ts'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/locks.ts'
import { deferredContext } from './deferred.ts'
import { conflict, isShadeError, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { reasonOf } from './failure-reason.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { getEntry, lockLatestVersion, precheckPublish, publishEntry, publishEntryPrechecked, unpublishEntry, resolveModel, titleOf, type Prechecked } from '../../entries/server/index.ts'
import { getCollection } from '../../entries/shared/index.ts'
import {
  AddToReleaseInput,
  CreateReleaseInput,
  PublishReleaseInput,
  ReleaseListQuery,
  ReleaseTarget,
  UpdateReleaseInput,
  type Release,
  type ReleaseEntry,
  type ReleaseEntryAction,
  type ReleaseMembership,
  type ReleaseStatus,
  type ReleaseWithItems
} from '../shared/releases.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { releaseEntries, releases as releasesTable } from './releases.sql.ts'
import { scheduledPublications } from './scheduled-publications.sql.ts'

/*
 * Releases (decision 0012): pages and entries published or unpublished together, now or at a set time (a schedule
 * whose target is the release, decision 0012). All or nothing: every item goes live in one transaction.
 */

type Row = typeof releasesTable.$inferSelect
type ItemRow = typeof releaseEntries.$inferSelect

const actionOn = (collection: string, verb: 'read' | 'publish') =>
  `collections.${collection}.${verb}` as Action

interface ItemState { title: string, status: ReleaseEntry['status'], hasUnpublishedChanges: boolean, latestVersionId: string | null, publishedVersionId: string | null }

/** The item now. NOT_FOUND when it is gone; VALIDATION for a collection without drafts. */
async function stateOf(ctx: ServiceContext, collection: string, id: string): Promise<ItemState> {
  const config = getCollection(collection)
  if (!config) throw notFound({ key: 'publishing.errors.collectionNotFound' }, 'Collection not found')
  if (config.drafts === false) throw validation({ key: 'publishing.errors.liveNoRelease' }, 'Entries of this collection are live when saved: they cannot be in a release')
  const entry = await getEntry(ctx, collection, id)
  return {
    title: titleOf(resolveModel(collection), entry.data),
    status: entry.meta.status === 'published' ? 'published' : 'draft',
    hasUnpublishedChanges: entry.meta.hasUnpublishedChanges,
    latestVersionId: entry.meta.latestVersionId,
    publishedVersionId: entry.meta.publishedVersionId
  }
}

async function namesOf(ctx: ServiceContext, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  return teamMemberNames(ctx.db, ids)
}

const person = (names: ReadonlyMap<string, string>, id: string | null) => (id ? { id, name: names.get(id) ?? '' } : null)

/** Pending scheduled publishes per release. */
async function schedulesOf(ctx: ServiceContext, ids: readonly string[]): Promise<Map<string, { id: string, runAt: Date }>> {
  if (!ids.length) return new Map()
  const t = scheduledPublications
  const rows = await ctx.db.select({ id: t.id, targetId: t.targetId, runAt: t.runAt }).from(t)
    .where(and(eq(t.targetType, 'release'), eq(t.status, 'pending'), inArray(t.targetId, [...ids])))
  return new Map(rows.map(row => [row.targetId, { id: row.id, runAt: row.runAt }]))
}

async function releasesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Release[]> {
  const ids = rows.map(row => row.id)
  const counts = ids.length
    ? await ctx.db.select({ releaseId: releaseEntries.releaseId, n: count() }).from(releaseEntries).where(inArray(releaseEntries.releaseId, ids)).groupBy(releaseEntries.releaseId)
    : []
  const countOf = new Map(counts.map(row => [row.releaseId, Number(row.n)]))
  const schedules = await schedulesOf(ctx, ids)
  const names = await namesOf(ctx, rows.flatMap(row => [row.createdBy, row.publishedBy]))
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status as ReleaseStatus,
    itemCount: countOf.get(row.id) ?? 0,
    scheduledAt: schedules.get(row.id)?.runAt.toISOString() ?? null,
    scheduleId: schedules.get(row.id)?.id ?? null,
    error: row.error,
    createdBy: person(names, row.createdBy),
    createdAt: row.createdAt.toISOString(),
    publishedBy: person(names, row.publishedBy),
    publishedAt: row.publishedAt?.toISOString() ?? null
  }))
}

async function rowOf(ctx: ServiceContext, id: string): Promise<Row> {
  // An id that is no uuid finds nothing, as an unknown one does (never a database error).
  const key = normalizeUuid(id)
  const [row] = key ? await ctx.db.select().from(releasesTable).where(eq(releasesTable.id, key)) : []
  if (!row) throw notFound({ key: 'publishing.errors.releaseNotFound' }, 'Release not found')
  return row
}

function assertOpen(row: Row): void {
  if (row.status !== 'open') throw conflict({ key: 'publishing.errors.releasePublished' }, 'This release is already published')
}

/**
 * The release, locked for this transaction and still open: a change to it waits for a publish that holds it, and
 * then finds it published (CONFLICT), so nothing is added to, taken from or deleted with a release that went live.
 */
export async function lockOpen(tx: DbOrTx, id: string): Promise<Row> {
  const [locked] = await tx.select().from(releasesTable).where(eq(releasesTable.id, id)).for('update')
  if (!locked) throw notFound({ key: 'publishing.errors.releaseNotFound' }, 'Release not found')
  assertOpen(locked)
  return locked
}

/** The open release an item is in, read on `db` (inside a transaction: after `advisoryLock` on the item). */
async function openReleaseOf(db: DbOrTx, collection: string, id: string): Promise<{ name: string } | undefined> {
  const [row] = await db.select({ name: releasesTable.name }).from(releaseEntries)
    .innerJoin(releasesTable, eq(releasesTable.id, releaseEntries.releaseId))
    .where(and(eq(releaseEntries.collection, collection), eq(releaseEntries.entryId, id), eq(releasesTable.status, 'open')))
  return row
}

/** Open releases first (newest first), then the last 20 published. Permission: `releases.read`. */
export async function listReleases(ctx: ServiceContext, query: z.input<typeof ReleaseListQuery> = {}): Promise<Release[]> {
  assertCan(ctx.actor, 'releases.read')
  const { status } = parseInput(ReleaseListQuery, query)
  const t = releasesTable
  const open = status === 'published' ? [] : await ctx.db.select().from(t).where(eq(t.status, 'open')).orderBy(desc(t.createdAt))
  const published = status === 'open' ? [] : await ctx.db.select().from(t).where(eq(t.status, 'published')).orderBy(desc(t.publishedAt)).limit(20)
  return releasesOf(ctx, [...open, ...published])
}

/** A release with its items, in the order they were added. Permission: `releases.read`. NOT_FOUND. */
export async function getRelease(ctx: ServiceContext, id: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.read')
  const row = await rowOf(ctx, id)
  const [release] = await releasesOf(ctx, [row])
  const items = await ctx.db.select().from(releaseEntries).where(eq(releaseEntries.releaseId, id)).orderBy(asc(releaseEntries.addedAt))
  const names = await namesOf(ctx, items.map(item => item.addedBy))
  return {
    ...release!,
    items: await Promise.all(items.map(async (item): Promise<ReleaseEntry> => {
      const state = await stateOf(ctx, item.collection, item.entryId)
        .catch((): ItemState => ({ title: '', status: 'missing', hasUnpublishedChanges: false, latestVersionId: null, publishedVersionId: null }))
      return {
        id: item.id,
        collection: item.collection,
        entryId: item.entryId,
        title: state.title,
        action: item.action as ReleaseEntryAction,
        status: state.status,
        hasUnpublishedChanges: state.hasUnpublishedChanges,
        versionId: item.versionId,
        hasNewerEdits: !!item.versionId && state.status !== 'missing' && state.latestVersionId !== item.versionId,
        addedBy: person(names, item.addedBy),
        addedAt: item.addedAt.toISOString()
      }
    }))
  }
}

/** Creates an open release. Permission: `releases.manage`. Audit `releases.create`. */
export async function createRelease(ctx: ServiceContext, input: z.input<typeof CreateReleaseInput>): Promise<Release> {
  assertCan(ctx.actor, 'releases.manage')
  const { name, description } = parseInput(CreateReleaseInput, input)
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(releasesTable).values({ name, description, createdBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'releases.create', targetType: 'release', targetId: created!.id, summary: `Created the release "${name}"` })
    return created!
  })
  return (await releasesOf(ctx, [row]))[0]!
}

/** Renames an open release or changes its description. Permission: `releases.manage`. NOT_FOUND; CONFLICT when published. */
export async function updateRelease(ctx: ServiceContext, id: string, input: z.input<typeof UpdateReleaseInput>): Promise<Release> {
  assertCan(ctx.actor, 'releases.manage')
  const { name, description } = parseInput(UpdateReleaseInput, input)
  assertOpen(await rowOf(ctx, id))
  const row = await ctx.db.transaction(async (tx) => {
    const [updated] = await tx.update(releasesTable).set({ name, description }).where(and(eq(releasesTable.id, id), eq(releasesTable.status, 'open'))).returning()
    if (!updated) throw conflict({ key: 'publishing.errors.releasePublished' }, 'This release is already published')
    await recordAudit(tx, ctx, { action: 'releases.update', targetType: 'release', targetId: id, summary: `Changed the release "${name}"` })
    return updated
  })
  return (await releasesOf(ctx, [row]))[0]!
}

/**
 * Deletes an open release; its pages and entries stay as they are, and a pending schedule is canceled.
 * Permission: `releases.manage`. NOT_FOUND; CONFLICT when published (the record stays). Audit `releases.delete`.
 */
export async function deleteRelease(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'releases.manage')
  const row = await rowOf(ctx, id)
  assertOpen(row)
  await ctx.db.transaction(async (tx) => {
    await lockOpen(tx, id)
    const s = scheduledPublications
    await tx.update(s).set({ status: 'canceled', error: 'The release was deleted', ranAt: new Date() })
      .where(and(eq(s.targetType, 'release'), eq(s.targetId, id), eq(s.status, 'pending')))
    await tx.delete(releasesTable).where(eq(releasesTable.id, id))
    await recordAudit(tx, ctx, { action: 'releases.delete', targetType: 'release', targetId: id, summary: `Deleted the release "${row.name}"` })
  })
}

/** The open release a page or entry is in, if any. Permission: `releases.read`. */
export async function releaseOfItem(ctx: ServiceContext, query: z.input<typeof ReleaseTarget>): Promise<ReleaseMembership | null> {
  assertCan(ctx.actor, 'releases.read')
  const { collection, id } = parseInput(ReleaseTarget, query)
  const i = releaseEntries
  const r = releasesTable
  const [row] = await ctx.db.select({ itemId: i.id, action: i.action, releaseId: r.id, name: r.name }).from(i)
    .innerJoin(r, eq(r.id, i.releaseId))
    .where(and(eq(i.collection, collection), eq(i.entryId, id), eq(r.status, 'open')))
  if (!row) return null
  const schedule = (await schedulesOf(ctx, [row.releaseId])).get(row.releaseId)
  return { release: { id: row.releaseId, name: row.name, scheduledAt: schedule?.runAt.toISOString() ?? null }, item: { id: row.itemId, action: row.action as ReleaseEntryAction } }
}

/**
 * Adds a page or entry to an open release, to publish or unpublish it.
 * - Permission: `releases.manage` and reading the item. NOT_FOUND (release, item); VALIDATION for a collection
 *   without drafts; CONFLICT when the release is published or the item is already in an open release.
 * - A publish keeps the latest version now: that is what goes live (decision 0012); edits made
 *   later are not part of it until the item is added again. VALIDATION when nothing was saved yet; CONFLICT when it
 *   was saved again while it was being added (the version is read again with the entry's row locked).
 * - Audit `releases.add`.
 */
export async function addToRelease(ctx: ServiceContext, releaseId: string, input: z.input<typeof AddToReleaseInput>): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.manage')
  const { collection, id, action } = parseInput(AddToReleaseInput, input)
  assertCan(ctx.actor, actionOn(collection, 'read'))
  const release = await rowOf(ctx, releaseId)
  assertOpen(release)
  const state = await stateOf(ctx, collection, id)
  const existing = await releaseOfItem(ctx, { collection, id })
  if (existing) throw conflict({ key: 'publishing.errors.alreadyInRelease', params: { release: existing.release.name } }, `Already in the release "${existing.release.name}"`)
  if (action === 'publish' && !state.latestVersionId) throw validation({ key: 'common.errors.nothingToPublish' }, 'Nothing to publish yet: save first')
  const versionId = action === 'publish' ? state.latestVersionId : null
  await ctx.db.transaction(async (tx) => {
    await lockOpen(tx, releaseId)
    // One open release per item (decision 0012 point 18): adds of the same item wait for each other, then look again.
    await advisoryLock(tx, `releases.item:${collection}:${id}`)
    const taken = await openReleaseOf(tx, collection, id)
    if (taken) throw conflict({ key: 'publishing.errors.alreadyInRelease', params: { release: taken.name } }, `Already in the release "${taken.name}"`)
    // Kept only while it is still the latest, the entry's row held until the item is in (`lockLatestVersion`).
    if (versionId && await lockLatestVersion(tx, collection, id) !== versionId) throw conflict({ key: 'publishing.errors.savedAgain' }, 'This was saved again just now: try again')
    await tx.insert(releaseEntries).values({ releaseId, collection, entryId: id, action, versionId, addedBy: teamMemberIdOf(ctx) })
    await recordAudit(tx, ctx, { action: 'releases.add', targetType: collection, targetId: id, summary: `Added "${state.title}" to the release "${release.name}" (${action})`, meta: { releaseId, action } })
  })
  return getRelease(ctx, releaseId)
}

/** Takes an item out of an open release. Permission: `releases.manage`. NOT_FOUND; CONFLICT when published. Audit `releases.remove`. */
export async function removeFromRelease(ctx: ServiceContext, releaseId: string, itemId: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.manage')
  const release = await rowOf(ctx, releaseId)
  assertOpen(release)
  const i = releaseEntries
  await ctx.db.transaction(async (tx) => {
    await lockOpen(tx, releaseId)
    const key = normalizeUuid(itemId)
    const [removed] = key ? await tx.delete(i).where(and(eq(i.id, key), eq(i.releaseId, releaseId))).returning() : []
    if (!removed) throw notFound({ key: 'publishing.errors.notInRelease' }, 'This page or entry is not in the release')
    await recordAudit(tx, ctx, { action: 'releases.remove', targetType: removed.collection, targetId: removed.entryId, summary: `Removed an item from the release "${release.name}"`, meta: { releaseId } })
  })
  return getRelease(ctx, releaseId)
}

/** Whether a publish item is live already as it would put it (the version kept when it was added; older rows have none: the latest then). */
const isLive = (item: ItemRow, state: ItemState) => state.status === 'published' && state.publishedVersionId === (item.versionId ?? state.latestVersionId)

/** A refusal (a `ShadeError`) is left out, for the transaction to give again with its reason; anything else (the database) is thrown. */
const refusedAsNull = (error: unknown): null => {
  if (isShadeError(error)) return null
  throw error
}

/**
 * The prechecks of the release's publish items (decision 0013), run before its transaction so slow checks (the website's
 * accessibility check) hold no lock and no connection while they run; by item id. An item whose prechecks failed is
 * left out: in the transaction its publish runs them again, and refuses as quickly (no version, an invalid one).
 */
async function precheckItems(ctx: ServiceContext, items: readonly ItemRow[]): Promise<Map<string, Prechecked | null>> {
  const prechecked = new Map<string, Prechecked | null>()
  for (const item of items) {
    if (item.action !== 'publish') continue
    // One that can't be read now (gone, not the caller's) fails in the transaction, with its reason.
    const state = await stateOf(ctx, item.collection, item.entryId).catch(refusedAsNull)
    if (!state || state.status === 'missing' || isLive(item, state)) continue
    const found = await precheckPublish(ctx, item.collection, item.entryId, item.versionId ? { versionId: item.versionId } : {}).then(result => ({ result }), refusedAsNull)
    if (found) prechecked.set(item.id, found.result)
  }
  return prechecked
}

/** Runs one item inside the release's transaction (as a savepoint), with its prechecks. Skips what is already in the wanted state. */
async function runItem(ctx: ServiceContext, item: ItemRow, note: string, prechecked: ReadonlyMap<string, Prechecked | null>): Promise<void> {
  const state = await stateOf(ctx, item.collection, item.entryId)
  if (item.action === 'publish') {
    if (isLive(item, state)) return
    const input = { note, ...(item.versionId ? { versionId: item.versionId } : {}) }
    if (prechecked.has(item.id)) await publishEntryPrechecked(ctx, item.collection, item.entryId, input, prechecked.get(item.id)!)
    else await publishEntry(ctx, item.collection, item.entryId, input)
    return
  }
  if (state.status !== 'published') return
  await unpublishEntry(ctx, item.collection, item.entryId)
}

/**
 * Publishes a release: every item published or unpublished in one transaction, all or nothing.
 * - Permission: `releases.manage`, and each item's publish permission (checked by its publish service).
 *   NOT_FOUND; CONFLICT when already published; VALIDATION when it is empty, or when any item cannot go live: then
 *   nothing changed, the issues name each failing item (path = its id), and the release keeps the reason in `error`.
 * - The items' publish prechecks (the website's accessibility check) run first, before the transaction, so they hold
 *   no lock on the release or its items; CONFLICT when its items changed meanwhile (and nothing is published).
 * - The items' rebuild requests run, and their events are delivered, once the transaction committed; a pending schedule is marked done.
 * - Audit `releases.publish`, plus each item's own publish entry noted with the release's name.
 */
export async function publishRelease(ctx: ServiceContext, id: string, input: z.input<typeof PublishReleaseInput> = {}): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.manage')
  const { note } = parseInput(PublishReleaseInput, input)
  const release = await rowOf(ctx, id)
  assertOpen(release)

  const failures: { path: string, message: string }[] = []
  const itemNote = `Release "${release.name}"${note ? `: ${note}` : ''}`
  const itemsOf = (db: DbOrTx) => db.select().from(releaseEntries).where(eq(releaseEntries.releaseId, id)).orderBy(asc(releaseEntries.addedAt))
  const fingerprint = (items: readonly ItemRow[]) => JSON.stringify(items.map(item => [item.id, item.action, item.versionId]).sort())
  const before = await itemsOf(ctx.db)
  const prechecked = await precheckItems(ctx, before)
  let flush = async () => {}
  try {
    await inTransaction(ctx, async ({ db: tx }) => {
      await lockOpen(tx, id)
      const items = await itemsOf(tx)
      if (!items.length) throw validation({ key: 'publishing.errors.releaseEmpty' }, 'Add a page or entry to the release first')
      // Its items as they were checked, or none of them goes live.
      if (fingerprint(items) !== fingerprint(before)) throw conflict({ key: 'publishing.errors.releaseChanged' }, 'The release changed while its items were being checked: publish it again')

      // The publish services run on this transaction (theirs become savepoints); rebuilds and event deliveries wait for the commit.
      const deferred = deferredContext(ctx, tx)
      flush = deferred.flush
      const inner = deferred.inner
      for (const item of items) {
        try {
          await runItem(inner, item, itemNote, prechecked)
        } catch (cause) {
          const title = await stateOf(inner, item.collection, item.entryId).then(state => state.title, () => '')
          failures.push({ path: item.id, message: `${title || item.entryId}: ${reasonOf(cause)}` })
        }
      }
      if (failures.length) throw validation({ key: 'publishing.errors.nothingPublished' }, 'Nothing was published: some pages or entries cannot go live yet', failures)

      await tx.update(releasesTable).set({ status: 'published', error: null, publishedBy: teamMemberIdOf(ctx), publishedAt: new Date() }).where(eq(releasesTable.id, id))
      const s = scheduledPublications
      // Also one the scheduler claimed: the outcome commits with the publish, so a run after a crash finds nothing to do.
      await tx.update(s).set({ status: 'done', ranAt: new Date() }).where(and(eq(s.targetType, 'release'), eq(s.targetId, id), inArray(s.status, ['pending', 'running'])))
      await recordAudit(tx, ctx, { action: 'releases.publish', targetType: 'release', targetId: id, summary: `Published the release "${release.name}" (${items.length} item(s))${note ? `: ${note}` : ''}`, meta: { items: items.length, ...(note ? { note } : {}) } })
    })
  } catch (error) {
    // Only on a release still open: one another publish put live meanwhile keeps no error of this one.
    if (failures.length) await ctx.db.update(releasesTable).set({ error: failures.map(failure => failure.message).join('\n').slice(0, 2000) }).where(and(eq(releasesTable.id, id), eq(releasesTable.status, 'open')))
    throw error
  }
  await flush()
  return getRelease(ctx, id)
}
