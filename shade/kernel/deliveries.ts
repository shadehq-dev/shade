import { and, eq, inArray, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { DbOrTx } from './db/index.ts'

/**
 * Settling a delivery's try (the state machines audit, S2). Webhook deliveries, form deliveries and the emails tried
 * again each keep a row whose `status` goes `queued` → `sending` → `delivered` / `failed` (or back to `queued`). A try
 * claims the row first (each feature's own conditional update, which also counts the try in `attempts`); it settles
 * only while the row is still in the claim it made. A try that was cut off (its lease or time-out passed and the row
 * was claimed again, or given up) and finishes late finds the row changed and changes nothing, so it can never write
 * `failed` over a newer `delivered`.
 */

/** A table of deliveries: a `status` and the count of tries in `attempts`. */
export type DeliveryTable = PgTable & { status: PgColumn, attempts: PgColumn }

/**
 * Writes `set` on the row `key` picks, only while it is still `claimed` (default `sending`; a list: any of them) and, when `attempts` is
 * given (what the claim returned), still on that try. True when the row was settled, false when it no longer was the
 * claim this try made (nothing is written).
 */
export async function settleDelivery<T extends DeliveryTable>(
  db: DbOrTx,
  table: T,
  key: SQL | undefined,
  set: Partial<T['$inferInsert']>,
  claim: { status?: string | readonly string[], attempts?: number } = {}
): Promise<boolean> {
  const settled = await db.update(table).set(set)
    .where(and(key, (Array.isArray(claim.status) ? inArray(table.status, claim.status) : eq(table.status, (claim.status as string | undefined) ?? 'sending')), claim.attempts === undefined ? undefined : eq(table.attempts, claim.attempts)))
    .returning({ status: table.status })
  return settled.length > 0
}

/**
 * The sweep of a delivery state machine: every row still in one of `claimed` (a try that was cut off: SHADE stopped
 * during it, so nothing will ever settle it) and made before `before` gets `set` (its `failed`, saying why). Each row
 * is written only while it is still in that claim, so a try that finishes meanwhile keeps its outcome. Returns how
 * many it settled.
 */
export async function sweepDeliveries<T extends DeliveryTable>(
  db: DbOrTx,
  table: T,
  stale: SQL,
  set: Partial<T['$inferInsert']>,
  claimed: string | readonly string[]
): Promise<number> {
  const swept = await db.update(table).set(set)
    .where(and(stale, Array.isArray(claimed) ? inArray(table.status, claimed) : eq(table.status, claimed as string)))
    .returning({ status: table.status })
  return swept.length
}
