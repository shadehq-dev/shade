import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { markSecret, updatedAt } from '../db/columns.ts'
import { teamMembers } from '../../modules/team/team/server/identity.sql.ts'

/**
 * Provider settings (decision 0013 point 1; was `service_settings`, then `capability_settings`): email, payments, accounts, and the
 * module manager's mark of the last secrets rotation. One row each;
 * no row means not set up. Secrets are sealed with the vault, like module secrets (0011).
 */
export const providerSettings = pgTable('provider_settings', {
  /** `email`, `payments`, `accounts`, `secrets-rotation`. */
  name: text('name').primaryKey(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
markSecret(providerSettings, ['secrets'])
