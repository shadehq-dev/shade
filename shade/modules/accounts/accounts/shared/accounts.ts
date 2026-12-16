import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

/*
 * Accounts (decisions 0010, 0009): people sign up on the site (customers, members). Off until an admin
 * switches them on; they need email for confirming addresses and resetting passwords.
 */

export const Account = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  /** Sessions that have not expired: where they are signed in. */
  sessions: z.number().int(),
  createdAt: Timestamp
})
export type Account = z.infer<typeof Account>

export const AccountSettings = z.object({
  enabled: z.boolean(),
  /** Accounts may start organisations of their own from the site (decision 0009); off: only the team starts them. */
  createOrganisations: z.boolean().default(false)
})
export type AccountSettings = z.infer<typeof AccountSettings>
export type AccountSettingsInput = z.input<typeof AccountSettings>

/** What the admin sees: whether accounts are on, and whether email is ready for them. */
export interface AccountSettingsView extends AccountSettings {
  emailReady: boolean
}

/**
 * What an admin may change for an account: a typo in the name. Never the address's confirmation (decision 0010): that
 * would confirm whatever password the account has, whoever chose it; the admin sends a link to choose a password
 * instead. Anything else, `emailVerified` included, is refused.
 */
export const UpdateAccountInput = z.strictObject({
  name: z.string().trim().min(1).max(120).optional()
})
export type UpdateAccountInput = z.infer<typeof UpdateAccountInput>

/**
 * Confirming an address (decision 0010): the token from the confirmation email and the password the account was
 * created with. Following the link alone confirms nothing, so a mail scanner opening it, or someone who signed up with
 * another person's address, never gets a confirmed account.
 */
export const ConfirmAccountAddressInput = z.object({
  token: z.string().min(1).max(4096),
  password: z.string().min(1).max(256)
})
export type ConfirmAccountAddressInput = z.infer<typeof ConfirmAccountAddressInput>

/*
 * The account API's sign-in routes (decision 0010; routes/account.ts): SHADE's own shapes, whatever signs accounts in. A refusal
 * is SHADE's error body (`{ error: { code, key } }`): `accounts.errors.passwordWrong`, `accounts.errors.notConfirmed`,
 * `accounts.errors.passwordLength`, `accounts.errors.linkExpired`, `limits.errors.accounts`.
 */

/** An address as the account API takes it: trimmed and lowercase. */
const AccountEmail = z.string().trim().toLowerCase().max(320).pipe(z.email())
/** A password as typed; its length rule (10 to 256 characters) is checked when one is chosen (`passwordLength`). */
const AccountPassword = z.string().min(1).max(256)
/**
 * The site's page the request came from (an account page in another language, `/en/account`): the emails link back to
 * it when it is on the site's origin and not its home page, else to the site's `/account`.
 */
const BackPage = z.string().max(2048).optional()

export const AccountSignInInput = z.object({ email: AccountEmail, password: AccountPassword })
export type AccountSignInInput = z.infer<typeof AccountSignInInput>

/** Signing up: the answer is the same whether the address has an account or not (its owner gets a link instead). */
export const AccountSignUpInput = z.object({ name: z.string().trim().min(1).max(120), email: AccountEmail, password: AccountPassword, back: BackPage })
export type AccountSignUpInput = z.infer<typeof AccountSignUpInput>

/** Asking for a link to choose a password: the same answer whether the address has an account or not. */
export const AccountPasswordResetInput = z.object({ email: AccountEmail, back: BackPage })
export type AccountPasswordResetInput = z.infer<typeof AccountPasswordResetInput>

/** Choosing a new password with the token from the reset email (read from the link's fragment, never a query string). */
export const AccountNewPasswordInput = z.object({ token: z.string().min(1).max(4096), password: AccountPassword })
export type AccountNewPasswordInput = z.infer<typeof AccountNewPasswordInput>

/** Deleting one's own account: the password again. */
export const AccountPasswordInput = z.object({ password: AccountPassword })
export type AccountPasswordInput = z.infer<typeof AccountPasswordInput>

/** Who is signed in, as the account API answers it: a confirmed account's name and address, or nobody. */
export const AccountSessionView = z.object({ account: z.object({ name: z.string(), email: z.string() }).nullable() })
export type AccountSessionView = z.infer<typeof AccountSessionView>

export const AccountListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type AccountListQuery = z.infer<typeof AccountListQuery>
