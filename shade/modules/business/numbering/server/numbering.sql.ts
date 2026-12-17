import { sql } from 'drizzle-orm'
import { check, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

/*
 * Numbering (decision 0002 point 21.7): one row per series and year, holding the last number taken. The next number is
 * taken by raising `last` in the caller's transaction, so the row stays locked until it commits and a rollback gives
 * the number back: no gaps and no duplicates, as Dutch invoice law asks. A Postgres sequence leaves gaps and is not used.
 */
export const numberSeries = pgTable('number_series', {
  /** Whose series: the module's name. A module only ever takes from its own. */
  owner: text('owner').notNull(),
  /** The series' name within its owner (`invoices`, `orders`). */
  series: text('series').notNull(),
  /** The year in the site's time zone: each series starts again at 1 every year. */
  year: integer('year').notNull(),
  last: integer('last').notNull()
}, t => [
  primaryKey({ columns: [t.owner, t.series, t.year] }),
  check('number_series_last_check', sql`${t.last} > 0`)
])
