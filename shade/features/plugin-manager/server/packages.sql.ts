import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../platform/db/columns'
import { users } from '../../users/server/users.sql'

/**
 * Plugin packages installed with full access (decision 0044): signed by a trusted key, loaded by the API at start.
 * `package` is the file as it was signed, signature included, so every start checks it again (a key taken out of
 * SHADE_TRUSTED_PLUGIN_KEYS stops its packages from loading). Their switch and settings are rows of `plugins`.
 */
export const pluginPackages = pgTable('plugin_packages', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  /** The whole package file (PluginPackageFile), as signed. */
  package: jsonb('package').$type<Record<string, unknown>>().notNull(),
  /** The trusted key it was signed with. */
  signedBy: text('signed_by').notNull(),
  installedBy: uuid('installed_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Restarts an admin asked for (decision 0044: installed, updated and removed packages take effect after a restart).
 * Every API process that started before the latest request stops gracefully, and the platform starts it again.
 */
export const instanceRestarts = pgTable('instance_restarts', {
  id: id(),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
})
