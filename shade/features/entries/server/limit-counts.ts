import { count } from 'drizzle-orm'
import { registerUsageCount } from '../../limits/server/index.ts'
import { collectionMainTables } from './model.ts'
import { own } from './data.ts'

/** What entries count toward the entries limit (decision 0004 point 15): every collection's, modules' own included. */
registerUsageCount('entries', 'entries', own(async (db) => {
  let total = 0
  for (const table of Object.values(collectionMainTables())) {
    const [row] = await db.select({ value: count() }).from(table)
    total += row?.value ?? 0
  }
  return total
}))
