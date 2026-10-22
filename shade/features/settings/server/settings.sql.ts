/*
 * Site-level settings, not a collection. The theme is the website plugin's since decision 0013.
 */
import type { SiteSettings } from '../shared/settings'
import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'
import { teamMembers } from '../../team/server'

/** Single row (id = 1). Missing row means DEFAULT_SETTINGS. */
export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1),
  values: jsonb('values').$type<SiteSettings>().notNull(),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('settings_singleton', sql`${t.id} = 1`)
])
