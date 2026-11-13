import { count } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { collectionMainTables } from './model.ts'

/** What entries count toward the entries limit (decision 0002 point 17): every collection's, plugins' own included. */
registerUsageCount('entries', 'entries', async (db) => {
  let total = 0
  for (const table of Object.values(collectionMainTables())) {
    const [row] = await db.select({ value: count() }).from(table)
    total += row?.value ?? 0
  }
  return total
})
