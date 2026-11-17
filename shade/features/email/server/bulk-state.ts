import { and, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { emailBulkSubscriptions } from './email.sql.ts'

/** The addresses among `addresses` with a confirmed subscription to the list (lower case). */
export async function confirmedAmong(db: DbOrTx, list: { plugin: string, list: string }, addresses: readonly string[]): Promise<string[]> {
  const rows = await db.select({ address: emailBulkSubscriptions.address }).from(emailBulkSubscriptions).where(and(
    eq(emailBulkSubscriptions.plugin, list.plugin),
    eq(emailBulkSubscriptions.list, list.list),
    eq(emailBulkSubscriptions.status, 'confirmed'),
    inArray(emailBulkSubscriptions.address, addresses.map(address => address.toLowerCase()))
  ))
  return rows.map(row => row.address)
}

/**
 * An address was blocked for a hard bounce or a complaint (decision 0010 point 29): every list it was confirmed on
 * ends there too, so no list counts it, and a fresh double opt-in is the only way back (and only once an admin lifts the block).
 */
export async function endSubscriptions(db: DbOrTx, address: string, kind: 'hard' | 'complaint', now: Date): Promise<void> {
  await db.update(emailBulkSubscriptions)
    .set({ status: kind === 'hard' ? 'bounced' : 'complained', unsubscribedAt: now, endedBy: kind === 'hard' ? 'bounce' : 'complaint' })
    .where(and(eq(emailBulkSubscriptions.address, address.toLowerCase()), inArray(emailBulkSubscriptions.status, ['pending', 'confirmed'])))
}
