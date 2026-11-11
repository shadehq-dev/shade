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
  return drizzle(client)
}
