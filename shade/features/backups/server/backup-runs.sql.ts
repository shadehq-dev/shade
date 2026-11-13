import { sql } from 'drizzle-orm'
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * Every backup and restore rehearsal the worker started (decision 0003 point 9): how it went, for the admin's health line and
 * the `backups` alert. The backup itself is in the target; this only says that it was made. A run still `running` after
 * a day was cut off (the worker stopped): the next run marks it failed.
 */
export const backupRuns = pgTable('backup_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** `backup` or `rehearsal`. */
  kind: text('kind').notNull(),
  /** `running`, `ok` or `failed`. */
  outcome: text('outcome').notNull().default('running'),
  /** The backup's folder name (`backup-<time>`): the one taken, or the one rehearsed. */
  backupId: text('backup_id'),
  /** The bytes the backup's parts take in the target. */
  bytes: bigint('bytes', { mode: 'number' }),
  /** How the run failed: scrubbed, at most 500 characters. */
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** Tables the restore check compared (rehearsals). */
  tables: integer('tables')
}, t => [
  index('backup_runs_kind_started_idx').on(t.kind, t.startedAt),
  check('backup_runs_kind_check', sql`${t.kind} in ('backup', 'rehearsal')`),
  check('backup_runs_outcome_check', sql`${t.outcome} in ('running', 'ok', 'failed')`),
  check('backup_runs_finished_check', sql`(${t.outcome} = 'running') = (${t.finishedAt} is null)`)
])
