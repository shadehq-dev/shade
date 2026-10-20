import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

/*
 * Visitor accounts (decisions 0006, 0011): people sign up on the site (customers, members). Off until an admin
 * switches them on; they need email for confirming addresses and resetting passwords.
 */

export const Visitor = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  /** Sessions that have not expired: where they are signed in. */
  sessions: z.number().int(),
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

/**
 * What an admin may change for a visitor: a typo in the name. Never the address's confirmation (decision 0006): that
 * would confirm whatever password the account has, whoever chose it; the admin sends a link to choose a password
 * instead. Anything else, `emailVerified` included, is refused.
 */
export const UpdateVisitorInput = z.strictObject({
  name: z.string().trim().min(1).max(120).optional()
})
export type UpdateVisitorInput = z.infer<typeof UpdateVisitorInput>

/**
 * Confirming an address (decision 0006): the token from the confirmation email and the password the account was
 * created with. Following the link alone confirms nothing, so a mail scanner opening it, or someone who signed up with
 * another person's address, never gets a confirmed account.
 */
export const ConfirmVisitorAddressInput = z.object({
  token: z.string().min(1).max(4096),
  password: z.string().min(1).max(256)
})
export type ConfirmVisitorAddressInput = z.infer<typeof ConfirmVisitorAddressInput>

export const VisitorListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type VisitorListQuery = z.infer<typeof VisitorListQuery>
