import { boolean, index, pgTable, text } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'

/**
 * The address index: where every entry with an address was last public, per language (`<id>:<locale>` →
 * `/en/about-us`), so SHADE can tell what moved (`followPublicPaths`) and which paths are the site's (`isSitePath`,
 * asked on every analytics hit: hence the index on `path`). Kept by the paths part since decision 0012 (redirects, which
 * follow the moves, are the website module's); the table is the one redirects kept.
 *
 * A row also holds the address's summary as its source last gave it (collection, slug, title, noindex and the two
 * dates), and whether it is public now (`live`): `publicAddresses` lists the live rows in one query instead of asking
 * every source. An entry that went offline keeps its row with `live` false, so republishing it under a new slug is a
 * move too. The dates are kept as the ISO text the source gave, so the list answers exactly what the sources would.
 */
export const publicPaths = pgTable('public_paths', {
  key: text('key').primaryKey(),
  path: text('path').notNull(),
  live: boolean('live').notNull().default(false),
  collection: text('collection').notNull().default(''),
  slug: text('slug').notNull().default(''),
  title: text('title').notNull().default(''),
  noindex: boolean('noindex').notNull().default(false),
  entryPublishedAt: text('entry_published_at').notNull().default(''),
  entryUpdatedAt: text('entry_updated_at').notNull().default(''),
  updatedAt: updatedAt()
}, t => [index('public_paths_path_idx').on(t.path)])
