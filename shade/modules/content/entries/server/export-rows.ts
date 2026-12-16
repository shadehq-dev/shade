import { and, asc, eq, gt, inArray, type SQL } from 'drizzle-orm'
import { getCollection } from '../shared/index.ts'
import { idColumn, notTrashed, SINGLETON_ID, toEntry } from './entry-rows.ts'
import { loadData, type Data, type Row } from './mapping.ts'
import { column, resolveModel } from './model.ts'
import { loadTranslations, type Translations } from './translations.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What an instance's export reads of a collection (decision 0007 point 11.2): its fields as declared, and its entries a
 * page at a time, as the current versions only. Each entry is its published data (or the working copy, when nothing is
 * published or the collection has no drafts), with the draft beside it only when the two differ; the other languages'
 * text is kept per language as stored (`<table>_locales`), never filled in from the default language. Relations and
 * media stay ids. No permission check: the export's own read, in its snapshot, after its own check.
 */

/** One entry in the export: an allow-list, so a column added later is not in it until someone adds it here. */
export interface ExportedEntry {
  id: string
  status: 'draft' | 'published'
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  /** In the default language: the published version, or the working copy when there is none. */
  data: Data
  /** The other languages' text of `data`, by language code: only what is translated. */
  translations: Translations
  /** The working copy, only when it differs from the published version. */
  draft?: { data: Data, translations: Translations }
}

/** The collection's declaration, as JSON: what its entries' `data` holds. */
export function collectionSchemaOf(slug: string): Record<string, unknown> | null {
  const collection = getCollection(slug)
  if (!collection) return null
  const { labels, description, singleton, drafts, titleField, slugField, fields } = collection
  return { slug, labels, description: description ?? null, singleton: singleton ?? false, drafts: drafts ?? true, titleField: titleField ?? null, slugField: slugField ?? null, fields }
}

/** Up to `limit` entries after the id `after` (null: from the start), in id order. */
export async function exportEntriesPage(ctx: DataContext, slug: string, after: string | null, limit: number): Promise<ExportedEntry[]> {
  const model = resolveModel(slug)
  const id = idColumn(model)
  const where: SQL | undefined = model.singleton
    ? eq(id, SINGLETON_ID)
    : and(...(after === null ? [] : [gt(id, after)]), notTrashed(model))
  if (model.singleton && after !== null) return []
  const rows = await db(ctx).select().from(model.main.table).where(where).orderBy(asc(id)).limit(limit) as Row[]
  if (!rows.length) return []
  const working = await loadData(db(ctx), model.main, model.fields, rows)
  const workingTranslations = await loadTranslations(db(ctx), model.main, model.fields, rows)

  // The published versions of the entries that have one and differ from it (collections with drafts only).
  const published = new Map<string, { data: Data, translations: Translations }>()
  if (model.versions) {
    const versions = model.versions.table
    const joined = await db(ctx).select({ version: versions, entryId: id })
      .from(versions)
      .innerJoin(model.main.table, eq(column(model.main.table, 'published_version_id'), column(versions, 'id')))
      .where(inArray(id, rows.map(row => row.id as string | number))) as { version: Row, entryId: string | number }[]
    const data = await loadData(db(ctx), model.versions, model.fields, joined.map(row => row.version))
    const translations = await loadTranslations(db(ctx), model.versions, model.fields, joined.map(row => row.version))
    joined.forEach((row, index) => published.set(String(row.entryId), { data: data[index]!, translations: translations[index]! }))
  }

  return rows.map((row, index) => {
    const { meta } = toEntry(model, row, working[index]!)
    const current = { data: working[index]!, translations: workingTranslations[index]! }
    const live = published.get(String(row.id))
    const shown = live ?? current
    return {
      id: String(row.id),
      status: meta.status,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      publishedAt: meta.publishedAt,
      data: shown.data,
      translations: shown.translations,
      ...(live && meta.hasUnpublishedChanges ? { draft: current } : {})
    }
  })
}
