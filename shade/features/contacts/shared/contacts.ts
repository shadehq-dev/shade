import * as z from 'zod'

/*
 * Contacts (decision 0002 point 24): a person known by an email address, with or without an account. Core keeps the
 * address, whether it is confirmed, the language last used and the account; each module keeps its own data about
 * the person and shows it on the People screen in a panel of its own. The list and the one contact are the generated
 * record entity's (RS5i, server/entity.ts): rows come as the generated service answers them.
 */

/** An address as contacts keep it: trimmed, in small letters, at most 254 characters. */
export const ContactAddress = z.string().trim().toLowerCase().pipe(z.email().max(254))

/** A language tag such as `nl` or `en-GB`. */
export const ContactLanguage = z.string().trim().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).max(35)

/** What a module gives `findOrAddContact`. */
export const FindOrAddContactInput = z.object({
  email: ContactAddress,
  language: ContactLanguage.nullish()
})
export type FindOrAddContactInput = z.infer<typeof FindOrAddContactInput>


