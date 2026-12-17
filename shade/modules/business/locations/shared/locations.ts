import * as z from 'zod'
import { BaseUpdatedAt, Id, Timestamp } from '../../../../kernel/common.ts'
import { PostalAddress } from './addresses.ts'

/*
 * Locations (decision 0002 point 21.3): the places of the business, each with its address. One is the main location:
 * the business's own address, the seller on a shop's invoices. Modules read them; only admins change them.
 */

/** What the Locations screen sends to add or change a location. */
export const LocationInput = z.object({
  /** How the business is called there: the name on an invoice (`Bakkerij Voorbeeld`), or a branch (`Voorbeeld Utrecht`). */
  name: z.string().trim().min(1).max(120),
  address: PostalAddress,
  /** Makes it the main location; the one before stops being it. The first location is the main one whatever is sent. */
  main: z.boolean().optional()
})
export type LocationInput = z.infer<typeof LocationInput>

export const UpdateLocationInput = LocationInput.extend({ baseUpdatedAt: BaseUpdatedAt })
export type UpdateLocationInput = z.infer<typeof UpdateLocationInput>

export const Location = z.object({
  id: Id,
  name: z.string(),
  address: PostalAddress,
  main: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type Location = z.infer<typeof Location>
