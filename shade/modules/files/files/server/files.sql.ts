import { customType, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'

/** Bytes as Postgres keeps them (`bytea`); the driver gives a Buffer, the service a Uint8Array. */
const bytea = customType<{ data: Uint8Array, driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: value => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: value => new Uint8Array(value)
})

/**
 * Every trusted module's private files (decision 0013 point 17: in Postgres, never on the
 * media drivers, whose bucket and `/uploads` folder are public). One row per file, at most `PLUGIN_FILE_MAX_BYTES`
 * each: in the backup, never served, found, exported and erased through the module's own personal data part, purged by
 * its declared retention kind (by `created_at`), and deleted with the module when it is uninstalled (after its backup).
 * No foreign key to the module, as kv: a trusted module has no row of its own.
 */
export const moduleFileData = pgTable('module_files', {
  module: text('module').notNull(),
  key: text('key').notNull(),
  contentType: text('content_type').notNull(),
  size: integer('size').notNull(),
  body: bytea('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.module, t.key] }),
  index('module_files_module_created_at_idx').on(t.module, t.createdAt)
])
