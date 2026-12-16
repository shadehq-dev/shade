import { eq, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isForeignKeyViolation, toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import { registerContactDirectory, registerContactTable, registerPersonalData } from '../../../../features/privacy/server/index.ts'
import { contacts } from './contacts.sql.ts'
import { db, own } from './data.ts'
import { inTransaction } from '../../../../kernel/context.ts'

/*
 * What contacts keep about people (decision 0002 point 24), registered by contacts itself (cleanup step 5), so privacy
 * never reads its table: the table modules refer to, where a person's contacts are found, and the contacts as a kind
 * of personal data.
 */

// A module table referring to a contact (`contactReference`) holds that person's data: its module must find and
// erase it, or it does not load.
registerContactTable(contacts)

/** The ids of the contact of this address and of the contacts linked to these accounts (privacy's directory). */
async function contactIdsOf(db: DbOrTx, email: string, accountIds: readonly string[]): Promise<string[]> {
  const byAccount = accountIds.length ? sql` or ${contacts.accountId} in (${sql.join(accountIds.map(id => sql`${id}`), sql`, `)})` : sql``
  return (await db.select({ id: contacts.id }).from(contacts).where(sql`${contacts.email} = ${email}${byAccount}`)).map(row => row.id)
}

registerContactDirectory({ idsOf: own(contactIdsOf) })

// The contacts themselves: erased after every module's rows (`contacts: true`), so what refers to one is gone first.
// A contact that rows the law keeps still refer to (an order's, `on delete restrict`) stays, counted as kept.
registerPersonalData({
  key: 'contacts',
  label: 'privacy.kinds.contacts',
  keepReason: 'privacy.kinds.contactsKept',
  contacts: true,
  find: async (ctx, _email, _accountIds, contactIds) => contactIds.length
    ? (await db(ctx).select().from(contacts).where(inArray(contacts.id, [...contactIds])))
        .map(row => ({ email: row.email, confirmedAt: toIsoOrNull(row.confirmedAt), language: row.language, createdAt: toIso(row.createdAt) }))
    : [],
  erase: async (ctx, _email, _accountIds, contactIds) => {
    let deleted = 0
    for (const id of contactIds) {
      try {
        // Each in a savepoint of its own: one still referred to leaves the others to go.
        deleted += (await inTransaction(ctx, inTx => db(inTx).delete(contacts).where(eq(contacts.id, id)).returning({ id: contacts.id }))).length
      } catch (error) {
        if (!isForeignKeyViolation(error)) throw error
      }
    }
    return deleted
  }
})
