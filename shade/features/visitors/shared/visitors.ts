import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

/*
 * Visitor accounts (decisions 0012, 0016): people sign up on the site (customers, members). Off until an admin
 * switches them on; they need email for confirming addresses and resetting passwords.
 */

export const Visitor = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  createdAt: Timestamp
})
export type Visitor = z.infer<typeof Visitor>

export const VisitorAccountSettings = z.object({
  enabled: z.boolean()
})
export type VisitorAccountSettings = z.infer<typeof VisitorAccountSettings>

/** What the admin sees: whether accounts are on, and whether email is ready for them. */
export interface VisitorAccountSettingsView extends VisitorAccountSettings {
  emailReady: boolean
}

export const VisitorListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type VisitorListQuery = z.infer<typeof VisitorListQuery>
