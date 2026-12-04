import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { id } from '../db/columns.ts'

/** The migrations one upgrade applied: core's tags, and each module's. */
export interface AppliedMigrations {
  core: string[]
  plugins: Record<string, string[]>
}

/**
 * One row per upgrade (decision 0004 point 6): written by the container that migrates when it starts with a SHADE
 * version, a module version or migrations the last row did not have. Never changed afterwards.
 */
export const upgradeHistory = pgTable('upgrade_history', {
  id: id(),
  /** SHADE's version before, from the previous row; null for the first row. */
  shadeFrom: text('shade_from'),
  shadeTo: text('shade_to').notNull(),
  /** Every loaded module's version before (the previous row's `plugins_to`) and after. */
  modulesFrom: jsonb('plugins_from').$type<Record<string, string>>().notNull().default({}),
  modulesTo: jsonb('plugins_to').$type<Record<string, string>>().notNull().default({}),
  migrations: jsonb('migrations').$type<AppliedMigrations>().notNull().default({ core: [], plugins: {} }),
  /** Who ran it: the container role and host that migrated (`admin@<host>`). */
  ranBy: text('ran_by').notNull(),
  /** The backup taken before its migrations (its folder in the bucket, `backup-<time>-from-0038`); null when none was. */
  backupId: text('backup_id'),
  ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow()
}, t => [index('upgrade_history_ran_at_idx').on(t.ranAt)])
