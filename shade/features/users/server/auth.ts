import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { verifyJWT } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../../kernel/db'
import { parseInput, unauthorized, validation } from '../../../kernel/errors'
import { hashPassword, verifyPassword } from '../../team/server'
import { userAccounts, users, userSessions, userVerifications } from './users.sql'
import { INTERNAL_NETWORKS } from '../../../kernel/internal-networks'
import { recordAudit } from '../../audit/server'
import { eraseAccountData } from '../../privacy/server'
import { ConfirmUserAddressInput } from '../shared/users'

/** How long a user stays signed in without activity. */
export const USER_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

/** Where the user auth endpoints live (public role). */
export const USER_AUTH_PATH = '/api/v1/user/auth'

export interface UserMail {
  /**
   * `verify`: confirm the address (the link leads to the site's account page, which asks for the password); `reset`:
   * choose a new password; `exists`: someone signed up with an address that has an account already, so its owner gets
   * a link to choose a password instead (decision 0006).
   */
  kind: 'verify' | 'reset' | 'exists'
  to: string
  name: string
  /**
   * The link to follow: the site's account page with the token in the fragment, `#confirm=` or `#reset=`
   * (`confirmationLink`, `resetLink`), so it reaches no server's log.
   */
  url: string
}

export interface UserAuthOptions {
  db: Database
  /** APP_SECRET; the user instance derives its own key from it, so its cookies never verify as an editor's. */
  secret: string
  /** Where users reach the user routes (SHADE_USER_URL): email links point here, and the cookie belongs to it. */
  baseURL: string
  /** The site's origin (the Site URL setting): only it may call these endpoints. */
  siteOrigin: () => Promise<string>
  /** Sends a confirmation or reset email. Failures are the sender's to log. */
  sendMail: (mail: UserMail) => Promise<void>
}

/** How recent a user's sign-in must be to delete their account without the password. */
export const USER_FRESH_SECONDS = 60 * 60

/**
 * Better Auth for users (decision 0006): sign-up with a confirmed email address, password sign-in, password
 * reset by email, and deleting one's own account. A separate instance from the team's: own tables (`users`, `user_*`),
 * own cookie (`shade_user.*`), own signing key, mounted only on the public role at `/api/v1/user/auth/*`.
 * - Users can sign in only after confirming their email, and confirming needs the link and the account's password
 *   (decision 0006, pre-account hijacking): the email's link leads to the site's account page with the token
 *   (`confirmationLink`), which posts it with the password to SHADE's own route (`confirmUserAddress`). Better
 *   Auth's `GET /verify-email` is switched off (`disabledPaths`) and refuses any request that reaches it anyway
 *   (`beforeEmailVerification`), so a mail scanner opening the link, or a stranger who signed up with someone else's
 *   address, never confirms anything. Confirming never signs in by itself (`autoSignInAfterVerification: false`).
 * - A password reset proves the mailbox: it confirms the address (`onPasswordReset`) and ends every session of the
 *   account (`revokeSessionsOnPasswordReset`), so whoever signed up with someone else's address first loses the
 *   account with their password, and the owner gets in.
 * - The reset email's link is the site's account page with the token in the fragment (`resetLink`), which posts it with
 *   the new password to Better Auth's `POST /reset-password`. Better Auth's own `GET /reset-password/:token`, which
 *   would redirect to the site with the token in the query string (into proxies' logs and analytics), answers 404
 *   (`hooks.before`).
 * - Signing up with an address that has an account already sends its owner a link to choose a password (`exists`),
 *   so the owner of an address someone else took is never left waiting for an email; the answer to the sign-up stays
 *   Better Auth's generic one, so it never tells whether the address has an account.
 * - Rate limiting by the API (Postgres), not Better Auth's; telemetry off.
 * - Errors that are not Better Auth's own refusals reach the API's error handler and the error log.
 * - Deleting one's own account needs a session younger than an hour (`freshAge`), or the password; it is audited
 *   like an admin's delete, without the address.
 * - Only Better Auth's core, no plugins (decision 0006; `scripts/architecture/better-auth.test.ts` checks the list and
 *   the options above).
 */
export function createUserAuth(options: UserAuthOptions) {
  const url = new URL(options.baseURL)
  const audit = (userId: string, action: string, summary: string) =>
    recordAudit(options.db, { actor: null, via: 'api' }, { action, targetType: 'user', targetId: userId, summary })
  // Set once the instance exists: the hook for an existing address asks it for a reset link.
  let requestReset: (email: string, redirectTo: string) => Promise<unknown> = async () => {}
  const auth = betterAuth({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: USER_AUTH_PATH,
    secret: userAuthSecret(options.secret),
    // Confirming an address needs the password too (confirmUserAddress); following the link alone does nothing.
    disabledPaths: ['/verify-email'],
    hooks: {
      // The reset link leads straight to the site's account page, its token in the fragment (`resetLink`). Better
      // Auth's own `GET /reset-password/:token` would put the token in the query string of a redirect: never served.
      // (`disabledPaths` compares whole paths, so it can't name a path with the token in it.)
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === RESET_REDIRECT_PATH) throw new APIError('NOT_FOUND', { message: 'Not found' })
      })
    },
    // Better Auth asks at creation too; without the setting (no database yet) it trusts no origin.
    trustedOrigins: async () => [await options.siteOrigin().catch(() => null)],
    telemetry: { enabled: false },
    database: drizzleAdapter(options.db, {
      provider: 'pg',
      schema: { users, userSessions, userAccounts, userVerifications }
    }),
    user: {
      modelName: 'users',
      deleteUser: { enabled: true }
    },
    // A session older than an hour cannot delete the account without the password (Better Auth's `freshAge`).
    session: { modelName: 'userSessions', expiresIn: USER_SESSION_TTL_SECONDS, updateAge: 60 * 60 * 24, freshAge: USER_FRESH_SECONDS },
    account: { modelName: 'userAccounts' },
    verification: { modelName: 'userVerifications' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      // A reset proves the mailbox: every session of the account ends (decision 0006, pre-account hijacking)…
      revokeSessionsOnPasswordReset: true,
      // …and the address is confirmed: the owner of an address someone else signed up with gets in this way.
      onPasswordReset: async ({ user }) => {
        if (user.emailVerified) return
        await options.db.update(users).set({ emailVerified: true, updatedAt: new Date() }).where(eq(users.id, user.id))
        await audit(user.id, 'users.confirm', 'A user confirmed their address by choosing a new password')
      },
      // Someone signs up with an address that has an account: its owner gets a link to choose a password.
      onExistingUserSignUp: async ({ user }, request) => {
        const redirectTo = accountPage(await callbackOf(request), await options.siteOrigin())
        await existingSignUp.run(true, () => requestReset(user.email, redirectTo))
      },
      // Users' hashes wait in a line of their own, after the editors' (crypto.ts).
      password: {
        hash: password => hashPassword(password, { line: 'users' }),
        verify: ({ hash, password }) => verifyPassword(password, hash, { line: 'users' })
      },
      // The link leads to the site's account page with the token in the fragment, never through Better Auth's GET.
      sendResetPassword: async ({ user, url: link, token }) =>
        options.sendMail({ kind: existingSignUp.getStore() ? 'exists' : 'reset', to: user.email, name: user.name, url: resetLink(link, token, await options.siteOrigin()) })
    },
    emailVerification: {
      sendOnSignUp: true,
      // Confirming happens on SHADE's route, with the password, which signs in itself.
      autoSignInAfterVerification: false,
      // Better Auth's own `GET /verify-email` never confirms: only SHADE's route does, calling it without a request.
      beforeEmailVerification: async (_user, request) => {
        if (request) throw new APIError('FORBIDDEN', { message: 'Confirm your address on the account page, with your password' })
      },
      sendVerificationEmail: async ({ user, url: link, token }) =>
        options.sendMail({ kind: 'verify', to: user.email, name: user.name, url: confirmationLink(link, token, await options.siteOrigin()) })
    },
    // Off: Better Auth's limiter keeps its counts in each process's memory and cannot see the client's IP behind
    // the proxy. The API limits these routes with SHADE's own limiter instead (Redis, shared by every container;
    // `user.auth.*` in apps/api/src/http/controllers/users.ts).
    rateLimit: { enabled: false },
    // Better Auth answers its own refusals (a wrong password, an unconfirmed address). Anything else (a password that
    // could not be checked, a database that is down) is thrown on to the API's error handler, which answers 500 or 503
    // and records it in the error log (decision 0019), instead of Better Auth only logging it to the console.
    onAPIError: {
      // Failures on the server's side go on to the API's error handler and the error log (decision 0019): anything
      // that isn't an APIError, and Better Auth's own 5xx answers (a failed session read, an account it could not
      // create), wrapped. Refusals (4xx) stay Better Auth's answers. Since 1.7.9 Better Auth catches what this hook
      // throws (it only logs it and answers 500 itself), so the failure is kept for `handleUserAuth`, which throws
      // it on once Better Auth has answered.
      onError: (error) => {
        const failure = !isAPIError(error) ? error : error.statusCode >= 500 ? new Error(error.message, { cause: error }) : null
        if (!failure) return
        const request = failedRequest.getStore()
        if (!request) throw failure
        request.failure ??= failure
      }
    },
    databaseHooks: {
      user: {
        delete: {
          // A user deleting their own account: in the audit log like an admin's delete (no address: it is gone).
          after: async (user) => {
            // What is kept by the account's id goes with it: plugins' kv for the user (decision 0018).
            await eraseAccountData(options.db, [user.id])
            await audit(user.id, 'users.delete', 'A user deleted their own account')
          }
        }
      }
    },
    advanced: {
      cookiePrefix: 'shade_user',
      useSecureCookies: url.protocol === 'https:',
      // The user's IP is read from the right of X-Forwarded-For, past our own proxies (the site's Caddy, Traefik).
      ipAddress: { trustedProxies: [...INTERNAL_NETWORKS] },
      database: { generateId: 'uuid' }
    }
  })
  requestReset = (email, redirectTo) => auth.api.requestPasswordReset({ body: { email, redirectTo } })
  return auth
}

/** A user auth request's failure on the server's side, kept by `onAPIError` for `handleUserAuth`. */
const failedRequest = new AsyncLocalStorage<{ failure?: unknown }>()

/**
 * Answers a request to the user auth endpoints (`/api/v1/user/auth/*`) with Better Auth, except a failure on the
 * server's side (anything but Better Auth's own refusals), which is thrown to the API's error handler instead: it
 * answers 500 or 503 and records it in the error log (decision 0019), not Better Auth's bare 500.
 */
export async function handleUserAuth(auth: UserAuth, request: Request): Promise<Response> {
  const state: { failure?: unknown } = {}
  const response = await failedRequest.run(state, () => auth.handler(request))
  if (state.failure !== undefined) throw state.failure
  return response
}

/** Better Auth's redirect from a reset link to the site, with the token in the query string: refused (`hooks.before`). */
export const RESET_REDIRECT_PATH = '/reset-password/:token'

/** The user instance's signing key, derived from APP_SECRET so its cookies and links never verify as an editor's. */
function userAuthSecret(secret: string): string {
  return createHash('sha256').update(`shade:user-auth:${secret}`).digest('hex')
}

/** Set while Better Auth sends the reset link for a sign-up with an address that has an account (`exists`). */
const existingSignUp = new AsyncLocalStorage<true>()

/** The `callbackURL` a sign-up asked for (the account page it came from), if its body can still be read. */
async function callbackOf(request: Request | undefined): Promise<string | null> {
  const body = await request?.json().catch(() => null) as { callbackURL?: unknown } | null | undefined
  return typeof body?.callbackURL === 'string' ? body.callbackURL : null
}

/**
 * The site's account page a user link leads to: the page they came from (`callbackURL`, `/en/account`) when it is
 * on the site's origin and not its home page, else the site's `/account`. Never another origin, without query or hash.
 */
export function accountPage(back: string | null, siteOrigin: string): string {
  const site = new URL(siteOrigin)
  let page = urlOrNull(back, site)
  if (!page || page.origin !== site.origin || page.pathname === '/') page = new URL('/account', site)
  page.search = ''
  page.hash = ''
  return page.toString()
}

/** A URL, or null when there is none or it can't be read. */
function urlOrNull(link: string | null, base?: URL): URL | null {
  if (!link) return null
  try {
    return new URL(link, base)
  } catch {
    return null
  }
}

/**
 * The link in the confirmation email (decision 0006): the site's account page (`accountPage`, from the `callbackURL`
 * in Better Auth's own link) with the token in the fragment, `#confirm=<token>`: a browser never sends a fragment, so
 * the token stays out of the site's and proxies' logs and out of analytics. The page reads it, takes it off the
 * address bar, asks for the account's password and posts both to `POST /api/v1/user/account/confirm`
 * (`confirmUserAddress`); opening the link changes nothing.
 */
export function confirmationLink(betterAuthLink: string, token: string, siteOrigin: string): string {
  return accountPageWith(betterAuthLink, 'confirm', token, siteOrigin)
}

/**
 * The link in a reset email, also the one an admin sends and the one for a sign-up with an address that has an account
 * (decision 0006): the site's account page (`accountPage`, from the `callbackURL` in Better Auth's own link) with the
 * token in the fragment, `#reset=<token>`, like the confirmation link. Never Better Auth's `GET /reset-password/:token`,
 * whose redirect puts the token in the site's query string, where proxies' logs and analytics keep it: a reset token
 * takes over the account. The page reads it, takes it off the address bar, and posts it with the new password to
 * `POST /api/v1/user/auth/reset-password` (the token in the body).
 */
export function resetLink(betterAuthLink: string, token: string, siteOrigin: string): string {
  return accountPageWith(betterAuthLink, 'reset', token, siteOrigin)
}

/** The account page a Better Auth link would send back to (`callbackURL`), with `#<key>=<token>`. */
function accountPageWith(betterAuthLink: string, key: 'confirm' | 'reset', token: string, siteOrigin: string): string {
  const page = new URL(accountPage(urlOrNull(betterAuthLink)?.searchParams.get('callbackURL') ?? null, siteOrigin))
  page.hash = new URLSearchParams({ [key]: token }).toString()
  return page.toString()
}

/**
 * Confirms a user's address with the token from the confirmation email and the account's password, then signs
 * them in (decision 0006, pre-account hijacking): the token proves the mailbox, the password that it is the account
 * its owner created. Someone who signed up with another person's address has the password but never the token; the
 * owner has the token but not the stranger's password, and chooses a new one instead (a reset confirms the address
 * and ends every session). A confirmed address only signs in.
 * - VALIDATION: the link is not a confirmation link of this instance, has expired, or its account is gone (a new
 *   account with the same address is another account).
 * - UNAUTHORIZED: the password is not the account's.
 * Returns Better Auth's answer headers (the session cookie), to pass on. Audited as `users.confirm`.
 */
export async function confirmUserAddress(auth: UserAuth, db: Database, raw: ConfirmUserAddressInput, headers: Headers): Promise<{ headers: Headers }> {
  const input = parseInput(ConfirmUserAddressInput, raw)
  const payload = await verifyJWT(input.token, auth.options.secret ?? '')
  // A link for changing an address carries more (`updateTo`, `requestType`); users cannot change theirs.
  const email = typeof payload?.email === 'string' && payload.updateTo === undefined && payload.requestType === undefined ? payload.email.toLowerCase() : null
  if (!email) throw validation('This link no longer works')
  const [user] = await db.select({ id: users.id, emailVerified: users.emailVerified, hash: userAccounts.password })
    .from(users)
    .leftJoin(userAccounts, and(eq(userAccounts.userId, users.id), eq(userAccounts.providerId, 'credential')))
    .where(eq(users.email, email))
  // The link is for the account it was sent to (`userId`, since Better Auth 1.7.16): not for a later account with the
  // same address. Checked before the password, so a stale link reads as one rather than as a wrong password (Better
  // Auth's own refusal of it is a 401).
  if (!user || payload?.userId !== user.id) throw validation('This link no longer works')
  if (!user.hash || !await verifyPassword(input.password, user.hash, { line: 'users' })) throw unauthorized('That password is not right')
  try {
    if (!user.emailVerified) {
      // Without a request: Better Auth's own check (`beforeEmailVerification`) lets only this call through.
      await auth.api.verifyEmail({ query: { token: input.token } })
      await recordAudit(db, { actor: null, via: 'api' }, { action: 'users.confirm', targetType: 'user', targetId: user.id, summary: 'A user confirmed their address with the link and their password' })
    }
    const signedIn = await auth.api.signInEmail({ body: { email, password: input.password }, headers, returnHeaders: true })
    return { headers: signedIn.headers }
  } catch (error) {
    // The link expired a moment ago, or the password changed meanwhile: Better Auth's refusals, as SHADE's.
    if (isAPIError(error) && error.statusCode < 500) throw error.statusCode === 401 ? unauthorized('That password is not right') : validation('This link no longer works')
    throw error
  }
}

export type UserAuth = ReturnType<typeof createUserAuth>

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
