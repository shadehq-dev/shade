import { bigint, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { updatedAt } from '../db/columns.ts'

/**
 * The counters (RS5h, amending decision 0004 point 15.6): one row per owner and kind — entries per collection, a
 * module's private files' bytes, a module's kv keys, the Usage limits (`owner` `usage`) — kept in the write's own
 * transaction with one upsert, never a `count(*)` on the counted table. A schedule reconciles them with a count once
 * a day and reports a drift; the `core:counters` data migration fills them once from a scan. A limit whose counter
 * cannot be read fails closed.
 */
export const counters = pgTable('counters', {
  /** Who the counter is of: a collection's slug, a module's name, or `usage` for a Usage limit. */
  owner: text('owner').notNull(),
  /** What is counted: `entries`, `files-bytes`, `kv-keys`, or a Usage limit's name. */
  kind: text('kind').notNull(),
  /** The count, kept by the writes that change it. */
  value: bigint('value', { mode: 'number' }).notNull().default(0),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.owner, t.kind] })
])
