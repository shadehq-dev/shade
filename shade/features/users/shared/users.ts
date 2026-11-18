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

/*
 * The user API's sign-in routes (decision 0006; routes/user.ts): SHADE's own shapes, whatever signs users in. A refusal
 * is SHADE's error body (`{ error: { code, key } }`): `users.errors.passwordWrong`, `users.errors.notConfirmed`,
 * `users.errors.passwordLength`, `users.errors.linkExpired`, `limits.errors.users`.
 */

/** An address as the user API takes it: trimmed and lowercase. */
const UserEmail = z.string().trim().toLowerCase().max(320).pipe(z.email())
/** A password as typed; its length rule (10 to 256 characters) is checked when one is chosen (`passwordLength`). */
const UserPassword = z.string().min(1).max(256)
/**
 * The site's page the request came from (an account page in another language, `/en/account`): the emails link back to
 * it when it is on the site's origin and not its home page, else to the site's `/account`.
 */
const BackPage = z.string().max(2048).optional()

export const UserSignInInput = z.object({ email: UserEmail, password: UserPassword })
export type UserSignInInput = z.infer<typeof UserSignInInput>

/** Signing up: the answer is the same whether the address has an account or not (its owner gets a link instead). */
export const UserSignUpInput = z.object({ name: z.string().trim().min(1).max(120), email: UserEmail, password: UserPassword, back: BackPage })
export type UserSignUpInput = z.infer<typeof UserSignUpInput>

/** Asking for a link to choose a password: the same answer whether the address has an account or not. */
export const UserPasswordResetInput = z.object({ email: UserEmail, back: BackPage })
export type UserPasswordResetInput = z.infer<typeof UserPasswordResetInput>

/** Choosing a new password with the token from the reset email (read from the link's fragment, never a query string). */
export const UserNewPasswordInput = z.object({ token: z.string().min(1).max(4096), password: UserPassword })
export type UserNewPasswordInput = z.infer<typeof UserNewPasswordInput>

/** Deleting one's own account: the password again. */
export const UserPasswordInput = z.object({ password: UserPassword })
export type UserPasswordInput = z.infer<typeof UserPasswordInput>

/** Who is signed in, as the user API answers it: a confirmed account's name and address, or nobody. */
export const UserSessionView = z.object({ user: z.object({ name: z.string(), email: z.string() }).nullable() })
export type UserSessionView = z.infer<typeof UserSessionView>

export const UserListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type UserListQuery = z.infer<typeof UserListQuery>
