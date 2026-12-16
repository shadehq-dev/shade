import { sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from './client.ts'

/*
 * Reading a whole table a page at a time (RS5d): by `ctid` keyset — the physical order Postgres keeps the rows in,
 * stable inside one snapshot — so no `offset` (which re-reads every row before it) and no row held twice. Used by the
 * instance's export of entity tables and by the plugin manager's backup and export, so a table of any size is read in
 * pages, never whole into memory.
 */

/** How many rows one page holds. */
export const KEYSET_PAGE = 500

/**
 * Every row of `table`, a page at a time, in `ctid` order (stable in a snapshot), as the Drizzle row objects. The rows
 * of one page are held at a time; the rest wait in the database.
 */
export async function* tableRowsByKeyset(db: DbOrTx, table: PgTable, pageSize: number = KEYSET_PAGE): AsyncGenerator<Record<string, unknown>> {
  let after = '(0,0)'
  for (;;) {
    // `ctid::tid` in the ORDER BY too: plain `ctid` there sorts as text ("(10,1)" before "(9,69)"), which would read rows twice and skip some.
    const page = await db.select({ at: sql<string>`ctid::text`, row: table })
      .from(table)
      .where(sql`ctid > ${after}::tid`)
      .orderBy(sql`ctid::tid`)
      .limit(pageSize) as { at: string, row: Record<string, unknown> }[]
    for (const { row } of page) yield row
    if (page.length < pageSize) return
    after = page.at(-1)!.at
  }
}
