/*
 * Site-level tables that are not collections. Pages, navigation and footer are collections:
 * see features/entries/server/collections.generated.sql.ts.
 */
import type { SiteSettings } from '../shared/settings'
import type { ThemeTokens } from '../shared/theme'
import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/** Single row (id = 1). Missing row means DEFAULT_THEME. */
export const theme = pgTable('theme', {
  id: integer('id').primaryKey().default(1),
  tokens: jsonb('tokens').$type<ThemeTokens>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('theme_singleton', sql`${t.id} = 1`)
])

/** Single row (id = 1). Missing row means DEFAULT_SETTINGS. */
export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1),
  values: jsonb('values').$type<SiteSettings>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
}, t => [
  check('settings_singleton', sql`${t.id} = 1`)
])
