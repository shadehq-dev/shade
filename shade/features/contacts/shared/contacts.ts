import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../kernel/common.ts'

/*
 * Contacts (decision 0002 point 24): a person known by an email address, with or without an account. Core keeps the
 * address, whether it is confirmed, the language last used and the account; each plugin keeps its own data about
 * the person and shows it on the People screen in a panel of its own.
 */

/** An address as contacts keep it: trimmed, in small letters, at most 254 characters. */
export const ContactAddress = z.string().trim().toLowerCase().pipe(z.email().max(254))

/** A language tag such as `nl` or `en-GB`. */
export const ContactLanguage = z.string().trim().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).max(35)

/** What a plugin gives `findOrAddContact`. */
export const FindOrAddContactInput = z.object({
  email: ContactAddress,
  language: ContactLanguage.nullish()
})
export type FindOrAddContactInput = z.infer<typeof FindOrAddContactInput>

export const Contact = z.object({
  id: Id,
  email: z.string(),
  /** When the person proved the address; null until then. */
  confirmedAt: Timestamp.nullable(),
  language: z.string().nullable(),
  /** The user account it belongs to (only through a confirmed address). */
  accountId: Id.nullable(),
  createdAt: Timestamp
})
export type Contact = z.infer<typeof Contact>

export const ContactListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type ContactListQuery = z.infer<typeof ContactListQuery>
