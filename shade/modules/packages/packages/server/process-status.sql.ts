import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { updatedAt } from '../../../../kernel/db/columns.ts'
import type { ConnectionStatus } from '../../../../kernel/ports.ts'

/**
 * Modules' processes as each worker runs them (decision 0007 point 1, decision 0013 point 12), shown on the Modules
 * page. One row per module, process and worker (`holder`), written by the worker's supervisor at every change and
 * touched every minute while the worker runs; rows of workers not seen for 24 hours are deleted by a core schedule
 * (`PROCESS_STATUS_PURGE_SCHEDULE`). An admin's Restart is asked for here (`restart_requested_at`), and the workers follow it
 * at the `packages` message or their next re-read: the row is the truth, the message only says "re-read".
 */
export const moduleProcessStatus = pgTable('module_process_status', {
  module: text('module').notNull(),
  process: text('process').notNull(),
  /** The worker's id (host name + pid + a random part). */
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
  /** Beside the status: "standby on <holder>" for a singleton another worker runs, "lease lost: …". At most 200 characters. */
  note: text('note'),
  /** The process's long-lived connections and their states (decision 0014 point 13): at most 8, each with its scheme and host only. */
  connections: jsonb('connections').$type<ConnectionStatus[]>().notNull().default([]),
  /** When an admin last asked for a Restart of this process (on every worker that has it). */
  restartRequestedAt: timestamp('restart_requested_at', { withTimezone: true }),
  updatedAt: updatedAt()
}, t => [
  primaryKey({ columns: [t.module, t.process, t.holder] }),
  index('module_process_status_updated_at_idx').on(t.updatedAt),
  check('module_process_status_mode_check', sql`${t.mode} in ('singleton', 'per-instance')`),
  check('module_process_status_status_check', sql`${t.status} in ('starting', 'running', 'backoff', 'failed', 'stopped')`),
  check('module_process_status_last_error_check', sql`char_length(${t.lastError}) <= 500`),
  check('module_process_status_note_check', sql`char_length(${t.note}) <= 200`)
])
