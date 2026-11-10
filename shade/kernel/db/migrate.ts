import { migrate } from 'drizzle-orm/postgres-js/migrator'
import type { Database } from './client.ts'

/**
 * Applies pending SQL migrations from `folder` (the drizzle-kit `migrations/` output).
 * Used by the API on start in production (`MIGRATE_ON_START=true`); in development use `pnpm db:migrate`.
 * Modules keep their own history table (`migrationsTable`), so their migrations never mix with core's.
 */
export async function runMigrations(db: Database, folder: string, options: { migrationsTable?: string } = {}): Promise<void> {
  await migrate(db, { migrationsFolder: folder, ...options })
}
