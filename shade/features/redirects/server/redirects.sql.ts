import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/** Redirects of the site (decision 0012). One per old path. */
export const redirects = pgTable('redirects', {
  id: id(),
  fromPath: text('from_path').notNull().unique(),
  toPath: text('to_path').notNull(),
  status: integer('status').notNull().default(301),
  /** `manual`, `page` (a renamed page), `plugin` (item pages of a switched-off plugin). */
  source: text('source').notNull().default('manual'),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  index('redirects_to_path_idx').on(t.toPath)
])
