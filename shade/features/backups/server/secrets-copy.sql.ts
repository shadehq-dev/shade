import { sql } from 'drizzle-orm'
import { boolean, check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { teamMembers } from '../../../modules/team/team/server/index.ts'

/**
 * The owner's word that a copy of APP_SECRET and the backup key is kept apart from the server (decision 0004 point 17):
 * one row, or none while nobody confirmed. It holds a hash of the two values, never either, so the confirmation stops
 * counting once they change.
 */
export const backupSecretsCopy = pgTable('backup_secrets_copy', {
  /** Always true: the table holds one row. */
  id: boolean('id').primaryKey().default(true),
  /** The hash of the values confirmed (`keptSecretsFingerprint` in apps/api). */
  fingerprint: text('fingerprint').notNull(),
  confirmedBy: uuid('confirmed_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow()
}, t => [check('backup_secrets_copy_one_row', sql`${t.id}`)])
