import { and, count, desc, eq, getTableName, inArray, lt } from 'drizzle-orm'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertSignedIn, can as allowed, entryLimitOf } from '../../../kernel/permissions.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import type { Action } from '../../../kernel/actions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { purgeExpiredMedia, purgeMedia, trashedMedia } from '../../media/server/index.ts'
import { registerRetention, retentionDays } from '../../retention/server/index.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { getCollection, listCollections } from '../shared/index.ts'
import type { Entry } from '../shared/entries.ts'
import { TrashQuery, type EmptyTrashResult, type TrashItem } from '../shared/trash.ts'
import { announce, rebuildReason, userIdOf } from './announce.ts'
import { can, idColumn, keyOf, lockAnyRow, lockRow, readEntry, type Key } from './entry-rows.ts'
import { loadData } from './mapping.ts'
import { column, resolveModel, type Model } from './model.ts'
import { collectReferences, findReferrers, missingReferenceIssues } from './refs.ts'
import { titleOf } from './title.ts'
import { entryTrash } from './trash.sql.ts'
import { assertWithinLimit, forgetEntryGroups, limitedIds } from './entry-groups.ts'
import { forgetOutdated } from './translation-state.ts'

/*
 * The trash (decision 0005 point 14). Deleting an entry moves it here: it is unpublished, and every read but the trash's
 * own leaves it out (`notTrashed`, `lockRow`), while its rows, versions and translations stay. Restoring gives it back
 * as a draft; deleting it forever removes it. Permission: the collection's `delete` action for all three. The Trash
 * screen lists entries and media together, and retention's `trash` kind empties it after its period.
 */

/** Retention's kind for the trash, and how long it waits by default. */
export const TRASH_RETENTION = 'trash'
const DAY_MS = 24 * 60 * 60 * 1000
/** The most items one "Empty trash" deletes; the rest stay for the next. */
const EMPTY_AT_ONCE = 500

const notFoundIn = (model: Model) => notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)

/**
 * Moves an entry to the trash (what deleting an entry does).
 * - Permission: delete. NOT_FOUND (also when it is in the trash already). Singletons cannot be deleted (VALIDATION).
 * - CONFLICT while entries outside the trash refer to it (relations, page links, links inside json fields, in working
 *   copies or published versions), listing them.
 * - Unpublishes it, and asks for a rebuild when it was live (or is live without drafts). Its title is kept for the
 *   Trash screen. Audit `collections.<slug>.trash`.
 * - After commit, `entry.deleted` (its addresses, reviews and search rows go) and the hook `onEntryDelete`.
 */
export async function deleteEntry(ctx: ServiceContext, slug: string, id: string): Promise<void> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  return trash(ctx, model, id, true)
}

/** `deleteEntry` without its permission check; `hooks: false` for the facades, which run them themselves. */
export async function trash(ctx: ServiceContext, model: Model, id: string, hooks: boolean): Promise<void> {
  const slug = model.slug
  if (model.singleton) throw validation({ key: 'entries.errors.cannotDelete', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} cannot be deleted`)
  const key = keyOf(model, id)

  let wasLive = false
  let title = ''
  let last: Record<string, unknown> = {}
  await ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFoundIn(model)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const referrers = await findReferrers(tx, slug, String(key))
    if (referrers.length) {
      throw conflict({ key: 'entries.errors.stillUsed', params: { item: model.config.labels.singular.toLowerCase(), referrers: referrers.join(', ') } }, `This ${model.config.labels.singular.toLowerCase()} is still used by ${referrers.join(', ')}. Remove those references first.`)
    }
    const [data] = await loadData(tx, model.main, model.fields, [row])
    last = data!
    title = titleOf(model, data!)
    wasLive = model.drafts ? !!row.publishedVersionId : true
    if (model.drafts && row.publishedVersionId) {
      await tx.update(model.main.table)
        .set({ publishedVersionId: null, publishedAt: null, status: 'draft', updatedBy: userIdOf(ctx) } as never)
        .where(eq(idColumn(model), key))
    }
    await tx.insert(entryTrash).values({ collection: slug, entryId: String(key), title, deletedBy: userIdOf(ctx) })
    await recordAudit(tx, ctx, {
      action: `collections.${slug}.trash`,
      targetType: slug,
      targetId: String(key),
      summary: `Moved ${model.config.labels.singular.toLowerCase()} "${title}" to the trash`,
      meta: { title }
    })
  })
  if (wasLive && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'delete', title), ctx.actor?.id)
  await announce(ctx, 'entry.deleted', { collection: slug, id: String(key), data: last })
  if (hooks) await ctx.hooks.run(ctx, 'onEntryDelete', { collection: slug, id: String(key) })
}

/** The entry's trash row, locked until `tx` commits; NOT_FOUND when it isn't in the trash. */
async function lockTrashRow(tx: DbOrTx, model: Model, key: Key): Promise<typeof entryTrash.$inferSelect> {
  const [row] = await tx.select().from(entryTrash).where(and(eq(entryTrash.collection, model.slug), eq(entryTrash.entryId, String(key)))).for('update')
  if (!row) throw notFoundIn(model)
  return row
}

/**
 * Puts an entry in the trash back, as it was when it went, with every version, as a draft (a collection without drafts
 * is live again, with a rebuild).
 * - Permission: delete. NOT_FOUND when it isn't in the trash.
 * - CONFLICT while it uses something that is in the trash (or gone): that is restored first.
 * - Audit `collections.<slug>.untrash`. After commit `entry.saved` (search indexes it again) and the hook `onEntrySave`.
 */
export async function restoreEntry(ctx: ServiceContext, slug: string, id: string): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  const key = keyOf(model, id)
  const entry = await ctx.db.transaction(async (tx) => {
    const trashed = await lockTrashRow(tx, model, key)
    const row = await lockAnyRow(tx, model, key)
    if (!row) throw notFoundIn(model)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const [data] = await loadData(tx, model.main, model.fields, [row])
    if ((await missingReferenceIssues(tx, collectReferences(model.fields, data!))).length) {
      throw conflict({ key: 'entries.errors.usesTrashed', params: { item: model.config.labels.singular.toLowerCase() } }, `This ${model.config.labels.singular.toLowerCase()} uses something that is in the trash. Restore that first.`)
    }
    await tx.delete(entryTrash).where(and(eq(entryTrash.collection, slug), eq(entryTrash.entryId, trashed.entryId)))
    await recordAudit(tx, ctx, {
      action: `collections.${slug}.untrash`,
      targetType: slug,
      targetId: String(key),
      summary: `Restored ${model.config.labels.singular.toLowerCase()} "${trashed.title}" from the trash`,
      meta: { title: trashed.title }
    })
    return (await readEntry(tx, model, key))!
  })
  await announce(ctx, 'entry.saved', { collection: slug, entry })
  await ctx.hooks.run(ctx, 'onEntrySave', { collection: slug, entry })
  if (!model.drafts && model.config.publicApi) ctx.rebuild.request(rebuildReason(model, 'restore', titleOf(model, entry.data)), ctx.actor?.id)
  return entry
}

/**
 * Deletes an entry in the trash forever, in `tx`: its row, and with it its versions, items and translations (cascade).
 * CONFLICT while anything refers to it, entries in the trash included (their rows still hold the reference).
 */
async function purgeIn(tx: DbOrTx, model: Model, key: Key): Promise<string> {
  const trashed = await lockTrashRow(tx, model, key)
  const referrers = await findReferrers(tx, model.slug, String(key), { trashed: true })
  if (referrers.length) {
    throw conflict({ key: 'entries.errors.stillUsed', params: { item: model.config.labels.singular.toLowerCase(), referrers: referrers.join(', ') } }, `This ${model.config.labels.singular.toLowerCase()} is still used by ${referrers.join(', ')}. Remove those references first.`)
  }
  await tx.delete(model.main.table).where(eq(idColumn(model), key))
  await forgetEntryGroups(tx, model.slug, key)
  await forgetOutdated(tx, model.slug, key)
  await tx.delete(entryTrash).where(and(eq(entryTrash.collection, model.slug), eq(entryTrash.entryId, trashed.entryId)))
  return trashed.title
}

/** Deletes an entry in the trash forever. Permission: delete. NOT_FOUND, CONFLICT as `purgeIn`. Audit `collections.<slug>.purge`. */
export async function purgeEntry(ctx: ServiceContext, slug: string, id: string): Promise<void> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  const key = keyOf(model, id)
  await ctx.db.transaction(async (tx) => {
    const row = await lockAnyRow(tx, model, key)
    if (row) await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const title = await purgeIn(tx, model, key)
    await recordAudit(tx, ctx, {
      action: `collections.${model.slug}.purge`,
      targetType: model.slug,
      targetId: String(key),
      summary: `Deleted ${model.config.labels.singular.toLowerCase()} "${title}" forever`,
      meta: { title }
    })
  })
}

/** The collections whose entries the actor may delete (and so find in the trash). */
function deletableCollections(ctx: ServiceContext): string[] {
  return listCollections().filter(collection => !collection.singleton && allowed(ctx.actor, `collections.${collection.slug}.delete` as Action)).map(collection => collection.slug)
}

/**
 * The trash: entries and media together, most recently deleted first, or one `type`. Only what the team member may
 * delete: entries of the collections they hold `delete` on, media with `media.delete`. Signed in (UNAUTHORIZED).
 */
export async function listTrash(ctx: ServiceContext, query: Partial<TrashQuery>): Promise<Paginated<TrashItem>> {
  assertSignedIn(ctx.actor)
  const { page, perPage, type } = parseInput(TrashQuery, query)
  // The first `page * perPage` of each, merged: a page of both in order (the trash holds the trash's period at most).
  const wanted = page * perPage
  const slugs = type === 'media' ? [] : deletableCollections(ctx)
  const withMedia = type !== 'entry' && allowed(ctx.actor, 'media.delete')
  const inSlugs = inArray(entryTrash.collection, slugs.length ? slugs : [''])
  const [entryRows, [entryTotal], media] = await Promise.all([
    slugs.length ? ctx.db.select().from(entryTrash).where(inSlugs).orderBy(desc(entryTrash.deletedAt), desc(entryTrash.entryId)).limit(wanted) : [],
    slugs.length ? ctx.db.select({ value: count() }).from(entryTrash).where(inSlugs) : [{ value: 0 }],
    withMedia ? trashedMedia(ctx.db, wanted) : { items: [], total: 0 }
  ])
  const merged = [
    ...entryRows.map(row => ({ type: 'entry' as const, collection: row.collection, id: row.entryId, title: row.title, deletedAt: row.deletedAt, deletedBy: row.deletedBy })),
    ...media.items.map(item => ({ type: 'media' as const, collection: null, id: item.id, title: item.filename, deletedAt: item.deletedAt, deletedBy: item.deletedBy }))
  ].sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime()).slice((page - 1) * perPage, wanted)
  const names = await teamMemberNames(ctx.db, merged.map(item => item.deletedBy))
  const days = await retentionDays(ctx.db, TRASH_RETENTION)
  const limited = await limitedInTrash(ctx, merged.filter(item => item.type === 'entry'))
  return {
    items: merged.map(item => ({
      ...item,
      ...(item.type === 'entry' && limited.has(`${item.collection}/${item.id}`) ? { limited: true as const } : {}),
      collectionLabel: item.collection ? getCollection(item.collection)?.labels.singular ?? item.collection : null,
      deletedAt: item.deletedAt.toISOString(),
      deletedBy: item.deletedBy ? names.get(item.deletedBy) ?? null : null,
      purgeAt: new Date(item.deletedAt.getTime() + days * DAY_MS).toISOString()
    })),
    total: (entryTotal?.value ?? 0) + media.total,
    page,
    perPage
  }
}

/**
 * The entries among `items` (by `<collection>/<id>`) the actor's entry limit leaves out (decision 0006 point 17): in the
 * trash, but not theirs to restore or delete forever.
 */
async function limitedInTrash(ctx: ServiceContext, items: readonly { collection: string | null, id: string }[]): Promise<Set<string>> {
  const limited = new Set<string>()
  for (const slug of new Set(items.map(item => item.collection!))) {
    if (!entryLimitOf(ctx.actor, slug)) continue
    const model = resolveModel(slug)
    const ids = items.filter(item => item.collection === slug).map(item => item.id)
    const rows = await ctx.db.select({ id: idColumn(model), createdBy: column(model.main.table, 'created_by') }).from(model.main.table).where(inArray(idColumn(model), ids)) as { id: Key, createdBy: string | null }[]
    for (const id of await limitedIds(ctx, ctx.db, model, rows.map(row => ({ id: String(row.id), createdBy: row.createdBy })))) limited.add(`${slug}/${id}`)
  }
  return limited
}

/**
 * Empties the trash: deletes forever what the team member may delete, up to EMPTY_AT_ONCE items, each as
 * `purgeEntry` and `purgeMedia` do (audited one by one). What is still used stays, and is counted as kept.
 */
export async function emptyTrash(ctx: ServiceContext): Promise<EmptyTrashResult> {
  assertSignedIn(ctx.actor)
  const items: TrashItem[] = []
  let total = 0
  for (let page = 1; items.length < EMPTY_AT_ONCE; page++) {
    const found = await listTrash(ctx, { page, perPage: 100 })
    total = found.total
    items.push(...found.items)
    if (found.items.length < 100) break
  }
  let deleted = 0
  let waiting = items.slice(0, EMPTY_AT_ONCE)
  // Again while a pass deletes something: what is used only by another item in the trash goes once that one has.
  for (let progress = true; progress && waiting.length;) {
    const still: TrashItem[] = []
    for (const item of waiting) {
      try {
        if (item.type === 'media') await purgeMedia(ctx, item.id)
        else await purgeEntry(ctx, item.collection!, item.id)
        deleted++
      } catch (error) {
        // Still used: it stays. Gone meanwhile (deleted or restored by someone else): nothing to do. Outside the member's
        // entry limit (decision 0006 point 17): it stays, kept.
        const code = (error as { code?: string }).code
        if (code === 'FORBIDDEN') continue
        if (code === 'CONFLICT') still.push(item)
        else if (code !== 'NOT_FOUND') throw error
      }
    }
    progress = still.length < waiting.length
    waiting = still
  }
  return { deleted, kept: Math.max(0, total - deleted) }
}

// The trash's period (Dimitri, 14 November 2026): 30 days by default, set by admins under Retention. Entries first, so
// media used only by an entry that goes in the same run goes too. Each item in a savepoint of its own: one still used
// stays for a later run, and the others still go.
registerRetention({
  key: TRASH_RETENTION,
  label: 'retention.kinds.trash',
  help: 'retention.kinds.trashHelp',
  defaultDays: 30,
  minDays: 1,
  purge: async (db, before) => {
    let deleted = 0
    // A collection not loaded now (its plugin switched off) keeps its trash until it is back.
    let waiting = (await db.select().from(entryTrash).where(lt(entryTrash.deletedAt, before))).filter(row => getCollection(row.collection))
    // Again while a pass deletes something: an entry used only by another expired one goes once that one has.
    for (let progress = true; progress && waiting.length;) {
      const still: typeof waiting = []
      for (const row of waiting) {
        const model = resolveModel(row.collection)
        try {
          await db.transaction(savepoint => purgeIn(savepoint, model, keyOf(model, row.entryId)))
          deleted++
        } catch (error) {
          if ((error as { code?: string }).code !== 'CONFLICT') throw error
          still.push(row)
        }
      }
      progress = still.length < waiting.length
      waiting = still
    }
    return deleted + await purgeExpiredMedia(db, before)
  }
})

/** The slugs of a plugin's collections. */
const collectionsOf = (plugin: string) => installedPlugins().find(candidate => candidate.name === plugin)?.collections?.map(collection => collection.slug) ?? []

// A plugin's entries in the trash are backed up and forgotten with its collections when it is uninstalled.
registerPluginOwnedData({
  key: 'trash',
  backup: async (db, plugin): Promise<Record<string, unknown[]>> => {
    const slugs = collectionsOf(plugin)
    return slugs.length ? { [getTableName(entryTrash)]: await db.select().from(entryTrash).where(inArray(entryTrash.collection, slugs)) } : {}
  },
  forget: async (tx, plugin): Promise<Record<string, number>> => {
    const slugs = collectionsOf(plugin)
    if (!slugs.length) return {}
    const gone = await tx.delete(entryTrash).where(inArray(entryTrash.collection, slugs)).returning({ id: entryTrash.entryId })
    return gone.length ? { trash: gone.length } : {}
  }
})
