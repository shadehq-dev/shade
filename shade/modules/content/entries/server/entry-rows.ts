import { and, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { Entry } from '../shared/entries.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { moduleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, notFound } from '../../../../kernel/errors.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid, toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { checkedLocale } from '../../../settings/settings/server/index.ts'
import { loadData, type Data, type Row } from './mapping.ts'
import { column, type Model } from './model.ts'
import { applyTranslation, loadTranslations, type Translations } from './translations.ts'
import { entryTrash } from './trash.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What every entry service reads the same way (collections.ts, versions.ts, published.ts): the permission check, the
 * main-table key of a route id, an entry from its row, the language to read in and the row lock.
 */

export type Verb = 'read' | 'create' | 'update' | 'publish' | 'delete'
export type Key = string | number
export const can = (ctx: ServiceContext, model: Model, verb: Verb) => {
  assertCan(ctx.actor, `collections.${model.slug}.${verb}` as Action)
  // The AI deletes only an `aiDeletes` collection's entries, over its MCP token (`decide`), and only in a context core
  // made for the module that owns the collection (`moduleOfContext`, never `ctx.plugin`): its MCP tool, or its own
  // offered calls, checks and data sources in that request. Another module's code, or core's tools, can't go around the
  // owner's checks (decision 0010 point 4).
  if (verb === 'delete' && ctx.actor?.role === 'ai') {
    const owner = installedModules().find(plugin => plugin.collections?.some(collection => collection.slug === model.slug))?.name ?? null
    if (!owner || moduleOfContext(ctx) !== owner) throw forbidden({ key: 'entries.errors.aiOwnTool' }, 'Only the plugin that owns this collection deletes its entries for the AI')
  }
}
export const SINGLETON_ID = 1

/** The main-table key for a route id: `"1"` for singletons, a uuid otherwise. NOT_FOUND for anything else. */
export function keyOf(model: Model, id: string): Key {
  if (model.singleton) {
    if (id !== String(SINGLETON_ID)) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    return SINGLETON_ID
  }
  const uuid = normalizeUuid(id)
  if (!uuid) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return uuid
}

export const idColumn = (model: Model) => column(model.main.table, 'id')

/**
 * Leaves out the entries of `collection` in the trash (decision 0008 point 14), `id` being the column of their ids: for a
 * query on a collection's tables of its own (a module's read of its own collection's rows).
 */
export function notInTrash(collection: string, id: SQLWrapper): SQL {
  return sql`not exists (select 1 from ${entryTrash} where ${entryTrash.collection} = ${collection} and ${entryTrash.entryId} = ${id}::text)`
}

/**
 * Leaves out the entries in the trash: every read of a collection but the trash's own. None for a singleton, which is
 * never trashed.
 */
export function notTrashed(model: Model): SQL | undefined {
  return model.singleton ? undefined : notInTrash(model.slug, idColumn(model))
}

/**
 * The ids among `ids` of entries of `slug` in the trash, read in a statement of its own: after a lock on the rows was
 * waited for, it sees a trash that committed meanwhile (a condition in the locking statement would not).
 */
export async function trashedIds(db: DbOrTx, slug: string, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await db.select({ id: entryTrash.entryId }).from(entryTrash).where(and(eq(entryTrash.collection, slug), inArray(entryTrash.entryId, [...ids])))
  return new Set(rows.map(row => row.id))
}

/** `trashedIds` for another part (the SDK's `trashedEntryIds`): read as the entries module, on the caller's transaction. */
export async function trashedEntryIds(ctx: DataContext, slug: string, ids: readonly string[]): Promise<Set<string>> {
  return trashedIds(db(ctx), slug, ids)
}

export function toEntry(model: Model, row: Row, data: Data): Entry {
  const latest = model.drafts ? (row.latestVersionId as string | null) ?? null : null
  const published = model.drafts ? (row.publishedVersionId as string | null) ?? null : null
  return {
    id: String(row.id),
    collection: model.slug,
    data,
    meta: {
      status: model.drafts ? row.status as 'draft' | 'published' : 'published',
      latestVersionId: latest,
      publishedVersionId: published,
      publishedAt: model.drafts ? toIsoOrNull(row.publishedAt as Date | null) : toIso(row.updatedAt as Date),
      hasUnpublishedChanges: latest !== null && latest !== published,
      createdAt: toIso(row.createdAt as Date),
      updatedAt: toIso(row.updatedAt as Date),
      createdBy: (row.createdBy as string | null) ?? null,
      updatedBy: (row.updatedBy as string | null) ?? null
    }
  }
}

export async function readEntries(db: DbOrTx, model: Model, rows: Row[]): Promise<Entry[]> {
  const data = await loadData(db, model.main, model.fields, rows)
  return rows.map((row, index) => toEntry(model, row, data[index]!))
}

export async function readEntry(db: DbOrTx, model: Model, key: Key, locale?: string): Promise<Entry | null> {
  const rows = await db.select().from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model))) as Row[]
  if (!rows[0]) return null
  const entry = (await readEntries(db, model, rows))[0]!
  if (!locale) return entry
  const [translations] = await loadTranslations(db, model.main, model.fields, rows)
  return inLanguage(model, entry, locale, translations!)
}

/** `entry` in `locale`: its translation laid over the default language, with what fell back. */
export function inLanguage<T extends { data: Data }>(model: Model, entry: T, locale: string, translations: Translations): T & { locale: string, missing: string[] } {
  const merged = applyTranslation(model.fields, entry.data, translations[locale])
  return { ...entry, data: merged.data, locale, missing: merged.missing }
}

/** The language to read in (`checkedLocale`): `undefined` for the default language. */
export const languageOf = checkedLocale

/** Entry with `meta.locale` / `meta.missing` when read in another language. */
export function withLanguageMeta(entry: Entry & { locale?: string, missing?: string[] }): Entry {
  const { locale, missing, ...rest } = entry
  return locale ? { ...rest, meta: { ...rest.meta, locale, missing } } : rest
}

/**
 * The entry's main row, locked `FOR UPDATE` until `tx` commits; undefined when there is none or it is in the trash. The
 * trash is read after the lock, in a statement of its own, so a trash that committed while this waited is seen.
 */
export async function lockRow(tx: DbOrTx, model: Model, key: Key): Promise<Row | undefined> {
  const row = await lockAnyRow(tx, model, key)
  if (!row || model.singleton) return row
  return (await trashedIds(tx, model.slug, [String(key)])).size ? undefined : row
}

/** The entry's main row locked as `lockRow` locks it, in the trash or not: the trash's own reads. */
export async function lockAnyRow(tx: DbOrTx, model: Model, key: Key): Promise<Row | undefined> {
  const rows = await tx.select().from(model.main.table).where(eq(idColumn(model), key)).for('update') as Row[]
  return rows[0]
}
