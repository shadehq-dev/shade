import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import type { Action } from '../../../platform/actions'
import type { ServiceContext } from '../../../platform/context'
import { tables, type Database } from '../../../platform/db'
import type { HookRunner } from '../../../platform/hooks'
import { conflict, isShadeError, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { recordAudit, SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { getEntry, publishEntry, unpublishEntry } from '../../entries/server/collections'
import { resolveModel } from '../../entries/server/model'
import { titleOf } from '../../entries/server/refs'
import { getCollection } from '../../entries/shared'
import { getPage, publishPage, unpublishPage } from '../../pages/server/pages'
import {
  AddToReleaseInput,
  CreateReleaseInput,
  PublishReleaseInput,
  ReleaseListQuery,
  ReleaseTarget,
  UpdateReleaseInput,
  type Release,
  type ReleaseItem,
  type ReleaseItemAction,
  type ReleaseMembership,
  type ReleaseStatus,
  type ReleaseWithItems
} from '../shared/releases'

/*
 * Releases (decision 0038): pages and entries published or unpublished together, now or at a set time (a schedule
 * whose target is the release, decision 0035). All or nothing: every item goes live in one transaction.
 */

type Row = typeof tables.releases.$inferSelect
type ItemRow = typeof tables.releaseItems.$inferSelect

const userIdOf = (ctx: ServiceContext) => (ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null)
const actionOn = (collection: string, verb: 'read' | 'publish') =>
  (collection === 'pages' ? `pages.${verb}` : `collections.${collection}.${verb}`) as Action

interface ItemState { title: string, status: ReleaseItem['status'], hasUnpublishedChanges: boolean }

/** The item now. NOT_FOUND when it is gone; VALIDATION for a collection without drafts. */
async function stateOf(ctx: ServiceContext, collection: string, id: string): Promise<ItemState> {
  if (collection === 'pages') {
    const page = await getPage(ctx, id)
    return { title: page.title, status: page.status === 'published' ? 'published' : 'draft', hasUnpublishedChanges: page.hasUnpublishedChanges }
  }
  const config = getCollection(collection)
  if (!config) throw notFound('Collection not found')
  if (config.drafts === false) throw validation('Entries of this collection are live when saved: they cannot be in a release')
  const entry = await getEntry(ctx, collection, id)
  return { title: titleOf(resolveModel(collection), entry.data), status: entry.meta.status === 'published' ? 'published' : 'draft', hasUnpublishedChanges: entry.meta.hasUnpublishedChanges }
}

async function namesOf(ctx: ServiceContext, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))]
  if (!unique.length) return new Map()
  const users = await ctx.db.select({ id: tables.users.id, name: tables.users.name }).from(tables.users).where(inArray(tables.users.id, unique))
  return new Map(users.map(user => [user.id, user.name]))
}

const person = (names: ReadonlyMap<string, string>, id: string | null) => (id ? { id, name: names.get(id) ?? '' } : null)

/** Pending scheduled publishes per release. */
async function schedulesOf(ctx: ServiceContext, ids: readonly string[]): Promise<Map<string, { id: string, runAt: Date }>> {
  if (!ids.length) return new Map()
  const t = tables.scheduledPublications
  const rows = await ctx.db.select({ id: t.id, targetId: t.targetId, runAt: t.runAt }).from(t)
    .where(and(eq(t.targetType, 'release'), eq(t.status, 'pending'), inArray(t.targetId, [...ids])))
  return new Map(rows.map(row => [row.targetId, { id: row.id, runAt: row.runAt }]))
}

async function releasesOf(ctx: ServiceContext, rows: readonly Row[]): Promise<Release[]> {
  const ids = rows.map(row => row.id)
  const counts = ids.length
    ? await ctx.db.select({ releaseId: tables.releaseItems.releaseId, n: count() }).from(tables.releaseItems).where(inArray(tables.releaseItems.releaseId, ids)).groupBy(tables.releaseItems.releaseId)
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
  const [row] = await ctx.db.select().from(tables.releases).where(eq(tables.releases.id, id))
  if (!row) throw notFound('Release not found')
  return row
}

function assertOpen(row: Row): void {
  if (row.status !== 'open') throw conflict('This release is already published')
}

/** Open releases first (newest first), then the last 20 published. Permission: `releases.read`. */
export async function listReleases(ctx: ServiceContext, query: z.input<typeof ReleaseListQuery> = {}): Promise<Release[]> {
  assertCan(ctx.actor, 'releases.read')
  const { status } = parseInput(ReleaseListQuery, query)
  const t = tables.releases
  const open = status === 'published' ? [] : await ctx.db.select().from(t).where(eq(t.status, 'open')).orderBy(desc(t.createdAt))
  const published = status === 'open' ? [] : await ctx.db.select().from(t).where(eq(t.status, 'published')).orderBy(desc(t.publishedAt)).limit(20)
  return releasesOf(ctx, [...open, ...published])
}

/** A release with its items, in the order they were added. Permission: `releases.read`. NOT_FOUND. */
export async function getRelease(ctx: ServiceContext, id: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.read')
  const row = await rowOf(ctx, id)
  const [release] = await releasesOf(ctx, [row])
  const items = await ctx.db.select().from(tables.releaseItems).where(eq(tables.releaseItems.releaseId, id)).orderBy(asc(tables.releaseItems.addedAt))
  const names = await namesOf(ctx, items.map(item => item.addedBy))
  return {
    ...release!,
    items: await Promise.all(items.map(async (item): Promise<ReleaseItem> => {
      const state = await stateOf(ctx, item.collection, item.entryId)
        .catch((): ItemState => ({ title: '', status: 'missing', hasUnpublishedChanges: false }))
      return {
        id: item.id,
        collection: item.collection,
        entryId: item.entryId,
        title: state.title,
        action: item.action as ReleaseItemAction,
        status: state.status,
        hasUnpublishedChanges: state.hasUnpublishedChanges,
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
    const [created] = await tx.insert(tables.releases).values({ name, description, createdBy: userIdOf(ctx) }).returning()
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
    const [updated] = await tx.update(tables.releases).set({ name, description }).where(and(eq(tables.releases.id, id), eq(tables.releases.status, 'open'))).returning()
    if (!updated) throw conflict('This release is already published')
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
    const s = tables.scheduledPublications
    await tx.update(s).set({ status: 'canceled', error: 'The release was deleted', ranAt: new Date() })
      .where(and(eq(s.targetType, 'release'), eq(s.targetId, id), eq(s.status, 'pending')))
    await tx.delete(tables.releases).where(eq(tables.releases.id, id))
    await recordAudit(tx, ctx, { action: 'releases.delete', targetType: 'release', targetId: id, summary: `Deleted the release "${row.name}"` })
  })
}

/** The open release a page or entry is in, if any. Permission: `releases.read`. */
export async function releaseOfItem(ctx: ServiceContext, query: z.input<typeof ReleaseTarget>): Promise<ReleaseMembership | null> {
  assertCan(ctx.actor, 'releases.read')
  const { collection, id } = parseInput(ReleaseTarget, query)
  const i = tables.releaseItems
  const r = tables.releases
  const [row] = await ctx.db.select({ itemId: i.id, action: i.action, releaseId: r.id, name: r.name }).from(i)
    .innerJoin(r, eq(r.id, i.releaseId))
    .where(and(eq(i.collection, collection), eq(i.entryId, id), eq(r.status, 'open')))
  if (!row) return null
  const schedule = (await schedulesOf(ctx, [row.releaseId])).get(row.releaseId)
  return { release: { id: row.releaseId, name: row.name, scheduledAt: schedule?.runAt.toISOString() ?? null }, item: { id: row.itemId, action: row.action as ReleaseItemAction } }
}

/**
 * Adds a page or entry to an open release, to publish or unpublish it.
 * - Permission: `releases.manage` and reading the item. NOT_FOUND (release, item); VALIDATION for a collection
 *   without drafts; CONFLICT when the release is published or the item is already in an open release.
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
  if (existing) throw conflict(`Already in the release "${existing.release.name}"`)
  await ctx.db.transaction(async (tx) => {
    await tx.insert(tables.releaseItems).values({ releaseId, collection, entryId: id, action, addedBy: userIdOf(ctx) })
    await recordAudit(tx, ctx, { action: 'releases.add', targetType: collection, targetId: id, summary: `Added "${state.title}" to the release "${release.name}" (${action})`, meta: { releaseId, action } })
  })
  return getRelease(ctx, releaseId)
}

/** Takes an item out of an open release. Permission: `releases.manage`. NOT_FOUND; CONFLICT when published. Audit `releases.remove`. */
export async function removeFromRelease(ctx: ServiceContext, releaseId: string, itemId: string): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.manage')
  const release = await rowOf(ctx, releaseId)
  assertOpen(release)
  const i = tables.releaseItems
  await ctx.db.transaction(async (tx) => {
    const [removed] = await tx.delete(i).where(and(eq(i.id, itemId), eq(i.releaseId, releaseId))).returning()
    if (!removed) throw notFound('This page or entry is not in the release')
    await recordAudit(tx, ctx, { action: 'releases.remove', targetType: removed.collection, targetId: removed.entryId, summary: `Removed an item from the release "${release.name}"`, meta: { releaseId } })
  })
  return getRelease(ctx, releaseId)
}

/** Why an item failed, in one line. */
function reasonOf(error: unknown): string {
  if (isShadeError(error)) {
    const issues = error.issues?.map(issue => issue.message).filter(Boolean) ?? []
    return [error.message, ...issues].join(' ').slice(0, 300)
  }
  return 'Publishing failed'
}

/** Runs one item inside the release's transaction (as a savepoint). Skips what is already in the wanted state. */
async function runItem(ctx: ServiceContext, item: ItemRow, note: string): Promise<void> {
  const state = await stateOf(ctx, item.collection, item.entryId)
  if (item.action === 'publish') {
    if (state.status === 'published' && !state.hasUnpublishedChanges) return
    if (item.collection === 'pages') await publishPage(ctx, item.entryId, { note })
    else await publishEntry(ctx, item.collection, item.entryId, { note })
    return
  }
  if (state.status !== 'published') return
  if (item.collection === 'pages') await unpublishPage(ctx, item.entryId)
  else await unpublishEntry(ctx, item.collection, item.entryId)
}

/**
 * Publishes a release: every item published or unpublished in one transaction, all or nothing.
 * - Permission: `releases.manage`, and each item's publish permission (checked by its publish service).
 *   NOT_FOUND; CONFLICT when already published; VALIDATION when it is empty, or when any item cannot go live: then
 *   nothing changed, the issues name each failing item (path = its id), and the release keeps the reason in `error`.
 * - The items' deploy requests and hooks run once the transaction committed; a pending schedule is marked done.
 * - Audit `releases.publish`, plus each item's own publish entry noted with the release's name.
 */
export async function publishRelease(ctx: ServiceContext, id: string, input: z.input<typeof PublishReleaseInput> = {}): Promise<ReleaseWithItems> {
  assertCan(ctx.actor, 'releases.manage')
  const { note } = parseInput(PublishReleaseInput, input)
  const release = await rowOf(ctx, id)
  assertOpen(release)

  const deploys: [string, string | null | undefined][] = []
  const hooks: Parameters<HookRunner['run']>[] = []
  const failures: { path: string, message: string }[] = []
  const itemNote = `Release "${release.name}"${note ? `: ${note}` : ''}`
  try {
    await ctx.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(tables.releases).where(eq(tables.releases.id, id)).for('update')
      if (!locked) throw notFound('Release not found')
      assertOpen(locked)
      const items = await tx.select().from(tables.releaseItems).where(eq(tables.releaseItems.releaseId, id)).orderBy(asc(tables.releaseItems.addedAt))
      if (!items.length) throw validation('Add a page or entry to the release first')

      // The publish services run on this transaction (theirs become savepoints); deploys and hooks wait for the commit.
      // Without spreading: the context's lazy parts stay lazy.
      const inner = Object.create(ctx, {
        db: { value: tx as unknown as Database },
        deploy: { value: { request: (reason: string, actorId?: string | null) => void deploys.push([reason, actorId]), flush: async () => {} } },
        hooks: { value: { run: async (...args: Parameters<HookRunner['run']>) => void hooks.push(args) } }
      }) as ServiceContext
      for (const item of items) {
        try {
          await runItem(inner, item, itemNote)
        } catch (cause) {
          const title = await stateOf(inner, item.collection, item.entryId).then(state => state.title, () => '')
          failures.push({ path: item.id, message: `${title || item.entryId}: ${reasonOf(cause)}` })
        }
      }
      if (failures.length) throw validation('Nothing was published: some pages or entries cannot go live yet', failures)

      await tx.update(tables.releases).set({ status: 'published', error: null, publishedBy: userIdOf(ctx), publishedAt: new Date() }).where(eq(tables.releases.id, id))
      const s = tables.scheduledPublications
      await tx.update(s).set({ status: 'done', ranAt: new Date() }).where(and(eq(s.targetType, 'release'), eq(s.targetId, id), eq(s.status, 'pending')))
      await recordAudit(tx, ctx, { action: 'releases.publish', targetType: 'release', targetId: id, summary: `Published the release "${release.name}" (${items.length} item(s))${note ? `: ${note}` : ''}`, meta: { items: items.length, ...(note ? { note } : {}) } })
    })
  } catch (error) {
    if (failures.length) await ctx.db.update(tables.releases).set({ error: failures.map(failure => failure.message).join('\n').slice(0, 2000) }).where(eq(tables.releases.id, id))
    throw error
  }
  for (const [reason, actorId] of deploys) ctx.deploy.request(reason, actorId)
  for (const [, name, payload] of hooks) await ctx.hooks.run(ctx, name, payload as never)
  return getRelease(ctx, id)
}
