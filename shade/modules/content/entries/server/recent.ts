import { desc } from 'drizzle-orm'
import type { Action } from '../../../../kernel/actions.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { can } from '../../../../kernel/permissions.ts'
import { teamMemberNames } from '../../../team/team/server/index.ts'
import { columnName, listCollections } from '../shared/index.ts'
import { idColumn, notTrashed } from './entry-rows.ts'
import { fieldGuardOf, visibleModel } from './field-rules.ts'
import { column, resolveModel } from './model.ts'
import { db } from './data.ts'

/** An entry as a list of recent changes shows it: its title, and who changed it last and when. */
interface RecentEntry {
  collection: string
  id: string
  /** From the collection's title field; null when it has none or the entry has no title. */
  title: string | null
  updatedAt: string
  /** Null when nobody is known (the system, or a team member since removed). */
  updatedBy: { id: string, name: string } | null
}

/**
 * The `limit` entries changed last across the collections the actor may read (`collections.<slug>.read`), everyone's,
 * newest first; never one in the trash (decision 0008 point 14). Only the title is read, which field rules never hide
 * (decision 0010 point 18); it is left out all the same where they would. One query per readable collection, each on
 * its `updated_at` index.
 */
export async function recentEntries(ctx: ServiceContext, limit: number): Promise<RecentEntry[]> {
  type Found = Omit<RecentEntry, 'updatedBy'> & { at: Date, by: string | null }
  const found: Found[] = []
  for (const { slug } of listCollections()) {
    if (!can(ctx.actor, `collections.${slug}.read` as Action)) continue
    let model
    try {
      model = resolveModel(slug)
    } catch {
      continue
    }
    const table = model.main.table
    const titleField = visibleModel(fieldGuardOf(ctx, model), model).titleField
    const title = titleField ? column(table, columnName(titleField)) : null
    const updatedAt = column(table, 'updated_at')
    const rows = await db(ctx).select({ id: idColumn(model), title: title ?? idColumn(model), at: updatedAt, by: column(table, 'updated_by') })
      .from(table).where(notTrashed(model)).orderBy(desc(updatedAt)).limit(limit) as { id: string | number, title: string | null, at: Date, by: string | null }[]
    for (const row of rows) {
      found.push({ collection: slug, id: String(row.id), title: title && typeof row.title === 'string' && row.title.trim() ? row.title : null, updatedAt: row.at.toISOString(), at: row.at, by: row.by })
    }
  }
  const newest = found.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit)
  const names = await teamMemberNames(ctx, newest.map(entry => entry.by))
  return newest.map(({ at: _at, by, ...entry }) => ({ ...entry, updatedBy: by && names.has(by) ? { id: by, name: names.get(by)! } : null }))
}
