import { bigint, index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'

/**
 * Every plugin's kv, trusted and untrusted (decision 0010 point 18; decision 0003 point 4: kv is a record, in Postgres,
 * in the backup, found, exported and erased by privacy). One row per key; a counter's count is in `counter`, changed by
 * one atomic statement. Named `pluginKvData` so `pluginKv` stays the service's name. Untrusted plugins' kv moved here
 * from `uploaded_plugin_data` (migration 0010). No foreign key to the plugin: a trusted plugin has no row of its own,
 * so uninstalling or removing a plugin deletes its keys (after its backup).
 */
export const pluginKvData = pgTable('plugin_kv', {
  plugin: text('plugin').notNull(),
  key: text('key').notNull(),
  /**
   * The user account the key belongs to (`forUser`, `personal: 'user'`), or null; its key is then
   * `\u001f<user id>\u001f<key>`. No foreign key yet: user accounts are the `visitors` table, in a higher layer than
   * kv, until the users pull request; privacy's account data erases them with the account meanwhile.
   */
  userId: uuid('user_id'),
  value: jsonb('value'),
  /** A counter's count (`increment`); null for a plain value. */
  counter: bigint('counter', { mode: 'number' }),
  /** When the key expires (`set(…, { ttlMs })`); null: kept until deleted, uninstalled or purged. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.plugin, t.key] }),
  index('plugin_kv_user_id_idx').on(t.userId)
])
