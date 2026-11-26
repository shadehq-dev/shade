import { sql } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { pluginFileData } from './files.sql.ts'

/** What plugins' private files count toward the storage limit (decision 0004 point 15), beside their plugin's own `maxBytes`. */
registerUsageCount('storage', 'files', async (db) => {
  const [row] = await db.select({ bytes: sql<string>`coalesce(sum(${pluginFileData.size}), 0)::bigint` }).from(pluginFileData)
  return Number(row?.bytes ?? 0)
})
