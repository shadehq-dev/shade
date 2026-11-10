import { sql } from 'drizzle-orm'
import type { DbOrTx } from './client.ts'

/**
 * Holds a Postgres advisory lock on `key` until `tx` ends (review foundation 4): one plugin's quota, the plugin switch,
 * an alert rule. The key is SHADE's (`shade:<key>`), hashed to the lock's number, so features never pick numbers or
 * prefixes of their own.
 */
export async function advisoryLock(tx: DbOrTx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shade:${key}`}))`)
}
