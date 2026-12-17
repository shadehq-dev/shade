import { and, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { contactIdOf, contactIdsByEmail } from '../../../../modules/contacts/contacts/server/index.ts'
import { registerBulkLists } from '../../../../modules/email/email/server/index.ts'
import { mailingListSubscriptions as subs } from './mailing-lists.sql.ts'
import { own } from './data.ts'

/*
 * What email asks of the lists it sends for (email's `registerBulkLists`): who is still on a list when a queued list
 * mail is tried again, and ending an address's subscriptions when it is blocked for a hard bounce or a complaint.
 */

/** The addresses among `addresses` with a confirmed subscription to the list (lower case). */
async function confirmedAmong(db: DbOrTx, list: { plugin: string, list: string }, addresses: readonly string[]): Promise<string[]> {
  const byAddress = await contactIdsByEmail({ db }, addresses)
  if (!byAddress.size) return []
  const rows = await db.select({ contactId: subs.contactId }).from(subs).where(and(
    eq(subs.module, list.plugin),
    eq(subs.list, list.list),
    eq(subs.status, 'confirmed'),
    inArray(subs.contactId, [...byAddress.values()])
  ))
  const confirmed = new Set(rows.map(row => row.contactId))
  return [...byAddress].filter(([, id]) => confirmed.has(id)).map(([address]) => address)
}

/**
 * An address was blocked for a hard bounce or a complaint (decision 0013 point 22): every list it was confirmed on
 * ends there too, so no list counts it, and a fresh double opt-in is the only way back (and only once an admin lifts the block).
 */
async function endSubscriptions(db: DbOrTx, address: string, kind: 'hard' | 'complaint', now: Date): Promise<void> {
  const contactId = await contactIdOf({ db }, address)
  if (!contactId) return
  await db.update(subs)
    .set({ status: kind === 'hard' ? 'bounced' : 'complained', unsubscribedAt: now, endedBy: kind === 'hard' ? 'bounce' : 'complaint' })
    .where(and(eq(subs.contactId, contactId), inArray(subs.status, ['pending', 'confirmed'])))
}

registerBulkLists('mailing-lists', { confirmedAmong: own(confirmedAmong), endSubscriptions: own(endSubscriptions) })
