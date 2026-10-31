import { customType, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'

/** Bytes as Postgres keeps them (`bytea`); the driver gives a Buffer, the service a Uint8Array. */
const bytea = customType<{ data: Uint8Array, driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: value => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: value => new Uint8Array(value)
})

/**
 * Every trusted plugin's private files (decision 0010 point 21; Dimitri, 31 October 2026: in Postgres, never on the
 * media drivers, whose bucket and `/uploads` folder are public). One row per file, at most `PLUGIN_FILE_MAX_BYTES`
 * each: in the backup, never served, found, exported and erased through the plugin's own personal data part, purged by
 * its declared retention kind (by `created_at`), and deleted with the plugin when it is uninstalled (after its backup).
 * No foreign key to the plugin, as kv: a trusted plugin has no row of its own.
 */
export const pluginFileData = pgTable('plugin_files', {
  plugin: text('plugin').notNull(),
  key: text('key').notNull(),
  contentType: text('content_type').notNull(),
  size: integer('size').notNull(),
  body: bytea('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.plugin, t.key] }),
  index('plugin_files_plugin_created_at_idx').on(t.plugin, t.createdAt)
])
