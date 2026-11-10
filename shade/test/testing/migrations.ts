import { cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { createDb, type Database } from '../../kernel/db/index.ts'
import { runMigrations } from '../../kernel/db/migrate.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/** Core's migrations folder. */
export const MIGRATIONS = fileURLToPath(new URL('../../kernel/db/migrations', import.meta.url))

/** A test database migrated up to just before one migration, to run it on rows as they were written before it. */
export interface DatabaseBefore {
  db: Database
  query: <T extends Record<string, unknown>>(text: string) => Promise<T[]>
  /** Runs the migration, statement by statement, as drizzle does. */
  migrate: () => Promise<void>
  drop: () => Promise<void>
}

/**
 * A new database with every migration before `migration` (its tag, `0011_users_team_and_users_renamed`) applied, and
 * none from it on: later migrations may expect its names. Needs `TEST_DATABASE_URL`.
 */
export async function databaseBefore(migration: string): Promise<DatabaseBefore> {
  const name = `shade_test_${randomBytes(6).toString('hex')}`
  const admin = postgres(TEST_DATABASE_URL!, { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`)
  } finally {
    await admin.end()
  }
  const url = new URL(TEST_DATABASE_URL!)
  url.pathname = `/${name}`
  const db = createDb(url.toString(), { max: 2 })
  const query = <T extends Record<string, unknown>>(text: string) => db.$client.unsafe(text) as unknown as Promise<T[]>

  // A copy of the migrations folder without `migration` and those after it.
  const folder = mkdtempSync(join(tmpdir(), 'shade-migrations-'))
  cpSync(MIGRATIONS, folder, { recursive: true })
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number, tag: string }[] }
  const from = journal.entries.find(entry => entry.tag === migration)?.idx
  if (from === undefined) throw new Error(`No migration ${migration}`)
  for (const entry of journal.entries.filter(entry => entry.idx >= from)) {
    unlinkSync(join(folder, `${entry.tag}.sql`))
    unlinkSync(join(folder, 'meta', `${String(entry.idx).padStart(4, '0')}_snapshot.json`))
  }
  journal.entries = journal.entries.filter(entry => entry.idx < from)
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  try {
    await runMigrations(db, folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }

  return {
    db,
    query,
    migrate: async () => {
      const sql = readFileSync(join(MIGRATIONS, `${migration}.sql`), 'utf8')
      for (const statement of sql.split('--> statement-breakpoint')) await query(statement)
    },
    drop: async () => {
      await db.$client.end()
      const admin = postgres(TEST_DATABASE_URL!, { max: 1, onnotice: () => {} })
      try {
        await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      } finally {
        await admin.end()
      }
    }
  }
}
