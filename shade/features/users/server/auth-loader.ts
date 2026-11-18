import type { Database } from '../../../kernel/db/index.ts'
import type { ConfirmUserAddressInput, UserNewPasswordInput, UserPasswordInput, UserPasswordResetInput, UserSignInInput, UserSignUpInput } from '../shared/users.ts'
import type { SessionUser, UserBetterAuth } from './auth.ts'
import type { UserAuthOptions } from './auth-common.ts'

/*
 * The users' sign-in (auth.ts, on Better Auth), loaded when an instance is first made: Better Auth takes most of a
 * second to import, and most of what imports core (a plugin's manifest, the admin's build, a worker) never signs a user
 * in. Everything else reaches it through the functions here, with an opaque handle (`UserAuth`): no other code, and no
 * published declaration, sees Better Auth's types or calls it (decision 0006).
 */

export * from './auth-common.ts'
export type { SessionUser }

let loaded: typeof import('./auth.ts') | undefined
const load = async () => loaded ??= await import('./auth.ts')

/** The users' sign-in, made by `createUserAuth`: an opaque handle for the functions below. */
export interface UserAuth {
  /** Where its links and cookie belong (`SHADE_USER_URL`). */
  readonly address: string
}

const instances = new WeakMap<UserAuth, UserBetterAuth>()

/** The instance behind a handle; a handle `createUserAuth` did not make is a bug. */
function instanceOf(auth: UserAuth): UserBetterAuth {
  const instance = instances.get(auth)
  if (!instance) throw new Error('Not a user sign-in made by createUserAuth')
  return instance
}

/** The users' sign-in (decision 0006; `userBetterAuth` in auth.ts), imported on the first call. */
export async function createUserAuth(options: UserAuthOptions): Promise<UserAuth> {
  const module = await load()
  const instance = module.userBetterAuth(options)
  const auth: UserAuth = Object.freeze({ address: options.baseURL.replace(/\/+$/, '') })
  instances.set(auth, instance)
  return auth
}

/**
 * Confirms a user's address with the token from the confirmation email and the account's password, then signs them
 * in (decision 0006, pre-account hijacking; `confirmUserAddress` in auth.ts).
 * - VALIDATION: the link is not a confirmation link of this instance, has expired, or its account is gone.
 * - UNAUTHORIZED: the password is not the account's.
 * Returns the answer headers (the session cookie), to pass on. Audited as `users.confirm`.
 */
export async function confirmUserAddress(auth: UserAuth, db: Database, raw: ConfirmUserAddressInput, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).confirmUserAddress(instanceOf(auth), db, raw, headers)
}

/**
 * Who `headers`' cookie is signed in as: a confirmed account (id, name, address), or null. The answer headers carry a
 * renewed cookie, to pass on.
 */
export async function readUserSession(auth: UserAuth, headers: Headers): Promise<{ user: SessionUser | null, headers: Headers }> {
  return (await load()).readUserSession(instanceOf(auth), headers)
}

/**
 * Signs a user in with their address and password. UNAUTHORIZED `users.errors.passwordWrong` for a wrong address or
 * password; FORBIDDEN `users.errors.notConfirmed` before the address is confirmed. The answer headers set the cookie.
 */
export async function signInUser(auth: UserAuth, input: UserSignInInput, headers: Headers): Promise<{ user: SessionUser, headers: Headers }> {
  return (await load()).signInUser(instanceOf(auth), input, headers)
}

/**
 * Signs a user up and sends the confirmation email, which leads back to `input.back` on the site (`siteOrigin`). The
 * same answer whether the address has an account or not. VALIDATION `users.errors.passwordLength`; CONFLICT
 * `limits.errors.users` past the users limit.
 */
export async function signUpUser(auth: UserAuth, input: UserSignUpInput, headers: Headers, siteOrigin: string): Promise<void> {
  return (await load()).signUpUser(instanceOf(auth), input, headers, siteOrigin)
}

/** Ends the session of `headers`' cookie; without one nothing happens. The answer headers clear the cookie. */
export async function signOutUserSession(auth: UserAuth, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).signOutUserSession(instanceOf(auth), headers)
}

/** Sends a link to choose a password, back to `input.back`; the same answer whether the address has an account or not. */
export async function requestUserPasswordReset(auth: UserAuth, input: UserPasswordResetInput, siteOrigin: string): Promise<void> {
  return (await load()).requestUserPasswordReset(instanceOf(auth), input, siteOrigin)
}

/**
 * Chooses a new password with the reset email's token: confirms the address and ends every session of the account.
 * VALIDATION `users.errors.linkExpired` or `users.errors.passwordLength`.
 */
export async function resetUserPassword(auth: UserAuth, input: UserNewPasswordInput): Promise<void> {
  return (await load()).resetUserPassword(instanceOf(auth), input)
}

/** Sends the confirmation email again, leading to the site's `/account` (the admin's help, `resendUserConfirmation`). */
export async function sendUserConfirmation(auth: UserAuth, email: string, siteOrigin: string): Promise<void> {
  return (await load()).sendUserConfirmation(instanceOf(auth), email, siteOrigin)
}

/**
 * Deletes the signed-in user's own account, with the password. UNAUTHORIZED `users.errors.passwordWrong`, or
 * `common.errors.signInFirst` without a session. The answer headers clear the cookie.
 */
export async function deleteOwnUserAccount(auth: UserAuth, input: UserPasswordInput, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).deleteOwnUserAccount(instanceOf(auth), input, headers)
}

/** A user as plugins' user routes get them (decision 0011). */
export interface SignedInUser {
  id: string
  /** Confirmed, lowercase. */
  email: string
}

/**
 * The user a request is signed in as (decision 0011): their account's id and address, only once the address is
 * confirmed; null without a session or with an unconfirmed address. `headers` are the answer headers (a renewed
 * session cookie), to pass on.
 */
export async function resolveUserSession(auth: UserAuth, headers: Headers): Promise<{ user: SignedInUser | null, headers: Headers }> {
  const session = await readUserSession(auth, headers)
  return { user: session.user ? { id: session.user.id, email: session.user.email } : null, headers: session.headers }
}
