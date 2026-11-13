import { inArray, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { idColumn } from './entry-rows.ts'
import { searchSql } from './filters.ts'
import type { Model } from './model.ts'

/*
 * What the entries' lists ask of the search (decision 0005 point 12). The entries cannot import the search part (it uses
 * them), so the search registers itself here, as parts above register checks. Without one (the feature is off) a
 * list falls back to its own text filter.
 */

/** What a list asks of the search. */
export interface EntrySearchRequest {
  collection: string
  text: string
  /** A language code; the default language when missing. */
  language: string | undefined
  /** `working`: the admin's lists, drafts included; `published`: the content API, public fields only. */
  scope: 'working' | 'published'
}

/** The ids that match, best first (a few hundred at most); null when search is not available and the list uses its own filter. */
export type EntrySearcher = (db: DbOrTx, request: EntrySearchRequest) => Promise<string[] | null>

let searcher: EntrySearcher | null = null

/** The search part registers how to search (at import). */
export function registerEntrySearch(search: EntrySearcher): void {
  searcher = search
}

/** The ids matching a list's `search`, best first, or null when the list filters on its own. */
export async function searchedIds(db: DbOrTx, request: EntrySearchRequest): Promise<string[] | null> {
  return searcher ? searcher(db, request) : null
}

/**
 * A list's `search` as SQL (decision 0005 point 12): the entries the index finds, best first (`order`), or the list's own text
 * filter when search is not available. `visible` is the model as the list may see it (the public API's fields only).
 */
export async function searchCondition(
  db: DbOrTx,
  model: Model,
  visible: Model,
  table: PgTable,
  search: string | undefined,
  options: { scope: 'working' | 'published', language: string | undefined }
): Promise<{ condition: SQL | undefined, order: SQL | undefined }> {
  if (!search) return { condition: undefined, order: undefined }
  const ids = await searchedIds(db, { collection: model.slug, text: search, language: options.language, scope: options.scope })
  if (ids === null) return { condition: searchSql(visible, table, search), order: undefined }
  if (!ids.length) return { condition: sql`false`, order: undefined }
  const id = idColumn(model)
  // As text: a singleton's id is the integer 1, every other a uuid.
  return { condition: inArray(id, ids), order: sql`array_position(array[${sql.join(ids.map(found => sql`${found}::text`), sql`, `)}], ${id}::text)` }
}
