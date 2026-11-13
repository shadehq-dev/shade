import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../kernel/db/columns.ts'

/** Frontends besides SHADE's own site (decision 0017): their origin for CORS, their build hook. */
export const frontends = pgTable('frontends', {
  id: id(),
  name: text('name').notNull(),
  origin: text('origin').notNull().unique(),
  buildHookUrl: text('build_hook_url'),
  lastRebuildAt: timestamp('last_rebuild_at', { withTimezone: true }),
  lastRebuildOk: boolean('last_rebuild_ok'),
  lastRebuildError: text('last_rebuild_error'),
  createdAt: createdAt(),
  /**
   * When an admin last changed it (name, address, build hook), which a change sends back to be checked against. Set by
   * `updateFrontend` only: a rebuild's outcome is not a change to it.
   */
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})
