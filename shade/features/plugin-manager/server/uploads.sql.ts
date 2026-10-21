import { boolean, jsonb, pgTable, primaryKey, smallint, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from '../../../kernel/db/columns'
import { users } from '../../users/server'
import type { SandboxPackageFile } from '../shared/untrusted'

/**
 * Untrusted plugins (decision 0007): sandbox packages an admin installed, run in the sandbox. Their switch and
 * settings are rows of `plugins` like a trusted plugin's. The tables keep their names until naming pull request 5
 * (decision 0004, point 18).
 */
export const uploadedPlugins = pgTable('uploaded_plugins', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The sandbox package without its code: what it asked for, and what the admin consented to. */
  manifest: jsonb('manifest').$type<Omit<SandboxPackageFile, 'code'>>().notNull(),
  code: text('code').notNull(),
  installedBy: uuid('installed_by').references(() => users.id, { onDelete: 'set null' }),
  /** The trusted key its file was signed with when it was installed (decision 0007); null when unsigned. */
  signedBy: text('signed_by'),
  /** Why the sandbox's watchdog stopped it and switched it off (decision 0007); cleared when it is switched on. */
  stoppedReason: text('stopped_reason'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/** An untrusted plugin's own kv; deleted with the plugin. */
export const uploadedPluginData = pgTable('uploaded_plugin_data', {
  plugin: text('plugin').notNull().references(() => uploadedPlugins.name, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt()
}, t => [primaryKey({ columns: [t.plugin, t.key] })])

/** One row: whether untrusted plugins are allowed at all (off by default, decision 0007). */
export const pluginUploads = pgTable('plugin_uploads', {
  id: smallint('id').primaryKey().default(1),
  allowed: boolean('allowed').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})
