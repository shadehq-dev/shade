import { boolean, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/**
 * State and settings of each module of the catalog (decision 0011). No row: the module is off, with no settings.
 * Modules' own tables always exist (created on start), empty while unused.
 */
export const modules = pgTable('modules', {
  /** The module's name (`appointments`). */
  name: text('name').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  /** Values of the module's settings, except secrets. */
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  /** Secret settings by name, each sealed with the vault (kernel/vault.ts). Never sent to the browser. */
  secrets: jsonb('secrets').$type<Record<string, string>>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
markSecret(modules, ['secrets'])

/**
 * What an uninstall deleted (decision 0011: uninstall takes a backup first): the module's settings without
 * secrets, its tables and its collections' entries, as JSON. Kept until an admin deletes it; it may hold personal
 * data (form submissions), so it is only readable with `packages.manage`.
 */
export const moduleBackups = pgTable('module_backups', {
  id: id(),
  module: text('module').notNull(),
  version: text('version').notNull(),
  /** Rows backed up, over all tables and collections. */
  rows: integer('rows').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  createdBy: uuid('created_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt()
}, t => [
  index('module_backups_created_at_idx').on(t.createdAt)
])
