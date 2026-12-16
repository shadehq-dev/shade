import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { can, idColumn, keyOf, notTrashed } from './entry-rows.ts'
import type { Row } from './mapping.ts'
import { column, resolveModel } from './model.ts'
import { db } from './data.ts'

/**
 * An entry the actor may read, with its key and who saved it last (`updated_by`; null for nobody's save), for who else
 * has it open (`features/presence`).
 * - Permission: the collection's `read` action (FORBIDDEN).
 * - NOT_FOUND for an entry that doesn't exist or is in the trash; a singleton not saved yet is there.
 */
export async function entryLastSave(ctx: ServiceContext, slug: string, id: string): Promise<{ key: string, updatedBy: string | null }> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const key = keyOf(model, id)
  const table = model.main.table
  const rows = await db(ctx).select({ updatedBy: column(table, 'updatedBy') }).from(table).where(and(eq(idColumn(model), key), notTrashed(model))).limit(1) as Row[]
  if (!rows[0] && !model.singleton) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return { key: String(key), updatedBy: (rows[0]?.updatedBy as string | null | undefined) ?? null }
}
