import { sql } from 'drizzle-orm'
import { registerCounterKind } from '../../../kernel/counters/index.ts'
import { registerUsageCount } from '../../../modules/operations/limits/server/index.ts'
import { moduleFileData } from './files.sql.ts'
import { own } from './data.ts'

/** What modules' private files count toward the storage limit (decision 0004 point 15), beside their module's own `maxBytes`. */
registerUsageCount('storage', 'files', own(async (db) => {
  const [row] = await db.select({ bytes: sql<string>`coalesce(sum(${moduleFileData.size}), 0)::bigint` }).from(moduleFileData)
  return Number(row?.bytes ?? 0)
}))

/**
 * The files' bytes counter kind (RS5h): one counter per plugin (`owner` the plugin's name, kind `files-bytes`),
 * kept on write in the write's transaction; the plugin's quota reads it instead of scanning every file. This recount,
 * for the `core:counters` fill and the daily reconcile, sums every module's files once.
 */
registerCounterKind('files-bytes', own(async (db) => {
  const rows = await db.select({ owner: moduleFileData.module, value: sql<string>`coalesce(sum(${moduleFileData.size}), 0)::bigint` })
    .from(moduleFileData).groupBy(moduleFileData.module)
  return rows.map(row => ({ owner: row.owner, value: Number(row.value) }))
}))
