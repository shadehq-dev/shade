import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { log } from '../log.ts'

/** Drizzle client; `$client` is the underlying postgres.js pool (used to close it on shutdown). */
/** Drizzle client without a schema: services query tables they import (no relational `db.query`). */
export type Database = PostgresJsDatabase & { $client: postgres.Sql }
/** Transaction handle passed to `db.transaction(tx => ...)`. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
/** Accept either, so helpers can run inside or outside a transaction. */
export type DbOrTx = Database | Tx

/**
 * Creates a Drizzle client over a postgres.js pool. Call once per process and reuse.
 * @param url Postgres connection string, e.g. `postgres://user:pass@host:5432/db`.
 */
export function createDb(url: string, options: { max?: number } = {}): Database {
  const client = postgres(url, {
    max: options.max ?? 10,
    // Plain notices ("schema already exists, skipping" from every migration run) are noise in the logs; warnings stay, on one line.
    onnotice: (notice) => {
      if (notice.severity !== 'NOTICE') log.warn(`${notice.severity}: ${notice.message}`)
    }
  })
  const db = drizzle(client)
  // drizzle's driver passes date and JSON values through as they are (it maps its own columns to text first), and
  // postgres.js 4 lets the server decide each parameter's type: a Date or an object in a raw `sql` template would reach
  // the socket as it is. Written as text here: a Date as ISO 8601 (an instant, read as UTC), anything else as JSON.
  for (const type of DATE_TYPES) client.options.serializers[type] = asText
  for (const type of JSON_TYPES) client.options.serializers[type] = asJson
  return db
}

/** The date and time types (OIDs) drizzle's driver leaves as they are: date, time, timestamp, timestamptz, intervals and their arrays. */
const DATE_TYPES = ['1082', '1083', '1114', '1184', '1182', '1185', '1115', '1231'] as const
/** json and jsonb. */
const JSON_TYPES = ['114', '3802'] as const
const asText = (value: unknown): unknown => (value instanceof Date ? value.toISOString() : value)
const asJson = (value: unknown): unknown => (typeof value === 'string' ? value : JSON.stringify(value))
