import { sql } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { moduleFileData } from './files.sql.ts'
import { own } from './data.ts'

/** What modules' private files count toward the storage limit (decision 0004 point 15), beside their module's own `maxBytes`. */
registerUsageCount('storage', 'files', own(async (db) => {
  const [row] = await db.select({ bytes: sql<string>`coalesce(sum(${moduleFileData.size}), 0)::bigint` }).from(moduleFileData)
  return Number(row?.bytes ?? 0)
}))
