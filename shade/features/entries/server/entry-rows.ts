import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { Entry } from '../shared/entries.ts'
import type { Action } from '../../../kernel/actions.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { INVALID_INPUT, notFound, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { normalizeUuid, toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { readLanguages } from '../../settings/server/index.ts'
import { loadData, type Data, type Row } from './mapping.ts'
import { column, type Model } from './model.ts'
import { applyTranslation, loadTranslations, type Translations } from './translations.ts'

/*
 * What every entry service reads the same way (collections.ts, versions.ts, published.ts): the permission check, the
 * main-table key of a route id, an entry from its row, the language to read in and the row lock.
 */

export type Verb = 'read' | 'create' | 'update' | 'publish' | 'delete'
export type Key = string | number
export const can = (ctx: ServiceContext, model: Model, verb: Verb) =>
  assertCan(ctx.actor, `collections.${model.slug}.${verb}` as Action)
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
  const rows = await db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[]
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

/**
 * The language to read in: `undefined` for the default language (or a request without one); VALIDATION for a code
 * that is not one of the site's languages.
 */
export async function languageOf(db: DbOrTx, locale: string | undefined): Promise<string | undefined> {
  if (!locale) return undefined
  const languages = await readLanguages(db)
  if (locale === languages.default) return undefined
  if (!languages.others.some(other => other.code === locale)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'locale', message: `"${locale}" is not one of the site's languages` }])
  return locale
}

/** Entry with `meta.locale` / `meta.missing` when read in another language. */
export function withLanguageMeta(entry: Entry & { locale?: string, missing?: string[] }): Entry {
  const { locale, missing, ...rest } = entry
  return locale ? { ...rest, meta: { ...rest.meta, locale, missing } } : rest
}

export async function lockRow(tx: DbOrTx, model: Model, key: Key): Promise<Row | undefined> {
  const rows = await tx.select().from(model.main.table).where(eq(idColumn(model), key)).for('update') as Row[]
  return rows[0]
}
