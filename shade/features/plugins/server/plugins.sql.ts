import { boolean, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/**
 * State and settings of each plugin of the catalog (decision 0011). No row: the plugin is off, with no settings.
 * Plugins' own tables always exist (created on start), empty while unused.
 */
export const plugins = pgTable('plugins', {
  /** The plugin's name (`contact-form`). */
  name: text('name').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  /** Values of the plugin's settings, except secrets. */
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  /** Secret settings by name, each sealed with the vault (platform/vault.ts). Never sent to the browser. */
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
