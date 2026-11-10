import type { Database } from '../../../kernel/db/index.ts'
import type { ConfirmUserAddressInput } from '../shared/users.ts'
import type { UserAuth } from './auth.ts'
import type { UserAuthOptions } from './auth-common.ts'

/*
 * The users' Better Auth (auth.ts), loaded when an instance is first made: Better Auth takes most of a second to
 * import, and most of what imports core (a plugin's manifest, the admin's build, a worker) never signs a user in.
 * What other code needs of it without an instance lives here and in auth-common.ts (its settings and the links in its
 * emails, which auth.ts reads too): the functions it is called through.
 */

export * from './auth-common.ts'
export type { UserAuth }

let loaded: typeof import('./auth.ts') | undefined
const load = async () => loaded ??= await import('./auth.ts')

/** Better Auth for users (decision 0006; `userBetterAuth` in auth.ts), imported on the first call. */
export async function createUserAuth(options: UserAuthOptions): Promise<UserAuth> {
  return (await load()).userBetterAuth(options)
}

/**
 * Answers a request to the user auth endpoints (`/api/v1/user/auth/*`) with Better Auth, except a failure on the
 * server's side (anything but Better Auth's own refusals), which is thrown to the API's error handler instead: it
 * answers 500 or 503 and records it in the error log (decision 0019), not Better Auth's bare 500.
 */
export async function handleUserAuth(auth: UserAuth, request: Request): Promise<Response> {
  return (await load()).handleUserAuth(auth, request)
}

/**
 * Confirms a user's address with the token from the confirmation email and the account's password, then signs them
 * in (decision 0006, pre-account hijacking; `confirmUserAddress` in auth.ts).
 * - VALIDATION: the link is not a confirmation link of this instance, has expired, or its account is gone.
 * - UNAUTHORIZED: the password is not the account's.
 * Returns Better Auth's answer headers (the session cookie), to pass on. Audited as `users.confirm`.
 */
export async function confirmUserAddress(auth: UserAuth, db: Database, raw: ConfirmUserAddressInput, headers: Headers): Promise<{ headers: Headers }> {
  return (await load()).confirmUserAddress(auth, db, raw, headers)
}

/** A user as plugins' user routes get them (decision 0011). */
export interface SignedInUser {
  id: string
  /** Confirmed, lowercase. */
  email: string
}

/**
 * The user a request is signed in as (decision 0011): their account's id and address, only once the address is
 * confirmed; null without a session or with an unconfirmed address. `headers` are Better Auth's answer headers (a
 * renewed session cookie), to pass on.
 */
export async function resolveUserSession(auth: UserAuth, headers: Headers): Promise<{ user: SignedInUser | null, headers: Headers }> {
  const result = await auth.api.getSession({ headers, returnHeaders: true })
  const user = result.response?.user
  return { user: user?.emailVerified ? { id: user.id, email: user.email.toLowerCase() } : null, headers: result.headers }
}
