import { sql } from 'drizzle-orm'
import { check, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../kernel/db/columns'

/**
 * Plugins' processes as each worker runs them (decision 0003 point 1, decision 0010 point 16), shown on the Plugins
 * page. One row per plugin, process and worker (`holder`); rows of workers not seen for 24 hours are deleted by a core
 * schedule. Scaffold (plugin platform, Phase 3): nothing reads or writes it yet.
 */
export const pluginProcessStatus = pgTable('plugin_process_status', {
  plugin: text('plugin').notNull(),
  process: text('process').notNull(),
  /** The worker's id (host name + pid + start time). */
  holder: text('holder').notNull(),
  /** `singleton` or `per-instance`. */
  mode: text('mode').notNull(),
  /** `starting`, `running`, `backoff`, `failed` or `stopped`. */
  status: text('status').notNull(),
  restarts: integer('restarts').notNull().default(0),
  /** Scrubbed with the error log's `scrub`, at most 500 characters. */
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.plugin, t.process, t.holder] }),
  index('plugin_process_status_updated_at_idx').on(t.updatedAt),
  check('plugin_process_status_mode_check', sql`${t.mode} in ('singleton', 'per-instance')`),
  check('plugin_process_status_status_check', sql`${t.status} in ('starting', 'running', 'backoff', 'failed', 'stopped')`),
  check('plugin_process_status_last_error_check', sql`char_length(${t.lastError}) <= 500`)
])
