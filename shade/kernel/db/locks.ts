import { sql } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import type { DbOrTx } from './client.ts'

/**
 * Holds a Postgres advisory lock on `key` until `tx` ends (review foundation 4): one module's quota, the module switch,
 * an alert rule. The key is SHADE's (`shade:<key>`), hashed to the lock's number, so features never pick numbers or
 * prefixes of their own. Refused on a handle that is not a transaction: the statement would run in a transaction of
 * its own and release the lock at once, serialising nothing. Keys starting `package:` are the modules' (the SDK's
 * `lockKey`, `package:<name>:<key>`): core never names one.
 */
export async function advisoryLock(tx: DbOrTx, key: string, options: { shared?: boolean } = {}): Promise<void> {
  if (!(tx instanceof PgTransaction)) throw new Error('advisoryLock needs a transaction: on the database handle the lock is released at once')
  // Shared: held by many at once, and only an exclusive holder of the same key waits for them (and they for it).
  if (options.shared) await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${`shade:${key}`}))`)
  else await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shade:${key}`}))`)
}
