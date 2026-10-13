import * as z from 'zod'

/*
 * Personal data per person (decision 0019, known issue 2.7): everything SHADE and its plugins keep about one email
 * address, to hand over (export) or delete when that person asks.
 */

/** The person, by email address (compared without case). */
export const PersonQuery = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) })
export type PersonQuery = z.infer<typeof PersonQuery>

/** One kind of data about the person. */
export interface PersonalDataKind {
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  /** The records, as they will be exported. */
  records: unknown[]
  /** False when the law says to keep them (see `keepReason`). */
  erasable: boolean
  /** Admin translation key explaining why they are kept. */
  keepReason?: string
}

export interface PersonalData {
  email: string
  kinds: PersonalDataKind[]
}

export interface ErasedPersonalData {
  /** Records deleted, by kind. */
  deleted: Record<string, number>
  /** Records kept because the law says so, by kind. */
  kept: Record<string, number>
}
