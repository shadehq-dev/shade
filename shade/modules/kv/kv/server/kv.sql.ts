import { bigint, index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'

/**
 * Every module's kv, trusted and untrusted (decision 0013 point 14; decision 0007 point 4: kv is a record, in Postgres,
 * in the backup, found, exported and erased by privacy). One row per key; a counter's count is in `counter`, changed by
 * one atomic statement. Named `moduleKvData` so `moduleKv` stays the service's name. Untrusted modules' kv is here too.
 * No foreign key to the module: a trusted module has no row of its own,
 * so uninstalling or removing a module deletes its keys (after its backup).
 */
export const moduleKvData = pgTable('module_kv', {
  module: text('module').notNull(),
  key: text('key').notNull(),
  /**
   * The user account the key belongs to (`forAccount`, `personal: 'account'`), or null; its key is then
   * `\u001f<user id>\u001f<key>`. No foreign key: kv's keys go with the account through privacy's account data
   * (`registerAccountData`, kv's manifest), as files and notifications do.
   */
  accountId: uuid('account_id'),
  value: jsonb('value'),
  /** A counter's count (`increment`); null for a plain value. */
  counter: bigint('counter', { mode: 'number' }),
  /** When the key expires (`set(…, { ttlMs })`); null: kept until deleted, uninstalled or purged. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.module, t.key] }),
  index('module_kv_account_id_idx').on(t.accountId)
])
