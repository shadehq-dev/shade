import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import type { Database } from './client'

/**
 * Applies pending SQL migrations from `folder` (the drizzle-kit `migrations/` output).
 * Used by the API on start in production (`MIGRATE_ON_START=true`); in development use `pnpm db:migrate`.
 * Modules keep their own history table (`migrationsTable`), so their migrations never mix with core's.
 */
export async function runMigrations(db: Database, folder: string, options: { migrationsTable?: string } = {}): Promise<void> {
  await migrate(db, { migrationsFolder: folder, ...options })
}

/** Where drizzle's migrator records the migrations it applied (its defaults, which core uses). */
const HISTORY = sql.raw('"drizzle"."__drizzle_migrations"')

/**
 * Rolls back the last applied migration, `tag` (e.g. `0006_pages_content_node_trees`), with its rollback script
 * `<folder>/rollbacks/<tag>.sql`, for a release whose migration changes stored data (decision 0058, amending 0017's
 * "releases only add tables and columns"): run with the new image, before the previous image starts again.
 *
 * One transaction: the script's statements, then the migration's row in drizzle's history, so the next
 * `runMigrations` applies it again. Refuses a migration without a rollback script, one that isn't applied, and one
 * that isn't the last applied (roll back the later ones first). A script that would lose something raises, and nothing
 * changes.
 */
export async function rollBackMigration(db: Database, folder: string, tag: string): Promise<void> {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string, when: number }[] }
  const entry = journal.entries.find(item => item.tag === tag)
  if (!entry) throw new Error(`No migration "${tag}" in ${folder}`)
  const script = join(folder, 'rollbacks', `${tag}.sql`)
  if (!existsSync(script)) throw new Error(`Migration "${tag}" has no rollback script (rollbacks/${tag}.sql)`)
  const statements = readFileSync(script, 'utf8').split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)

  await db.transaction(async (tx) => {
    const [last] = await tx.execute<{ created_at: string }>(sql`SELECT "created_at"::text AS "created_at" FROM ${HISTORY} ORDER BY "created_at" DESC LIMIT 1 FOR UPDATE`)
    if (!last || Number(last.created_at) < entry.when) throw new Error(`Migration "${tag}" is not applied`)
    if (Number(last.created_at) !== entry.when) {
      const later = journal.entries.find(item => item.when === Number(last.created_at))
      throw new Error(`Migration "${tag}" is not the last applied: roll back ${later ? `"${later.tag}"` : 'the later ones'} first`)
    }
    for (const statement of statements) await tx.execute(sql.raw(statement))
    await tx.execute(sql`DELETE FROM ${HISTORY} WHERE "created_at" = ${entry.when}`)
  })
}
