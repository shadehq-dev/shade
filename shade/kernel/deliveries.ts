import { and, count, desc, eq, getTableColumns, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgSelect, PgTable } from 'drizzle-orm/pg-core'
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

/** A column whose values are `D`: what the helpers below write into a table they do not know. */
type Column<D> = PgColumn & { _: { data: D } }

/**
 * A table of deliveries sent over the network and tried again (webhooks, channels): a row per delivery with its `id`,
 * its `status` (`queued` → `sending` → `delivered` / `failed`), the count of tries in `attempts`, the last answer's
 * `responseStatus` and `error`, when it was made (`createdAt`) and when its status last changed (`at`).
 */
export type TriedDeliveryTable = PgTable & {
  id: Column<string>
  status: Column<string>
  attempts: Column<number>
  responseStatus: Column<number>
  error: Column<string>
  createdAt: Column<Date>
  at: Column<Date>
}

/** A `sending` delivery older than this was cut off (its worker stopped): the queue gives it again. */
export const SENDING_CUT_OFF_MS = 60_000

/** How a delivery's status is shown: one cut off while `sending` is `queued`, as the queue gives it again. */
export function shownStatus(row: { status: string, at: Date }, now = Date.now()): string {
  return row.status === 'sending' && row.at.getTime() < now - SENDING_CUT_OFF_MS ? 'queued' : row.status
}

/**
 * Claims delivery `id` for a try: while it is in one of `from` (or was cut off while `sending`) it becomes `sending`,
 * its try counted in `attempts`. The row as claimed, or null when it is not waiting (sent again, delivered, gone).
 */
export async function claimDelivery<T extends TriedDeliveryTable>(db: DbOrTx, table: T, id: string, from: readonly string[]) {
  // Drizzle checks what an update sets against a table it knows; `T` is known here only by the shape above.
  const deliveries: TriedDeliveryTable = table
  const [claimed] = await db.update(deliveries)
    .set({ status: 'sending', attempts: sql`${table.attempts} + 1`, at: new Date() })
    .where(and(eq(table.id, id), or(
      inArray(table.status, [...from]),
      and(eq(table.status, 'sending'), lt(table.at, new Date(Date.now() - SENDING_CUT_OFF_MS)))
    )))
    .returning(getTableColumns(table))
  return claimed ?? null
}

/**
 * Records how a try went: `delivered`, or after a failure `queued` for the next try or `failed` on the `last`. Only
 * while the delivery is still in this try's claim (`row.attempts`): a try cut off and claimed again changes nothing.
 * The status written, or null when nothing was.
 */
export async function settleTry(
  db: DbOrTx,
  table: TriedDeliveryTable,
  row: { id: string, attempts: number },
  result: { ok: boolean, status: number | null, error: string | null },
  last: boolean
): Promise<'delivered' | 'queued' | 'failed' | null> {
  const status = result.ok ? 'delivered' : last ? 'failed' : 'queued'
  const settled = await settleDelivery(db, table, eq(table.id, row.id), { status, responseStatus: result.status, error: result.ok ? null : result.error, at: new Date() }, { attempts: row.attempts })
  return settled ? status : null
}

/**
 * A queue's last word on delivery `id`, past its tries without one of its own (it stopped part way): `failed` with
 * `error`'s message, so it can be sent again, unless it was delivered. The row given up, or null.
 */
export async function giveUpDelivery<T extends TriedDeliveryTable>(db: DbOrTx, table: T, id: string, error: unknown) {
  const deliveries: TriedDeliveryTable = table
  const [row] = await db.update(deliveries).set({ status: 'failed', error: error instanceof Error ? error.message : 'It stopped part way', at: new Date() })
    .where(and(eq(table.id, id), ne(table.status, 'delivered')))
    .returning(getTableColumns(table))
  return row ?? null
}

/**
 * Page `page` (from 1) of the deliveries `of` picks, newest first, `size` a page, with how many there are in all.
 * `rows` is the part's own select of its table as a dynamic query (`db.select().from(table).$dynamic()`), so the rows
 * keep their table's type.
 */
export async function deliveryPage<Q extends PgSelect>(db: DbOrTx, table: TriedDeliveryTable, rows: Q, of: SQL, page: number, size: number) {
  const offset = (Math.max(1, Math.floor(page)) - 1) * size
  const [items, [total]] = await Promise.all([
    rows.where(of).orderBy(desc(table.createdAt)).limit(size).offset(offset),
    db.select({ value: count() }).from(table).where(of)
  ])
  return { rows: items, total: total?.value ?? 0 }
}
