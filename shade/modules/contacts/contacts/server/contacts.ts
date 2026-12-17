import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { parseInput } from '../../../../kernel/errors.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { setContactLanguages } from '../../../../modules/email/email/server/index.ts'
import { ContactAddress, FindOrAddContactInput } from '../shared/contacts.ts'
import { contacts } from './contacts.sql.ts'
import './kept-data.ts'
import './entity.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Contacts (decision 0002 point 24): one row per email address a module met, with or without an account. A module
 * finds or adds the contact of an address (`findOrAddContact`) and refers to it from its own tables
 * (`contactReference`); the contact holds nothing a module knows about the person. A contact is confirmed only when
 * the person proves the address (`confirmContact` after a module's confirmation link, or signing in), and linked to an
 * account only by signing in with that confirmed address (`confirmAccountContact`).
 */

// What email writes to a contact in: the language they last used (decision 0002 point 24).
setContactLanguages(own(async (db, emails) => new Map(emails.length
  ? (await db.select({ email: contacts.email, language: contacts.language }).from(contacts).where(inArray(contacts.email, [...emails])))
      .flatMap(row => (row.language ? [[row.email.toLowerCase(), row.language] as const] : []))
  : [])))

/**
 * The id of the contact of this address, added when there is none; the language given becomes its language last
 * used. Answers the same whether the contact was new or not (0002's threat model: nobody learns whether an address is
 * known), and never links an account or confirms anything: anyone can type an address. For trusted modules' code
 * (the SDK's `findOrAddContact`), in the caller's transaction when there is one. Not audited: the module's own change
 * (an order, a booking) is the event. VALIDATION for a malformed address or language.
 */
export async function findOrAddContact(ctx: Pick<ServiceContext, 'db'>, input: z.input<typeof FindOrAddContactInput>): Promise<string> {
  const { email, language } = parseInput(FindOrAddContactInput, input)
  const [row] = await db(ctx).insert(contacts).values({ email, language: language ?? null })
    .onConflictDoUpdate({
      target: contacts.email,
      set: { language: sql`coalesce(excluded.language, ${contacts.language})`, updatedAt: new Date() }
    })
    .returning({ id: contacts.id })
  return row!.id
}

/**
 * The ids of the contacts of these addresses (normalised), each added when there is none: `findOrAddContact` for many at
 * once (a list's import), in one statement. Answers by address; no language is set or changed.
 */
export async function findOrAddContacts(ctx: DataContext, emails: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(emails.map(email => ContactAddress.parse(email)))]
  if (!wanted.length) return new Map()
  const rows = await db(ctx).insert(contacts).values(wanted.map(email => ({ email })))
    .onConflictDoUpdate({ target: contacts.email, set: { updatedAt: new Date() } })
    .returning({ id: contacts.id, email: contacts.email })
  return new Map(rows.map(row => [row.email, row.id]))
}

/** The id of the contact of an address, or null when there is none (nothing is added). */
export async function contactIdOf(ctx: DataContext, email: string): Promise<string | null> {
  const parsed = ContactAddress.safeParse(email)
  if (!parsed.success) return null
  const [row] = await db(ctx).select({ id: contacts.id }).from(contacts).where(eq(contacts.email, parsed.data))
  return row?.id ?? null
}

/** The ids of the contacts of these addresses that exist, by address (nothing is added). */
export async function contactIdsByEmail(ctx: DataContext, emails: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(emails.flatMap((email) => {
    const parsed = ContactAddress.safeParse(email)
    return parsed.success ? [parsed.data] : []
  }))]
  if (!wanted.length) return new Map()
  const rows = await db(ctx).select({ id: contacts.id, email: contacts.email }).from(contacts).where(inArray(contacts.email, wanted))
  return new Map(rows.map(row => [row.email, row.id]))
}

/**
 * The address of the contact a column refers to, as an SQL expression to select or filter on
 * (`email: contactEmail(orders.contactId)`): for the parts and modules whose tables refer to a contact.
 */
export function contactEmail(column: PgColumn): SQL<string> {
  return sql<string>`(select ${contacts.email} from ${contacts} where ${contacts.id} = ${column})`
}

/**
 * Every contact's id and address as a subquery to join once (`contactAddresses(db).address`), for the queries that
 * read the address of many rows: one pass instead of `contactEmail`'s look-up per row. One row per contact (the id is
 * unique), so joining it never repeats a row.
 */
export function contactAddresses(ctx: DataContext) {
  return db(ctx).select({ id: contacts.id, address: contacts.email }).from(contacts).as('contact_addresses')
}

/**
 * Whether the contact a column refers to proved its address (0002 point 24.3), as an SQL expression to select
 * (`confirmed: contactConfirmed(submissions.contactId)`): a module leaves out a confirm-your-address link for a person
 * who already did (the forms module's confirmation). False for no contact.
 */
export function contactConfirmed(column: PgColumn): SQL<boolean> {
  return sql<boolean>`coalesce((select ${contacts.confirmedAt} is not null from ${contacts} where ${contacts.id} = ${column}), false)`
}

/**
 * Marks a contact confirmed: the person proved the address by following a link a module sent to it (an appointment's
 * confirm link). Once confirmed it stays confirmed; an unknown id changes nothing. It links no account: that happens
 * when the person signs in with the address (`confirmAccountContact`). For trusted modules' code (the SDK's
 * `confirmContact`).
 */
export async function confirmContact(ctx: Pick<ServiceContext, 'db'>, contactId: string): Promise<void> {
  const id = normalizeUuid(contactId)
  if (!id) return
  await db(ctx).update(contacts).set({ confirmedAt: new Date() }).where(sql`${contacts.id} = ${id} and ${contacts.confirmedAt} is null`)
}

/**
 * A user signed in with a confirmed address (the accounts part's sign-in): the contact of that address is confirmed and
 * linked to their account, added when there is none (0002 point 24.3). A contact linked to another account before (an
 * address that moved to a new account) follows the one that signed in with it. The accounts module calls this when an
 * account signs in (RS9c: the link on sign-in is an accounts-side call, so the always-on contacts module needs no
 * switched module), running as the contacts module.
 */
export async function confirmAccountContact(db: DbOrTx, account: { id: string, email: string }): Promise<void> {
  const email = ContactAddress.parse(account.email)
  const now = new Date()
  await db.insert(contacts).values({ email, confirmedAt: now, accountId: account.id })
    .onConflictDoUpdate({
      target: contacts.email,
      set: { confirmedAt: sql`coalesce(${contacts.confirmedAt}, ${now})`, accountId: account.id, updatedAt: now }
    })
}

/**
 * `confirmAccountContact` run through this module's own `db(ctx)`, for the accounts part's sign-in hook: the link on
 * sign-in is the accounts module's call into this door (RS9c).
 */
export async function linkSignedInAccount(ctx: Pick<ServiceContext, 'db'>, account: { id: string, email: string }): Promise<void> {
  await confirmAccountContact(db(ctx), account)
}

// The list and the one contact of the People screen are the generated record service's (RS5i): the entity is declared
// and registered in entity.ts, served at /api/contacts with `search` over the address.
