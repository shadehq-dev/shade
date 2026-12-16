import { sql } from 'drizzle-orm'
import type { BackupTarget } from '../../modules/backups/backups/server/backup.ts'
import type { BackupManifest } from '../../modules/backups/backups/shared/backups.ts'
import type { Database, DbOrTx } from '../../kernel/db/index.ts'
import { runMigrations } from '../../kernel/db/migrate.ts'

/*
 * What the backup tests share: a bucket in memory, and a "dump" that needs no `pg_dump`: every public table's rows as JSON,
 * with a sink that rebuilds a database from it (the real migrations for the schema, then the rows), so a restore and a
 * rehearsal can be run for real against the test Postgres.
 */

export const MIGRATIONS_DIR = new URL('../../kernel/db/migrations', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

/** A bucket in memory: objects by key, listed with their sizes and streamed in small pieces. */
export function fakeTarget() {
  const objects = new Map<string, Uint8Array>()
  const target: BackupTarget = {
    put: async (key, body) => {
      const chunks: Buffer[] = []
      for await (const chunk of body) chunks.push(Buffer.from(chunk))
      const all = Buffer.concat(chunks)
      objects.set(key, all)
      return { bytes: all.length }
    },
    get: async key => objects.get(key) ?? null,
    getStream: async (key) => {
      const body = objects.get(key)
      if (!body) return null
      return (async function* () {
        for (let offset = 0; offset < body.length; offset += 4096) yield body.subarray(offset, offset + 4096)
      })()
    },
    delete: async (key) => {
      objects.delete(key)
    },
    list: async prefix => [...objects].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, body]) => ({ key, size: body.length, lastModified: new Date(0) }))
  }
  return { objects, target }
}

export async function* chunks(...parts: string[]) {
  for (const part of parts) yield Buffer.from(part)
}

const tablesOf = async (db: DbOrTx) => (await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`)).map(row => row.tablename)

/** The dump: every public table's rows as JSON, in one piece. */
export async function* rowsDump(db: DbOrTx): AsyncGenerator<Buffer> {
  const dump: Record<string, unknown> = {}
  for (const name of await tablesOf(db)) {
    const [row] = await db.execute<{ rows: unknown }>(sql`select coalesce(json_agg(t), '[]'::json) as rows from ${sql.identifier(name)} t`)
    dump[name] = row!.rows
  }
  yield Buffer.from(JSON.stringify(dump))
}

/**
 * The sink that stands for `pg_restore`: the real migrations make the schema (and the `drizzle` table that says which
 * ran), then the rows of the dump go in, in one transaction with constraints off. `change` may alter the rows first: how
 * the tests make a restore that does not match.
 */
export function rowsSink(scratch: Database, change: (dump: Record<string, Record<string, unknown>[]>) => void = () => {}) {
  return async (stream: AsyncIterable<Uint8Array>) => {
    const parts: Buffer[] = []
    for await (const part of stream) parts.push(Buffer.from(part))
    const dump = JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, Record<string, unknown>[]>
    change(dump)
    await runMigrations(scratch, MIGRATIONS_DIR)
    await scratch.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      for (const name of await tablesOf(tx)) await tx.execute(sql`truncate ${sql.identifier(name)} cascade`)
      for (const [name, rows] of Object.entries(dump)) {
        if (rows.length) await tx.execute(sql`insert into ${sql.identifier(name)} select * from json_populate_recordset(null::${sql.identifier(name)}, ${JSON.stringify(rows)}::json)`)
      }
    })
  }
}

/** The migrations as the manifest records them for these tests: the stamps of the history table. */
export async function stampedMigrations(db: DbOrTx): Promise<BackupManifest['migrations']> {
  const rows = await db.execute<{ created_at: string }>(sql`select created_at from drizzle.__drizzle_migrations order by created_at`)
  return { core: rows.map(row => String(row.created_at)), modules: {} }
}
