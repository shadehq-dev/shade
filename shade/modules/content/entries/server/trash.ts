import { and, count, desc, eq, getTableName, inArray, lt } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, validation } from '../../../../kernel/errors.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { entryLimitOf, getCollection } from '../shared/index.ts'
import type { Entry } from '../shared/entries.ts'
import { accountIdOf } from './announce.ts'
import { can, idColumn, keyOf, lockAnyRow, lockRow, readEntry, toEntry, type Key } from './entry-rows.ts'
import { emitEntryEvent } from './events.ts'
import { loadData } from './mapping.ts'
import { column, resolveModel, type Model } from './model.ts'
import { collectReferences, findReferrers, missingReferenceIssues } from './refs.ts'
import { deleteReferences } from '../../../../kernel/references/index.ts'
import { deletePersonalData } from '../../../../kernel/personal-data/index.ts'
import { bumpCounter } from '../../../../kernel/counters/index.ts'
import { titleOf } from './title.ts'
import { entryTrash } from './trash.sql.ts'
import { assertWithinLimit, forgetEntryGroups, limitedIds } from './entry-groups.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The trash (decision 0008 point 14). Deleting an entry moves it here: it is unpublished, and every read but the trash's
 * own leaves it out (`notTrashed`, `lockRow`), while its rows, versions and translations stay. Restoring gives it back
 * as a draft; deleting it forever removes it. Permission: the collection's `delete` action for all three; the AI, which
 * holds it only where a collection says `aiDeletes`, only moves to the trash (`refuseAi`). Each entry's
 * mark is its row in `entry_trash`, kept here; the Trash screen, which lists entries and media together, and
 * retention's `trash` kind that empties it after its period are the trash feature's (`features/trash`).
 */

const notFoundIn = (model: Model) => notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)

/**
 * Moves an entry to the trash (what deleting an entry does).
 * - Permission: delete. NOT_FOUND (also when it is in the trash already). Singletons cannot be deleted (VALIDATION).
 * - CONFLICT while entries outside the trash refer to it (relations, page links, links inside json fields, in working
 *   copies or published versions), listing them.
 * - Unpublishes it. Its title is kept for the Trash screen. Audit `collections.<slug>.trash`.
 * - With it, `entries.entry.deleted` (decision 0014): its addresses, reviews and search rows go, the site rebuilds when
 *   it was live, and the modules that hear it in `on` do.
 */
export async function deleteEntry(ctx: ServiceContext, slug: string, id: string): Promise<void> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  return trash(ctx, model, id)
}

/** `deleteEntry` without its permission check. */
export async function trash(ctx: ServiceContext, model: Model, id: string): Promise<void> {
  const slug = model.slug
  if (model.singleton) throw validation({ key: 'entries.errors.cannotDelete', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} cannot be deleted`)
  const key = keyOf(model, id)

  let title = ''
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockRow(tx, model, key)
    if (!row) throw notFoundIn(model)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const referrers = await findReferrers(tx, slug, String(key))
    if (referrers.length) {
      throw conflict({ key: 'entries.errors.stillUsed', params: { item: model.config.labels.singular.toLowerCase(), referrers: referrers.join(', ') } }, `This ${model.config.labels.singular.toLowerCase()} is still used by ${referrers.join(', ')}. Remove those references first.`)
    }
    const [data] = await loadData(tx, model.main, model.fields, [row])
    title = titleOf(model, data!)
    if (model.drafts && row.publishedVersionId) {
      await tx.update(model.main.table)
        .set({ publishedVersionId: null, publishedAt: null, status: 'draft', updatedBy: accountIdOf(ctx) } as never)
        .where(eq(idColumn(model), key))
      // The references index (RS5f): nothing is published now. The working copy's references stay: its rows stay.
      await deleteReferences(tx, slug, String(key), 'published')
      // The personal-data index (RS5g): the published version's personal values go with it; the working copy's stay.
      await deletePersonalData(tx, slug, String(key), 'published')
    }
    await tx.insert(entryTrash).values({ collection: slug, entryId: String(key), title, deletedBy: accountIdOf(ctx) })
    // Audited by the `entries.entry.deleted` event's audit line (events.ts): `collections.<slug>.trash`.
    // About its last version (Dimitri, 16 November 2026), so the full view reads what was deleted.
    const deleted = toEntry(model, row, data!)
    await emitEntryEvent(withDb(ctx, tx), 'deleted', model, deleted, deleted.meta.latestVersionId)
  })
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
 * - Audit `collections.<slug>.untrash`. With it `entries.entry.saved` (search indexes it again, modules hear it).
 */
export async function restoreEntry(ctx: ServiceContext, slug: string, id: string): Promise<Entry> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  refuseAi(ctx, 'restore')
  const key = keyOf(model, id)
  const entry = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const trashed = await lockTrashRow(tx, model, key)
    const row = await lockAnyRow(tx, model, key)
    if (!row) throw notFoundIn(model)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const [data] = await loadData(tx, model.main, model.fields, [row])
    if ((await missingReferenceIssues(tx, collectReferences(model.fields, data!))).length) {
      throw conflict({ key: 'entries.errors.usesTrashed', params: { item: model.config.labels.singular.toLowerCase() } }, `This ${model.config.labels.singular.toLowerCase()} uses something that is in the trash. Restore that first.`)
    }
    await tx.delete(entryTrash).where(and(eq(entryTrash.collection, slug), eq(entryTrash.entryId, trashed.entryId)))
    // Audited by the `entries.entry.saved` event's audit line (events.ts): `collections.<slug>.restore`.
    const restored = (await readEntry(tx, model, key))!
    await emitEntryEvent(withDb(ctx, tx), 'saved', model, restored, restored.meta.latestVersionId, 'untrash')
    return restored
  })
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
  // The entries counter (RS5h): one entry of this collection fewer, in the same transaction.
  await bumpCounter(tx, model.slug, 'entries', -1)
  // The references index (RS5f): the entry is gone, its references with it.
  await deleteReferences(tx, model.slug, String(key))
  // The personal-data index (RS5g): the entry is gone, its personal values with it.
  await deletePersonalData(tx, model.slug, String(key))
  await forgetEntryGroups(tx, model.slug, key)
  await tx.delete(entryTrash).where(and(eq(entryTrash.collection, model.slug), eq(entryTrash.entryId, trashed.entryId)))
  return trashed.title
}

/**
 * The AI holds a collection's `delete` only where the collection says `aiDeletes`, and then only to move an entry to
 * the trash (decision 0010 point 4): restoring it or deleting it forever stays a person's, whatever its grants say.
 */
function refuseAi(ctx: ServiceContext, what: 'restore' | 'purge'): void {
  if (ctx.actor?.role === 'ai') throw forbidden(what === 'restore'
    ? { key: 'entries.errors.aiRestore' }
    : { key: 'entries.errors.aiPurge' }, what === 'restore' ? 'Only a person restores an entry from the trash' : 'Only a person deletes an entry forever')
}

/** Deletes an entry in the trash forever. Permission: delete. NOT_FOUND, CONFLICT as `purgeIn`. Audit `collections.<slug>.purge`. */
export async function purgeEntry(ctx: ServiceContext, slug: string, id: string): Promise<void> {
  const model = resolveModel(slug)
  can(ctx, model, 'delete')
  refuseAi(ctx, 'purge')
  const key = keyOf(model, id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row = await lockAnyRow(tx, model, key)
    if (row) await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'delete')
    const title = await purgeIn(tx, model, key)
    await recordAudit(withDb(ctx, tx), ctx, {
      action: `collections.${model.slug}.purge`,
      targetType: model.slug,
      targetId: String(key),
      summary: `Deleted ${model.config.labels.singular.toLowerCase()} "${title}" forever`,
      meta: { title }
    })
  })
}

/** An entry in the trash, for the Trash screen (`features/trash`). */
interface TrashedEntry {
  collection: string
  id: string
  title: string
  deletedAt: Date
  deletedBy: string | null
}

/**
 * The newest `limit` entries in the trash of the collections `slugs`, and how many there are. Takes a database and no
 * actor: the trash feature asks only for the collections its reader may delete.
 */
export async function trashedEntries(ctx: DataContext, slugs: readonly string[], limit: number): Promise<{ items: TrashedEntry[], total: number }> {
  if (!slugs.length) return { items: [], total: 0 }
  const inSlugs = inArray(entryTrash.collection, [...slugs])
  const [rows, [total]] = await Promise.all([
    db(ctx).select().from(entryTrash).where(inSlugs).orderBy(desc(entryTrash.deletedAt), desc(entryTrash.entryId)).limit(limit),
    db(ctx).select({ value: count() }).from(entryTrash).where(inSlugs)
  ])
  return {
    items: rows.map(row => ({ collection: row.collection, id: row.entryId, title: row.title, deletedAt: row.deletedAt, deletedBy: row.deletedBy })),
    total: total?.value ?? 0
  }
}

/**
 * The entries among `items` (by `<collection>/<id>`) the actor's entry limit leaves out (decision 0010 point 19): in the
 * trash, but not theirs to restore or delete forever.
 */
export async function limitedTrashedEntries(ctx: ServiceContext, items: readonly { collection: string, id: string }[]): Promise<Set<string>> {
  const limited = new Set<string>()
  for (const slug of new Set(items.map(item => item.collection))) {
    if (!entryLimitOf(ctx.actor, slug)) continue
    const model = resolveModel(slug)
    const ids = items.filter(item => item.collection === slug).map(item => item.id)
    const rows = await db(ctx).select({ id: idColumn(model), createdBy: column(model.main.table, 'created_by') }).from(model.main.table).where(inArray(idColumn(model), ids)) as { id: Key, createdBy: string | null }[]
    for (const id of await limitedIds(ctx, db(ctx), model, rows.map(row => ({ id: String(row.id), createdBy: row.createdBy })))) limited.add(`${slug}/${id}`)
  }
  return limited
}

/**
 * Deletes forever the entries that went to the trash before `before`, for retention's `trash` kind (`features/trash`).
 * Each in a savepoint of its own: one still used stays for a later run, and the others still go. A collection not loaded
 * now (its module switched off) keeps its trash until it is back. Answers how many went.
 */
export async function purgeExpiredEntries(ctx: DataContext, before: Date): Promise<number> {
  let deleted = 0
  let waiting = (await db(ctx).select().from(entryTrash).where(lt(entryTrash.deletedAt, before))).filter(row => getCollection(row.collection))
  // Again while a pass deletes something: an entry used only by another expired one goes once that one has.
  for (let progress = true; progress && waiting.length;) {
    const still: typeof waiting = []
    for (const row of waiting) {
      const model = resolveModel(row.collection)
      try {
        await db(ctx).transaction(savepoint => purgeIn(savepoint, model, keyOf(model, row.entryId)))
        deleted++
      } catch (error) {
        if ((error as { code?: string }).code !== 'CONFLICT') throw error
        still.push(row)
      }
    }
    progress = still.length < waiting.length
    waiting = still
  }
  return deleted
}

/** The slugs of a module's collections. */
const collectionsOf = (plugin: string) => installedModules().find(candidate => candidate.name === plugin)?.collections?.map(collection => collection.slug) ?? []

// A module's entries in the trash are backed up and forgotten with its collections when it is uninstalled.
registerModuleOwnedData({
  key: 'trash',
  backup: own(async (db, plugin): Promise<Record<string, unknown[]>> => {
    const slugs = collectionsOf(plugin)
    return slugs.length ? { [getTableName(entryTrash)]: await db.select().from(entryTrash).where(inArray(entryTrash.collection, slugs)) } : {}
  }),
  forget: own(async (tx, plugin): Promise<Record<string, number>> => {
    const slugs = collectionsOf(plugin)
    if (!slugs.length) return {}
    const gone = await tx.delete(entryTrash).where(inArray(entryTrash.collection, slugs)).returning({ id: entryTrash.entryId })
    return gone.length ? { trash: gone.length } : {}
  })
})
