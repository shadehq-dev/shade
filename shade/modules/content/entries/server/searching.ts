import { and, asc, eq, gt, type SQL } from 'drizzle-orm'
import { idColumn, keyOf, notTrashed, readEntry, SINGLETON_ID } from './entry-rows.ts'
import { readPublished } from './published.ts'
import { resolveModel } from './model.ts'
import type { Data } from './mapping.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * What the entries give the search (decision 0008 point 12), and what they ask of it. The search part reads entries through
 * `readSearchSource` and keeps its index; the entries' lists ask it for the ids that match (`registerEntrySearch`):
 * the entries cannot import the search (it uses them), so the search registers itself, as parts above register
 * checks here. Without one (the feature is off) a list falls back to its own filter.
 */

/** One version of an entry as the search reads it: its data in each language (a language falls back to the default's text). */
export interface SearchVersion {
  /** The version's id; null for a collection without drafts. */
  versionId: string | null
  /** When this version was made live (published) or last saved (working copy). */
  at: Date
  byLanguage: Record<string, Data>
}

interface EntrySearchSource {
  /** The working copy: what the admin sees. */
  working: SearchVersion
  /** The published version, null when there is none. */
  published: SearchVersion | null
}

/**
 * An entry's working copy and published version in each of `languages` (the first is the default language), or null
 * when it is gone. No permission check: the search part's job runs as the system.
 */
export async function readSearchSource(ctx: DataContext, slug: string, id: string, languages: readonly string[]): Promise<EntrySearchSource | null> {
  const model = resolveModel(slug)
  let key
  try {
    key = keyOf(model, id)
  } catch {
    return null
  }
  const [defaultLanguage] = languages
  const working: SearchVersion = { versionId: null, at: new Date(0), byLanguage: {} }
  for (const language of languages) {
    const entry = await readEntry(db(ctx), model, key, language === defaultLanguage ? undefined : language)
    if (!entry) return null
    working.versionId = entry.meta.latestVersionId
    working.at = new Date(entry.meta.updatedAt)
    working.byLanguage[language] = entry.data
  }
  let published: SearchVersion | null = null
  if (!model.versions) {
    published = working
  } else {
    for (const language of languages) {
      const [row] = await readPublished(db(ctx), model, eq(idColumn(model), key), [], { limit: 1, offset: 0 }, language === defaultLanguage ? undefined : language)
      if (!row) break
      published ??= { versionId: null, at: row.publishedAt, byLanguage: {} }
      published.byLanguage[language] = row.data
    }
    if (published) {
      const entry = await readEntry(db(ctx), model, key)
      published.versionId = entry?.meta.publishedVersionId ?? null
    }
  }
  return { working, published }
}

/** A page of the ids of a collection's entries, after `after` (null: from the start), for building its index again. */
export async function entryIdsPage(ctx: DataContext, slug: string, after: string | null, limit: number): Promise<string[]> {
  const model = resolveModel(slug)
  if (model.singleton) {
    if (after !== null) return []
    const rows = await db(ctx).select({ id: idColumn(model) }).from(model.main.table).where(eq(idColumn(model), SINGLETON_ID)).limit(1)
    return rows.map(row => String(row.id))
  }
  const conditions: SQL[] = after === null ? [] : [gt(idColumn(model), after)]
  const rows = await db(ctx).select({ id: idColumn(model) }).from(model.main.table).where(and(...conditions, notTrashed(model))).orderBy(asc(idColumn(model))).limit(limit)
  return rows.map(row => String(row.id))
}
