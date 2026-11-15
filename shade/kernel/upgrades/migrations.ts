import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Database } from '../db/client.ts'
import { snakeName } from '../plugins/names.ts'

/*
 * Schema migrations across core and every plugin (decision 0002 point 6; decision 0049 point 9.2): which ones the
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

/** The `created_at` stamps in a history table of the `drizzle` schema; none when the table is not there yet. */
export async function appliedStamps(db: Database, table: string): Promise<Set<number>> {
  if (!/^__drizzle_migrations(_[a-z0-9_]+)?$/.test(table)) throw new Error(`Not a migrations history table: ${table}`)
  const applied = new Set<number>()
  try {
    for (const row of await db.$client.unsafe<{ created_at: string }[]>(`select created_at from drizzle."${table}"`)) applied.add(Number(row.created_at))
  } catch (cause) {
    // 42P01: the table is not there yet, so nothing was applied.
    if ((cause as { code?: string }).code !== '42P01') throw cause
  }
  return applied
}

/** The tags of a folder's migrations a history table has not applied. More applied than the folder carries is fine: releases only add. */
async function missingFrom(db: Database, folder: string, table: string): Promise<string[]> {
  const [journal, applied] = await Promise.all([readJournal(folder), appliedStamps(db, table)])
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
