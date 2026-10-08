/*
 * Site-level tables that are not collections. Pages, navigation and footer are collections:
 * see collections.generated.ts.
 */
import { DeployStatus, type SiteSettings, type ThemeTokens } from '@shadecms/schema'
import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, enumValues, id, updatedAt } from './_helpers'
import { users } from './auth'

export const deployStatusEnum = pgEnum('deploy_status', enumValues(DeployStatus))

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

/** Deploy webhook log: one row per webhook call (a debounced burst of requests). */
export const deploys = pgTable('deploys', {
  id: id(),
  status: deployStatusEnum('status').notNull().default('pending'),
  reasons: jsonb('reasons').$type<string[]>().notNull(),
  responseStatus: integer('response_status'),
  error: text('error'),
  requestedById: uuid('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  finishedAt: timestamp('finished_at', { withTimezone: true })
}, t => [
  index('deploys_created_at_idx').on(t.createdAt)
])
