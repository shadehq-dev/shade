import { sql } from 'drizzle-orm'
import type { DataMigrationState } from './data-migrations.ts'
import { check, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * Background data migrations (decision 0004 point 6.1): one row per task core or a trusted plugin registered, at the version
 * it last ran. The worker runs a task a batch at a time, each batch in one transaction with its row: the cursor it
 * reached, how many rows it did and how many there are. A task's row stays after it is done, so the same version never
 * runs twice; a higher version starts it again from the beginning.
 */
export const dataMigrationsTable = pgTable('data_migrations', {
  /** `core:<name>` or `<plugin>:<name>`. */
  id: text('id').primaryKey(),
  /** The version this row is for: a registered version above it starts the task again. */
  version: integer('version').notNull(),
  /** `pending` (no batch done yet), `running`, `done`, `failed` or `paused`. */
  state: text('state').$type<DataMigrationState>().notNull().default('pending'),
  /** Where the last batch ended, as the task returned it; null before the first. */
  cursor: jsonb('cursor'),
  /** Batches done at this version: a queued batch for another number is stale and skipped. */
  batches: integer('batches').notNull().default(0),
  /** Rows the batches did, added up. */
  processed: integer('processed').notNull().default(0),
  /** How many rows there are, as the last batch that said so counted them; null when no batch did. */
  total: integer('total'),
  /** The failed tries of the batch under way (0 once it is done), and the last one's error, at most 500 characters. */
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  check('data_migrations_state_check', sql`${t.state} in ('pending', 'running', 'done', 'failed', 'paused')`),
  check('data_migrations_finished_check', sql`(${t.state} in ('done', 'failed')) = (${t.finishedAt} is not null)`)
])
