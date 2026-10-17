import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { DbOrTx } from '../../../platform/db'
import { readSiteSettings } from '../../settings/server'
import { isAvailable } from '../../../platform/plugins/switch'
import { languagesOf, pathOf, type PublicLanguages } from './addresses'
import { pages as pagesTable, pagesVersions, pagesVersionsLocales } from '../../entries/server'

/*
 * Item templates (decision 0013): a published page whose `templateFor` names a collection with item pages is
 * that collection's template. Its items live at `/<item path>/<item slug>` (the item path translated per
 * language like a slug); the template page itself is not on the site.
 */

/** A collection's published item template. */
export interface ItemTemplate {
  collection: string
  pageId: string
  versionId: string
  /** The item path in every public language (translated, or the default language's). */
  bases: Record<string, string>
}

/** Published item templates by collection. */
export async function itemTemplates(db: DbOrTx, languages: PublicLanguages): Promise<Map<string, ItemTemplate>> {
  const rows = await db
    .select({ id: pagesTable.id, versionId: pagesVersions.id, collection: pagesVersions.templateFor, base: pagesVersions.itemPath })
    .from(pagesTable)
    .innerJoin(pagesVersions, eq(pagesTable.publishedVersionId, pagesVersions.id))
    .where(and(isNotNull(pagesVersions.templateFor), isNotNull(pagesVersions.itemPath)))
    // Two live templates for one collection are refused at publish; should old data hold two, the first one wins.
    .orderBy(asc(pagesTable.publishedAt), asc(pagesTable.id))
  const translated = rows.length && languages.visible.length
    ? await db.select({ parentId: pagesVersionsLocales.parentId, locale: pagesVersionsLocales.locale, base: pagesVersionsLocales.itemPath })
        .from(pagesVersionsLocales)
        .where(and(inArray(pagesVersionsLocales.parentId, rows.map(row => row.versionId)), inArray(pagesVersionsLocales.locale, languages.visible)))
    : []
  const templates = new Map<string, ItemTemplate>()
  for (const row of rows) {
    // A switched-off plugin's collection has no item pages (decision 0011).
    if (!row.collection || !row.base || !isAvailable(row.collection) || templates.has(row.collection)) continue
    const bases: Record<string, string> = { [languages.default]: row.base }
    for (const code of languages.visible) bases[code] = translated.find(entry => entry.parentId === row.versionId && entry.locale === code)?.base || row.base
    templates.set(row.collection, { collection: row.collection, pageId: row.id, versionId: row.versionId, bases })
  }
  return templates
}

/**
 * The path of a collection's items in a language, for data sources (`DataItem.path`): a function of the item's
 * slug, or null when the collection has no published template.
 */
export async function itemPathsOf(db: DbOrTx, collection: string, locale?: string): Promise<((slug: string) => string) | null> {
  const languages = languagesOf(await readSiteSettings(db))
  const template = (await itemTemplates(db, languages)).get(collection)
  if (!template) return null
  const code = locale ?? languages.default
  const base = template.bases[code] ?? template.bases[languages.default]!
  return slug => pathOf(languages, code, `${base}/${slug}`)
}
