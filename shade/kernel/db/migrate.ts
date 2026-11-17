import { migrate } from 'drizzle-orm/postgres-js/migrator'
import type { Database } from './client.ts'
import { appliedStamps, CORE_MIGRATIONS_TABLE, readJournal } from '../upgrades/migrations.ts'

/**
 * Applies pending SQL migrations from `folder` (the drizzle-kit `migrations/` output).
 * Used by the API on start in production (`MIGRATE_ON_START=true`); in development use `pnpm db:migrate`.
 * Modules keep their own history table (`migrationsTable`), so their migrations never mix with core's.
 * A database whose history predates the folder's first migration (a squash, decision 0002 point 6) is refused:
 * nothing converts it.
 */
export async function runMigrations(db: Database, folder: string, options: { migrationsTable?: string } = {}): Promise<void> {
  await assertKnownHistory(db, folder, options.migrationsTable ?? CORE_MIGRATIONS_TABLE)
  await migrate(db, { migrationsFolder: folder, ...options })
}

/**
 * Fails when the history table holds migrations but not the folder's first one: the database was migrated by a
 * history that was squashed since (before 0.1.0 there are no live instances, so nothing converts it). An empty or
 * missing history is a new database; one that applied the first migration is this history.
 */
export async function assertKnownHistory(db: Database, folder: string, table: string): Promise<void> {
  const [journal, applied] = await Promise.all([readJournal(folder), appliedStamps(db, table)])
  const first = journal[0]
  if (!first || applied.size === 0 || applied.has(first.when)) return
  throw new Error(
    `This database was migrated by an earlier migration history (drizzle.${table}: ${applied.size} applied, none of them ${first.tag}). `
    + 'SHADE squashed its migrations into one baseline before 0.1.0 and does not convert older databases. '
    + 'Reset it: drop and create the database (development: the `shade` database of the postgres container), then start again and reseed (`pnpm site:content` in the SHADE workspace).'
  )
}
