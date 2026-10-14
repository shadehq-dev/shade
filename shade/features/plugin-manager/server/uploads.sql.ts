import { boolean, jsonb, pgTable, primaryKey, smallint, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'
import type { PluginFile } from '../shared/uploads'

/**
 * Plugins an admin uploaded (decision 0034), run in the sandbox. Their switch and settings are rows of `plugins`
 * like a built-in plugin's.
 */
export const uploadedPlugins = pgTable('uploaded_plugins', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The plugin file without its code: what it asked for, and what the admin consented to. */
  manifest: jsonb('manifest').$type<Omit<PluginFile, 'code'>>().notNull(),
  code: text('code').notNull(),
  installedBy: uuid('installed_by').references(() => users.id, { onDelete: 'set null' }),
  /** The trusted key its file was signed with when it was installed (decision 0040); null when unsigned. */
  signedBy: text('signed_by'),
  /** Why the sandbox's watchdog stopped it and switched it off (decision 0040); cleared when it is switched on. */
  stoppedReason: text('stopped_reason'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** An uploaded plugin's own key-value storage; deleted with the plugin. */
export const uploadedPluginData = pgTable('uploaded_plugin_data', {
  plugin: text('plugin').notNull().references(() => uploadedPlugins.name, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt()
}, t => [primaryKey({ columns: [t.plugin, t.key] })])

/** One row: whether admins may upload plugins at all (off by default, decision 0034). */
export const pluginUploads = pgTable('plugin_uploads', {
  id: smallint('id').primaryKey().default(1),
  allowed: boolean('allowed').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
