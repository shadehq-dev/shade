import { and, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { columnName } from '../shared/index.ts'
import { idColumn, notTrashed } from './entry-rows.ts'
import { column, resolveModel } from './model.ts'

/*
 * What other parts ask the collections engine about a collection's entries without reading its table (decision 0004 point 20,
 * point 2): that they exist, their title and which version is published. Read with a database alone, for checks and
 * lists that every caller made its own permission check for first.
 */

/** An entry as a list or a check needs to know it. */
export interface EntryBrief {
  id: string
  /** From the collection's title field; null when it has none or the entry has no title. */
  title: string | null
  publishedVersionId: string | null
}

/**
 * The entries of collection `slug`: those with these `ids` (one query, ids that are no entry are left out), or all of
 * them without `ids`. No order.
 */
export async function entryBriefs(db: DbOrTx, slug: string, ids?: readonly string[]): Promise<EntryBrief[]> {
  if (ids && !ids.length) return []
  const model = resolveModel(slug)
  const table = model.main.table
  const id = idColumn(model)
  const title = model.titleField ? column(table, columnName(model.titleField)) : null
  const query = db.select({ id, title: title ?? id, publishedVersionId: column(table, 'published_version_id') }).from(table).$dynamic()
  const rows = await query.where(and(ids ? inArray(id, [...ids]) : undefined, notTrashed(model))) as { id: string | number, title: string | null, publishedVersionId: string | null }[]
  return rows.map(row => ({ id: String(row.id), title: title ? row.title : null, publishedVersionId: row.publishedVersionId }))
}
