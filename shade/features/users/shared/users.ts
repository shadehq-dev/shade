import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../kernel/common.ts'

/*
 * User accounts (decisions 0006, 0011): people sign up on the site (customers, members). Off until an admin
 * switches them on; they need email for confirming addresses and resetting passwords.
 */

export const User = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  /** Sessions that have not expired: where they are signed in. */
  sessions: z.number().int(),
  createdAt: Timestamp
})
export type User = z.infer<typeof User>

export const UserAccountSettings = z.object({
  enabled: z.boolean()
})
export type UserAccountSettings = z.infer<typeof UserAccountSettings>

/** What the admin sees: whether accounts are on, and whether email is ready for them. */
export interface UserAccountSettingsView extends UserAccountSettings {
  emailReady: boolean
}

/**
 * What an admin may change for a user: a typo in the name. Never the address's confirmation (decision 0006): that
 * would confirm whatever password the account has, whoever chose it; the admin sends a link to choose a password
 * instead. Anything else, `emailVerified` included, is refused.
 */
export const UpdateUserInput = z.strictObject({
  name: z.string().trim().min(1).max(120).optional()
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

/**
 * Confirming an address (decision 0006): the token from the confirmation email and the password the account was
 * created with. Following the link alone confirms nothing, so a mail scanner opening it, or someone who signed up with
 * another person's address, never gets a confirmed account.
 */
export const ConfirmUserAddressInput = z.object({
  token: z.string().min(1).max(4096),
  password: z.string().min(1).max(256)
})
export type ConfirmUserAddressInput = z.infer<typeof ConfirmUserAddressInput>

export const UserListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type UserListQuery = z.infer<typeof UserListQuery>
