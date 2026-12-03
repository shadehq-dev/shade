import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import type { Database, DbOrTx } from '../db/client.ts'
import { snakeName } from '../plugins/names.ts'

/*
 * Schema migrations across core and every plugin (decision 0004 point 6; decision 0002 point 9.2): which ones the
 * database still lacks. Core's history is drizzle's `drizzle.__drizzle_migrations`, each plugin's its own
 * `drizzle.__drizzle_migrations_<snake_name>`, so the two never mix.
 */

/** One migration a folder carries: drizzle's journal entry. `when` is what drizzle stores as `created_at` once applied. */
export interface JournalEntry {
  tag: string
  when: number
}

/** Where the migrations come from: core's folder, and each plugin's with its name. */
export interface MigrationSources {
  core?: string
  plugins?: readonly { name: string, folder: string }[]
}

/** The migrations the database lacks, by tag: core's, and each plugin's that lacks any. */
export interface PendingMigrations {
  core: string[]
  plugins: Record<string, string[]>
}

/** The history table of a plugin's migrations, in the `drizzle` schema. */
export const pluginMigrationsTable = (plugin: string): string => `__drizzle_migrations_${snakeName(plugin)}`

/** The history table of core's migrations, in the `drizzle` schema. */
export const CORE_MIGRATIONS_TABLE = '__drizzle_migrations'

/** The migrations a folder carries, in order: the entries of drizzle's journal (`meta/_journal.json`). */
export async function readJournal(folder: string): Promise<JournalEntry[]> {
  const journal = JSON.parse(await readFile(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] }
  return journal.entries
}

/**
 * The `created_at` stamps in a history table of the `drizzle` schema; none when the table is not there yet. Through the
 * handle it is given (a request's too), and safe inside a transaction: it looks the table up first.
 */
export async function appliedStamps(db: DbOrTx, table: string): Promise<Set<number>> {
  if (!/^__drizzle_migrations(_[a-z0-9_]+)?$/.test(table)) throw new Error(`Not a migrations history table: ${table}`)
  const [found] = await db.execute<{ found: string | null }>(sql`select to_regclass(${`drizzle.${table}`}) as found`)
  if (!found?.found) return new Set()
  const rows = await db.execute<{ created_at: string }>(sql`select created_at from drizzle.${sql.identifier(table)}`)
  return new Set(rows.map(row => Number(row.created_at)))
}

/**
 * Whether any of a plugin's schema migrations ran: none means a first install, with no data of its own yet. Safe inside
 * a transaction: it looks the history table up first rather than reading one that may not be there.
 */
export async function pluginHasMigrated(db: DbOrTx, plugin: string): Promise<boolean> {
  const table = `drizzle.${pluginMigrationsTable(plugin)}`
  const [found] = await db.execute<{ found: string | null }>(sql`select to_regclass(${table}) as found`)
  if (!found?.found) return false
  const [row] = await db.execute<{ any: boolean }>(sql`select exists (select 1 from drizzle.${sql.identifier(pluginMigrationsTable(plugin))}) as any`)
  return row?.any === true
}

/** The tags of a folder's migrations a history table has not applied. More applied than the folder carries is fine: releases only add. */
async function missingFrom(db: Database, folder: string, table: string): Promise<string[]> {
  const [journal, applied] = await Promise.all([readJournal(folder), appliedStamps(db, table)])
  return missingTags(journal, applied)
}

/** The tags of a journal's migrations not among the `applied` stamps, in order. */
export function missingTags(journal: readonly JournalEntry[], applied: ReadonlySet<number>): string[] {
  return journal.filter(entry => !applied.has(entry.when)).map(entry => entry.tag)
}

/**
 * The migrations of core and of every plugin given that the database has not applied yet (both empty: nothing to do).
 * A database that never migrated misses all of them; an older image on a newer database misses none.
 */
export async function pendingMigrations(db: Database, sources: MigrationSources): Promise<PendingMigrations> {
  const core = sources.core ? await missingFrom(db, sources.core, CORE_MIGRATIONS_TABLE) : []
  const plugins: Record<string, string[]> = {}
  for (const { name, folder } of sources.plugins ?? []) {
    const missing = await missingFrom(db, folder, pluginMigrationsTable(name))
    if (missing.length) plugins[name] = missing
  }
  return { core, plugins }
}

/** How many migrations are pending in all. */
export function countPending(pending: PendingMigrations): number {
  return pending.core.length + Object.values(pending.plugins).reduce((sum, tags) => sum + tags.length, 0)
}

/** The first pending migration, named for a message: `0064_x` for core's, `shop: 0003_x` for a plugin's. */
export function firstPending(pending: PendingMigrations): string | undefined {
  if (pending.core[0]) return pending.core[0]
  const [name, tags] = Object.entries(pending.plugins)[0] ?? []
  return name && tags?.[0] ? `${name}: ${tags[0]}` : undefined
}
