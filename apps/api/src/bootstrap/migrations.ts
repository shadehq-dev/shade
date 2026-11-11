import type { Database } from '@shadestack/core/db'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** drizzle's own table of applied migrations (core's: no `migrationsTable` option, `runMigrations`). */
const APPLIED_TABLE = 'drizzle.__drizzle_migrations'

interface JournalEntry {
  tag: string
  when: number
}

/**
 * The migrations this image carries, in order: the entries of drizzle's journal (`meta/_journal.json` in `folder`).
 * `when` is the number drizzle stores as `created_at` when it applies the migration.
 */
export async function readJournal(folder: string): Promise<JournalEntry[]> {
  const journal = JSON.parse(await readFile(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] }
  return journal.entries
}

/**
 * The tags of the image's migrations the database has not applied yet (empty: ready). A database holding more than the
 * image carries is fine: releases only add (decision 0002 point 6). A database that never migrated misses all of them.
 */
export async function missingMigrations(db: Database, folder: string): Promise<string[]> {
  const journal = await readJournal(folder)
  const applied = new Set<number>()
  try {
    for (const row of await db.$client.unsafe<{ created_at: string }[]>(`select created_at from ${APPLIED_TABLE}`)) applied.add(Number(row.created_at))
  } catch (cause) {
    // 42P01: the table is not there yet, so nothing was applied.
    if ((cause as { code?: string }).code !== '42P01') throw cause
  }
  return journal.filter(entry => !applied.has(entry.when)).map(entry => entry.tag)
}
