import { bigint, index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'

/**
 * Every plugin's kv (decision 0010; decision 0003 point 4: kv is a record, in Postgres, in the backup, found, exported
 * and erased by privacy). One row per key; a counter's count is in `counter`, changed by one atomic upsert. Named
 * `pluginKvData` so `pluginKv` stays the service's name. Scaffold (plugin platform, Phase 3): nothing reads or writes
 * it yet; untrusted plugins' storage moves here from `uploaded_plugin_data` with the kv pull request.
 */
export const pluginKvData = pgTable('plugin_kv', {
  plugin: text('plugin').notNull(),
  key: text('key').notNull(),
  /**
   * The user account the key belongs to (`forUser`, `personal: 'user'`), or null. No foreign key yet: user accounts
   * are the `visitors` table, in a higher layer than kv, until the users pull request; privacy erases them meanwhile.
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
