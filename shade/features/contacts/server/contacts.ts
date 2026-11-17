import { count, desc, eq, ilike, sql } from 'drizzle-orm'
import type * as z from 'zod'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { likePattern, normalizeUuid, pageOf, toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { onUserSignIn } from '../../users/server/index.ts'
import type { Contact } from '../shared/contacts.ts'
import { ContactAddress, ContactListQuery, FindOrAddContactInput } from '../shared/contacts.ts'
import { contacts } from './contacts.sql.ts'
import './kept-data.ts'

/*
 * Contacts (decision 0053 point 6): one row per email address a plugin met, with or without an account. A plugin
 * finds or adds the contact of an address (`findOrAddContact`) and refers to it from its own tables
 * (`contactReference`); the contact holds nothing a plugin knows about the person. A contact is confirmed only when
 * the person proves the address (`confirmContact` after a plugin's confirmation link, or signing in), and linked to an
 * account only by signing in with that confirmed address (`confirmAccountContact`).
 */

type ContactRow = typeof contacts.$inferSelect

const toContact = (row: ContactRow): Contact => ({
  id: row.id,
  email: row.email,
  confirmedAt: toIsoOrNull(row.confirmedAt),
  language: row.language,
  accountId: row.accountId,
  createdAt: toIso(row.createdAt)
})

/**
 * The id of the contact of this address, added when there is none; the language given becomes its language last
 * used. Answers the same whether the contact was new or not (0053's threat model: nobody learns whether an address is
 * known), and never links an account or confirms anything: anyone can type an address. For trusted plugins' code
 * (the SDK's `findOrAddContact`), in the caller's transaction when there is one. Not audited: the plugin's own change
 * (an order, a booking) is the event. VALIDATION for a malformed address or language.
 */
export async function findOrAddContact(ctx: Pick<ServiceContext, 'db'>, input: z.input<typeof FindOrAddContactInput>): Promise<string> {
  const { email, language } = parseInput(FindOrAddContactInput, input)
  const [row] = await ctx.db.insert(contacts).values({ email, language: language ?? null })
    .onConflictDoUpdate({
      target: contacts.email,
      set: { language: sql`coalesce(excluded.language, ${contacts.language})`, updatedAt: new Date() }
    })
    .returning({ id: contacts.id })
  return row!.id
}

/**
 * Marks a contact confirmed: the person proved the address by following a link a plugin sent to it (an appointment's
 * confirm link). Once confirmed it stays confirmed; an unknown id changes nothing. It links no account: that happens
 * when the person signs in with the address (`confirmAccountContact`). For trusted plugins' code (the SDK's
 * `confirmContact`).
 */
export async function confirmContact(ctx: Pick<ServiceContext, 'db'>, contactId: string): Promise<void> {
  const id = normalizeUuid(contactId)
  if (!id) return
  await ctx.db.update(contacts).set({ confirmedAt: new Date() }).where(sql`${contacts.id} = ${id} and ${contacts.confirmedAt} is null`)
}

/**
 * A user signed in with a confirmed address (the users part's sign-in): the contact of that address is confirmed and
 * linked to their account, added when there is none (0053 point 6.3). A contact linked to another account before (an
 * address that moved to a new account) follows the one that signed in with it.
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

onUserSignIn(confirmAccountContact)

/** Contacts, newest first; search by part of the address. Permission `private.read` (the People screen). */
export async function listContacts(ctx: ServiceContext, query: z.input<typeof ContactListQuery>): Promise<Paginated<Contact>> {
  assertCan(ctx.actor, 'private.read')
  const parsed = parseInput(ContactListQuery, query)
  const where = parsed.search ? ilike(contacts.email, likePattern(parsed.search)) : undefined
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(contacts).where(where).orderBy(desc(contacts.createdAt), desc(contacts.id)).limit(limit).offset(offset),
    ctx.db.select({ value: count() }).from(contacts).where(where)
  ])
  return { items: rows.map(toContact), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** One contact, for the People screen with each plugin's panel. Permission `private.read`. NOT_FOUND. */
export async function getContact(ctx: ServiceContext, contactId: string): Promise<Contact> {
  assertCan(ctx.actor, 'private.read')
  const id = normalizeUuid(contactId)
  const [row] = id ? await ctx.db.select().from(contacts).where(eq(contacts.id, id)) : []
  if (!row) throw notFound({ key: 'contacts.errors.notFound' }, 'Contact not found')
  return toContact(row)
}
