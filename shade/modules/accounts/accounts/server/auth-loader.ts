import type { Database } from '../../../../kernel/db/index.ts'
import type { ConfirmAccountAddressInput, AccountNewPasswordInput, AccountPasswordInput, AccountPasswordResetInput, AccountSignInInput, AccountSignUpInput } from '../shared/accounts.ts'
import type { SessionAccount, AccountBetterAuth } from './auth.ts'
import type { AccountAuthOptions } from './auth-common.ts'

/*
 * The accounts' sign-in (auth.ts, on Better Auth), loaded when an instance is first made: Better Auth takes most of a
 * second to import, and most of what imports core (a module's manifest, the admin's build, a worker) never signs a user
 * in. Everything else reaches it through the functions here, with an opaque handle (`AccountAuth`): no other code, and no
 * published declaration, sees Better Auth's types or calls it (decision 0010).
 */

export * from './auth-common.ts'
export type { SessionAccount }

let loaded: typeof import('./auth.ts') | undefined
const load = async () => loaded ??= await import('./auth.ts')

/** The accounts' sign-in, made by `createAccountAuth`: an opaque handle for the functions below. */
export interface AccountAuth {
  /** Where its links and cookie belong (`SHADE_ACCOUNT_URL`). */
  readonly address: string
}

const instances = new WeakMap<AccountAuth, AccountBetterAuth>()

/** The instance behind a handle; a handle `createAccountAuth` did not make is a bug. */
function instanceOf(auth: AccountAuth): AccountBetterAuth {
  const instance = instances.get(auth)
  if (!instance) throw new Error('Not a user sign-in made by createAccountAuth')
  return instance
}

/** The accounts' sign-in (decision 0010; `accountBetterAuth` in auth.ts), imported on the first call. */
export async function createAccountAuth(options: AccountAuthOptions): Promise<AccountAuth> {
  const module = await load()
  const instance = module.accountBetterAuth(options)
  const auth: AccountAuth = Object.freeze({ address: options.baseURL.replace(/\/+$/, '') })
  instances.set(auth, instance)
  return auth
}

/**
 * Confirms a user's address with the token from the confirmation email and the account's password, then signs them
 * in (decision 0010, pre-account hijacking; `confirmAccountAddress` in auth.ts).
 * - VALIDATION: the link is not a confirmation link of this instance, has expired, or its account is gone.
 * - UNAUTHORIZED: the password is not the account's.
 * Returns the answer headers (the session cookie), to pass on. Audited as `accounts.confirm`.
 */
export async function confirmAccountAddress(auth: AccountAuth, db: Database, raw: ConfirmAccountAddressInput, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).confirmAccountAddress(instanceOf(auth), db, raw, headers)
}

/**
 * Who `headers`' cookie is signed in as: a confirmed account (id, name, address), or null. The answer headers carry a
 * renewed cookie, to pass on.
 */
export async function readAccountSession(auth: AccountAuth, headers: Headers): Promise<{ account: SessionAccount | null, headers: Headers }> {
  return (await load()).readAccountSession(instanceOf(auth), headers)
}

/**
 * Signs a user in with their address and password. UNAUTHORIZED `accounts.errors.passwordWrong` for a wrong address or
 * password; FORBIDDEN `accounts.errors.notConfirmed` before the address is confirmed. The answer headers set the cookie.
 */
export async function signInAccount(auth: AccountAuth, input: AccountSignInInput, headers: Headers): Promise<{ account: SessionAccount, headers: Headers }> {
  return (await load()).signInAccount(instanceOf(auth), input, headers)
}

/**
 * Signs a user up and sends the confirmation email, which leads back to `input.back` on the site (`siteOrigin`). The
 * same answer whether the address has an account or not. VALIDATION `accounts.errors.passwordLength`; CONFLICT
 * `limits.errors.accounts` past the accounts limit.
 */
export async function signUpAccount(auth: AccountAuth, input: AccountSignUpInput, headers: Headers, siteOrigin: string): Promise<void> {
  return (await load()).signUpAccount(instanceOf(auth), input, headers, siteOrigin)
}

/** Ends the session of `headers`' cookie; without one nothing happens. The answer headers clear the cookie. */
export async function signOutAccountSession(auth: AccountAuth, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).signOutAccountSession(instanceOf(auth), headers)
}

/** Sends a link to choose a password, back to `input.back`; the same answer whether the address has an account or not. */
export async function requestAccountPasswordReset(auth: AccountAuth, input: AccountPasswordResetInput, siteOrigin: string): Promise<void> {
  return (await load()).requestAccountPasswordReset(instanceOf(auth), input, siteOrigin)
}

/**
 * Chooses a new password with the reset email's token: confirms the address and ends every session of the account.
 * VALIDATION `accounts.errors.linkExpired` or `accounts.errors.passwordLength`.
 */
export async function resetAccountPassword(auth: AccountAuth, input: AccountNewPasswordInput): Promise<void> {
  return (await load()).resetAccountPassword(instanceOf(auth), input)
}

/** Sends the confirmation email again, leading to the site's `/account` (the admin's help, `resendAccountConfirmation`). */
export async function sendAccountConfirmation(auth: AccountAuth, email: string, siteOrigin: string): Promise<void> {
  return (await load()).sendAccountConfirmation(instanceOf(auth), email, siteOrigin)
}

/**
 * Deletes the signed-in user's own account, with the password. UNAUTHORIZED `accounts.errors.passwordWrong`, or
 * `common.errors.signInFirst` without a session. The answer headers clear the cookie.
 */
export async function deleteOwnAccount(auth: AccountAuth, input: AccountPasswordInput, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).deleteOwnAccount(instanceOf(auth), input, headers)
}

/** A user as modules' user routes get them (decision 0009). */
export interface SignedInAccount {
  id: string
  /** Confirmed, lowercase. */
  email: string
}

/**
 * The user a request is signed in as (decision 0009): their account's id and address, only once the address is
 * confirmed; null without a session or with an unconfirmed address. `headers` are the answer headers (a renewed
 * session cookie), to pass on.
 */
export async function resolveAccountSession(auth: AccountAuth, headers: Headers): Promise<{ account: SignedInAccount | null, headers: Headers }> {
  const session = await readAccountSession(auth, headers)
  return { account: session.account ? { id: session.account.id, email: session.account.email } : null, headers: session.headers }
}
