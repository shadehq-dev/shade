import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/** Redirects of the site (decision 0012). One per old path. */
export const redirects = pgTable('redirects', {
  id: id(),
  fromPath: text('from_path').notNull().unique(),
  toPath: text('to_path').notNull(),
  status: integer('status').notNull().default(301),
  /** `manual`, `page` (a renamed page), `item` (a moved item page), `plugin` (item pages of a switched-off plugin). */
  source: text('source').notNull().default('manual'),
  note: text('note'),
  /**
   * Where this redirect pointed before a plugin was switched off and its item page (this path) was redirected too:
   * re-pointed to keep redirects chain-free, and put back when the plugin is switched on again.
   */
  repointedFrom: text('repointed_from'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  index('redirects_to_path_idx').on(t.toPath)
])

/**
 * Where every page and item page was last public, per language (`<id>:<locale>` → `/en/about-us`), so the CMS can
 * redirect the ones that moved (`followPublicPaths`).
 */
export const publicPaths = pgTable('public_paths', {
  key: text('key').primaryKey(),
  path: text('path').notNull(),
  updatedAt: updatedAt()
})
