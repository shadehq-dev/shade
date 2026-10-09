import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/**
 * Settings of the foundation services (decision 0012): email, later payments and the rest. One row per service;
 * no row means not set up. Secrets are sealed with the vault, like plugin secrets (0011).
 */
export const serviceSettings = pgTable('service_settings', {
  /** `email`, `payments`. */
  name: text('name').primaryKey(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
