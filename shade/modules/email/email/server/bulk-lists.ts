import { and, count, eq, gt, gte, ne, or, sql, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { emailLog, emailSuppressions } from './email.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The lists bulk mail goes to (decision 0013 point 24) are kept above email, by the business layer's mailing lists
 * (decision 0002 point 21.1), keyed to contacts. Email sends their mail and keeps the blocked addresses; through this
 * registry it asks the lists who is still on one, and tells them when an address is blocked.
 */

interface BulkLists {
  /** The addresses among `addresses` (lower case) with a confirmed subscription to the list. */
  confirmedAmong: (db: DbOrTx, list: { plugin: string, list: string }, addresses: readonly string[]) => Promise<string[]>
  /** An address was blocked for a hard bounce or a complaint (decision 0013 point 22): its subscriptions end. */
  endSubscriptions: (db: DbOrTx, address: string, kind: 'hard' | 'complaint', now: Date) => Promise<void>
}

const LISTS = createRegistry<BulkLists>('bulk lists', 'refuse')

/** Registers the lists bulk mail goes to (the mailing lists part). */
export function registerBulkLists(name: string, lists: BulkLists): void {
  LISTS.register(name, lists)
}

/** The addresses among `addresses` still confirmed on the list; none while no part keeps lists. */
export async function confirmedAmong(db: DbOrTx, list: { plugin: string, list: string }, addresses: readonly string[]): Promise<string[]> {
  const found = new Set<string>()
  for (const lists of LISTS.values()) for (const address of await lists.confirmedAmong(db, list, addresses)) found.add(address)
  return [...found]
}

/**
 * An address was blocked for a hard bounce or a complaint (decision 0013 point 22): every list it was confirmed on
 * ends there too, so no list counts it, and a fresh double opt-in is the only way back (and only once an admin lifts the block).
 */
export async function endSubscriptions(db: DbOrTx, address: string, kind: 'hard' | 'complaint', now: Date): Promise<void> {
  for (const lists of LISTS.values()) await lists.endSubscriptions(db, address, kind, now)
}

/**
 * Whether a block stands now on the address an SQL expression gives (decision 0013 point 22: a soft bounce only while
 * it lasts), for the lists' own queries.
 */
export const addressBlockedNow = (address: SQL, now: Date): SQL<boolean> => sql<boolean>`exists (select 1 from ${emailSuppressions}
  where ${emailSuppressions.address} = ${address} and (${emailSuppressions.reason} <> 'soft' or ${emailSuppressions.until} > ${now}))`

/**
 * The addresses a block stands on now, as a subquery to join once (`blocked_addresses.address`), for the queries that
 * count many rows: one pass over the blocks instead of one look-up per row. Same rule as `addressBlockedNow`. One row
 * per address (unique), so joining it never repeats a row.
 */
export function blockedAddressesNow(ctx: DataContext, now: Date) {
  return db(ctx).select({ address: emailSuppressions.address }).from(emailSuppressions)
    .where(or(ne(emailSuppressions.reason, 'soft'), gt(emailSuppressions.until, now))).as('blocked_addresses')
}

/**
 * Bulk mail sent in the 24 hours before `now`, per module, counted as its cap counts it: a send refused for a block is no
 * send. Only `plugin`'s when given.
 */
export async function bulkSentPerModule(ctx: DataContext, now: Date, plugin?: string): Promise<Map<string, number>> {
  const rows = await db(ctx).select({ plugin: emailLog.source, sent: count() }).from(emailLog)
    .where(and(eq(emailLog.kind, 'bulk'), gte(emailLog.createdAt, new Date(now.getTime() - 24 * 60 * 60_000)), ne(emailLog.status, 'suppressed'), plugin ? eq(emailLog.source, plugin) : undefined))
    .groupBy(emailLog.source)
  return new Map(rows.map(row => [row.plugin, row.sent]))
}
