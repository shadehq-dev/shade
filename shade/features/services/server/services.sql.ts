import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'
import { teamMembers } from '../../team/server'

/**
 * Settings of the foundation services (decision 0010): email, later payments and the rest. One row per service;
 * no row means not set up. Secrets are sealed with the vault, like plugin secrets (0007).
 */
export const serviceSettings = pgTable('service_settings', {
  /** `email`, `payments`. */
  name: text('name').primaryKey(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
