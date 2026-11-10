import { pgTable, text } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns.ts'

/**
 * Where every entry with an address was last public, per language (`<id>:<locale>` → `/en/about-us`), so SHADE can
 * tell what moved (`followPublicPaths`) and which paths are the site's (`isSitePath`). Kept by the paths part since
 * decision 0013 (redirects, which follow the moves, are the website plugin's); the table is the one redirects kept.
 */
export const publicPaths = pgTable('public_paths', {
  key: text('key').primaryKey(),
  path: text('path').notNull(),
  updatedAt: updatedAt()
})
