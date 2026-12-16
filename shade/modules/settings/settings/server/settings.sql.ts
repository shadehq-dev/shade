/*
 * Site-level settings, not a collection. The theme is the website module's since decision 0012.
 */
import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'
import { teamMembers } from '../../../team/team/server/index.ts'

/** Single row (id = 1). Missing row means DEFAULT_SETTINGS. */
export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1),
  /** `SiteSettings` as saved: a value may no longer fit (a time zone a newer runtime does not know); read with `readSettings`. */
  values: jsonb('values').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('settings_singleton', sql`${t.id} = 1`)
])
