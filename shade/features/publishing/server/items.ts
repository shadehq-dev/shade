import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { tables, type DbOrTx } from '../../../platform/db'
import type { SiteSettings } from '../../settings/shared/settings'
import { readSiteSettings } from '../../settings/server/settings'
import { isAvailable } from '../../../platform/plugins/switch'

/*
 * Item templates (decision 0013): a published page whose `templateFor` names a collection with item pages is
 * that collection's template. Its items live at `/<item path>/<item slug>` (the item path translated per
 * language like a slug); the template page itself is not on the site.
 */

/** The public languages: the default and the visible others. */
export interface Languages { default: string, visible: string[] }

export const languagesOf = (settings: SiteSettings): Languages => ({
  default: settings.languages.default,
  visible: settings.languages.others.filter(other => other.visible).map(other => other.code)
})

/** Site path of a slug: `/about` in the default language, `/en/about` in others. */
export function pathOf(languages: Languages, locale: string, slug: string): string {
  if (locale === languages.default) return slug ? `/${slug}` : '/'
  return slug ? `/${locale}/${slug}` : `/${locale}`
}

/** A collection's published item template. */
export interface ItemTemplate {
  collection: string
  pageId: string
  versionId: string
  /** The item path in every public language (translated, or the default language's). */
  bases: Record<string, string>
}

/** Published item templates by collection. */
export async function itemTemplates(db: DbOrTx, languages: Languages): Promise<Map<string, ItemTemplate>> {
  const rows = await db
    .select({ id: tables.pages.id, versionId: tables.pagesVersions.id, collection: tables.pagesVersions.templateFor, base: tables.pagesVersions.itemPath })
    .from(tables.pages)
    .innerJoin(tables.pagesVersions, eq(tables.pages.publishedVersionId, tables.pagesVersions.id))
    .where(and(isNotNull(tables.pagesVersions.templateFor), isNotNull(tables.pagesVersions.itemPath)))
  const translated = rows.length && languages.visible.length
    ? await db.select({ parentId: tables.pagesVersionsLocales.parentId, locale: tables.pagesVersionsLocales.locale, base: tables.pagesVersionsLocales.itemPath })
        .from(tables.pagesVersionsLocales)
        .where(and(inArray(tables.pagesVersionsLocales.parentId, rows.map(row => row.versionId)), inArray(tables.pagesVersionsLocales.locale, languages.visible)))
    : []
  const templates = new Map<string, ItemTemplate>()
  for (const row of rows) {
    // A switched-off plugin's collection has no item pages (decision 0011).
    if (!row.collection || !row.base || !isAvailable(row.collection)) continue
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
