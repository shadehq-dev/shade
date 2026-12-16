import { count } from 'drizzle-orm'
import { registerCounterKind } from '../../../../kernel/counters/index.ts'
import { collectionMainTables } from './model.ts'
import { own } from './data.ts'

/**
 * The entries counter kind (RS5h, decision 0004 point 15.6 as amended): one counter per collection (`owner` the
 * slug, kind `entries`), kept on write in the write's transaction; the entries limit reads every collection's counter
 * added up instead of counting every table. This recount, for the `core:counters` fill and the daily reconcile,
 * counts every collection's table once.
 */
registerCounterKind('entries', own(async (db) => {
  const rows: { owner: string, value: number }[] = []
  for (const [slug, table] of Object.entries(collectionMainTables())) {
    const [row] = await db.select({ value: count() }).from(table)
    rows.push({ owner: slug, value: row?.value ?? 0 })
  }
  return rows
}))
