import { sql } from 'drizzle-orm'
import { registerUsageCount } from '../../../../modules/operations/limits/server/index.ts'
import { media } from './media.sql.ts'
import { own } from './data.ts'

/** What media count toward the storage limit (decision 0004 point 15): every original and every variant, in bytes. */
registerUsageCount('storage', 'media', own(async (db) => {
  const [row] = await db.select({
    bytes: sql<string>`coalesce(sum(${media.size} + coalesce((select sum((variant->>'size')::bigint) from jsonb_array_elements(${media.variants}) as variant), 0)), 0)::bigint`
  }).from(media)
  return Number(row?.bytes ?? 0)
}))
