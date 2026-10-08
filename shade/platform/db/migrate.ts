import { migrate } from 'drizzle-orm/postgres-js/migrator'
import type { Database } from './client'

/**
 * Applies pending SQL migrations from `folder` (the drizzle-kit `migrations/` output).
 * Used by the CMS on start in production (`MIGRATE_ON_START=true`); in development use `pnpm db:migrate`.
 */
export async function runMigrations(db: Database, folder: string): Promise<void> {
  await migrate(db, { migrationsFolder: folder })
}
