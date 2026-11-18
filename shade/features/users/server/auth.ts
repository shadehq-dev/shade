import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { verifyJWT } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import type { Database, DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, unauthorized, validation } from '../../../kernel/errors.ts'
import * as z from 'zod'
import { hashPassword, verifyPassword } from '../../team/server/index.ts'
import { userAccounts, userLogins, users, userSessions, userVerifications } from './users.sql.ts'
import { INTERNAL_NETWORKS } from '../../../kernel/internal-networks.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { eraseAccountData } from '../../privacy/server/index.ts'
import { userSignedIn } from './sign-in.ts'
import { ConfirmUserAddressInput, type UserNewPasswordInput, type UserPasswordInput, type UserPasswordResetInput, type UserSignInInput, type UserSignUpInput } from '../shared/users.ts'
import { hasRoom } from '../../limits/server/index.ts'
// What counts toward the users limit (decision 0002 point 17).
import './limit-counts.ts'
import { accountPage, confirmationLink, RESET_REDIRECT_PATH, resetLink, USER_AUTH_PATH, USER_FRESH_SECONDS, USER_PASSWORD_MAX, USER_PASSWORD_MIN, USER_SESSION_TTL_SECONDS, type UserAuthOptions } from './auth-common.ts'

/**
 * Better Auth for users (decision 0006): sign-up with a confirmed email address, password sign-in, password
 * reset by email, and deleting one's own account. A separate instance from the team's: own tables (`user_*`, its copy
 * of each account in `user_logins`, made with SHADE's `users` row at sign-up),
 * own cookie (`shade_user.*`), own signing key. Never served over HTTP: SHADE's own user routes (`/api/v1/user/sign-in`,
 * `session` …, routes/user.ts) call the functions below, which answer with SHADE's errors (decision 0006).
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
 *   the new password to `POST /api/v1/user/password-reset/confirm` (`resetUserPassword`). Better Auth's own
 *   `GET /reset-password/:token`, which would redirect to the site with the token in the query string (into proxies'
 *   logs and analytics), is never served and answers 404 should anything reach it (`hooks.before`).
 * - Signing up with an address that has an account already sends its owner a link to choose a password (`exists`),
 *   so the owner of an address someone else took is never left waiting for an email; the answer to the sign-up stays
 *   Better Auth's generic one, so it never tells whether the address has an account.
 * - Rate limiting by the API (Postgres), not Better Auth's; telemetry off.
 * - Better Auth's refusals become SHADE's (`refusalOf`); anything else, its own 5xx answers included, reaches the API's
 *   error handler and the error log.
 * - Deleting one's own account needs a session younger than an hour (`freshAge`), or the password; it is audited
 *   like an admin's delete, without the address.
 * - Made through `createUserAuth` (auth-loader.ts), which imports this file on first use: Better Auth takes most of a
 *   second to load, and most of what imports core never signs a user in.
 * - Only Better Auth's core, no plugins (decision 0006; `scripts/architecture/better-auth.test.ts` checks the list and
 *   the options above).
 */
export function userBetterAuth(options: UserAuthOptions) {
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
        if (ctx.path === RESET_REDIRECT_PATH) throw new APIError('NOT_FOUND', { message: 'Not found', key: 'common.errors.notFound' })
      })
    },
    // Better Auth asks at creation too; without the setting (no database yet) it trusts no origin.
    trustedOrigins: async () => [await options.siteOrigin().catch(() => null)],
    telemetry: { enabled: false },
    database: drizzleAdapter(options.db, {
      provider: 'pg',
      schema: { userLogins, userSessions, userAccounts, userVerifications }
    }),
    user: {
      // Its own copy of each account (`user_logins`), by the id of SHADE's `users` row (`databaseHooks.user`, below).
      modelName: 'userLogins',
      deleteUser: {
        enabled: true,
        // What is kept by the account's id goes first, before Better Auth deletes anything (its sessions, password and
        // account follow, with no transaction): plugins' kv for the user (decision 0018). An erase that fails stops the
        // delete with the account whole, so nothing is left behind that its address no longer finds (review F2).
        beforeDelete: async (user) => {
          await eraseAccountData(options.db, [user.id])
        }
      }
    },
    // A session older than an hour cannot delete the account without the password (Better Auth's `freshAge`).
    session: { modelName: 'userSessions', expiresIn: USER_SESSION_TTL_SECONDS, updateAge: 60 * 60 * 24, freshAge: USER_FRESH_SECONDS },
    account: { modelName: 'userAccounts' },
    verification: { modelName: 'userVerifications' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: USER_PASSWORD_MIN,
      maxPasswordLength: USER_PASSWORD_MAX,
      // A reset proves the mailbox: every session of the account ends (decision 0006, pre-account hijacking)…
      revokeSessionsOnPasswordReset: true,
      // …and the address is confirmed: the owner of an address someone else signed up with gets in this way.
      onPasswordReset: async ({ user }) => {
        if (user.emailVerified) return
        await options.db.update(userLogins).set({ emailVerified: true, updatedAt: new Date() }).where(eq(userLogins.id, user.id))
        await audit(user.id, 'users.confirm', 'A user confirmed their address by choosing a new password')
      },
      // Someone signs up with an address that has an account: its owner gets a link to choose a password.
      onExistingUserSignUp: async ({ user }) => {
        const redirectTo = accountPage(signUpBack.getStore() ?? null, await options.siteOrigin())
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
        if (request) throw new APIError('FORBIDDEN', { message: 'Confirm your address on the account page, with your password', key: 'users.errors.confirmOnAccount' })
      },
      sendVerificationEmail: async ({ user, url: link, token }) =>
        options.sendMail({ kind: 'verify', to: user.email, name: user.name, url: confirmationLink(link, token, await options.siteOrigin()) })
    },
    // Off: Better Auth's limiter keeps its counts in each process's memory and cannot see the client's IP behind
    // the proxy. The API limits these routes with SHADE's own limiter instead (Redis, shared by every container;
    // `user.auth.*` in apps/api/src/http/controllers/users.ts).
    rateLimit: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          // The users limit (decision 0002 point 17): a sign-up past it is refused with the limit's key, so the site can say so.
          // 409, as every limit: Better Auth answers a 403 here with its made-up success for an address already taken.
          // This first check refuses early; it cannot hold its lock until Better Auth inserts the user, so the exact
          // one is when the new account gets its password (`account.create.before`, below).
          // Then SHADE's own row of the account (`users`) is made first, and Better Auth's copy takes its id.
          before: async (user) => {
            if (!await options.db.transaction(tx => hasRoom(tx, 'users'))) throw usersLimitReached()
            const [account] = await options.db.insert(users).values({ email: user.email.toLowerCase(), name: user.name }).returning({ id: users.id })
            return { data: { id: account!.id } }
          }
        },
        delete: {
          // A user deleting their own account: SHADE's row goes after Better Auth's copy (with what refers to it), and
          // the audit log has it like an admin's delete (no address: it is gone).
          after: async (user) => {
            await options.db.delete(users).where(eq(users.id, user.id))
            await audit(user.id, 'users.delete', 'A user deleted their own account')
          }
        }
      },
      session: {
        create: {
          // Signing in proves the address (decision 0053 point 6.3): contacts confirms its contact and links it to the
          // account (`onUserSignIn`). Users sign in only with a confirmed address; the check stays, should that change.
          after: async (session) => {
            const [user] = await options.db.select({ id: userLogins.id, email: userLogins.email, emailVerified: userLogins.emailVerified }).from(userLogins).where(eq(userLogins.id, session.userId))
            if (user?.emailVerified) await userSignedIn(options.db, { id: user.id, email: user.email })
          }
        }
      },
      account: {
        create: {
          // The users limit, exactly: the user is in the table now, so counting under the limit's lock sees every
          // sign-up that got past the first check at the same time. Over the limit, this new user (no password yet,
          // no email sent yet) is deleted again and refused; of two sign-ups for the last room, one stays.
          before: async (account) => {
            if (!await options.db.transaction(tx => keepNewUser(tx, account.userId))) throw usersLimitReached()
          }
        }
      }
    },
    advanced: {
      cookiePrefix: 'shade_user',
      useSecureCookies: url.protocol === 'https:',
      // For the site's island route at a subdomain of the user address (a site on a static host, plan FK1): the
      // cookie for the domain the operator set, never a guessed one. Unset: the address's host only.
      ...(options.cookieDomain ? { crossSubDomainCookies: { enabled: true, domain: options.cookieDomain } } : {}),
      // The user's IP is read from the right of X-Forwarded-For, past our own proxies (the site's Caddy, Traefik).
      ipAddress: { trustedProxies: [...INTERNAL_NETWORKS] },
      database: { generateId: 'uuid' }
    }
  })
  requestReset = (email, redirectTo) => auth.api.requestPasswordReset({ body: { email, redirectTo } })
  return auth
}

/** The refusal of a sign-up past the users limit (decision 0002 point 17). */
const usersLimitReached = () => new APIError('CONFLICT', { message: 'This site takes no new accounts just now.', key: 'limits.errors.users', code: 'LIMIT_USERS' })

/**
 * Whether a user that was just inserted fits the users limit, counted under its lock with the new user in it. One that
 * does not, and has no account yet (a sign-up, not an existing user getting a password), is deleted in the same
 * transaction.
 */
async function keepNewUser(tx: DbOrTx, userId: string): Promise<boolean> {
  if (await hasRoom(tx, 'users', 0)) return true
  const [linked] = await tx.select({ id: userAccounts.id }).from(userAccounts).where(eq(userAccounts.userId, userId)).limit(1)
  if (linked) return true
  await tx.delete(users).where(eq(users.id, userId))
  return false
}

/** The user instance's signing key, derived from APP_SECRET so its cookies and links never verify as an editor's. */
function userAuthSecret(secret: string): string {
  return createHash('sha256').update(`shade:user-auth:${secret}`).digest('hex')
}

/** Set while Better Auth sends the reset link for a sign-up with an address that has an account (`exists`). */
const existingSignUp = new AsyncLocalStorage<true>()

/** The page a sign-up came from (`back`), while Better Auth handles it: the link for an address with an account leads there. */
const signUpBack = new AsyncLocalStorage<string>()

/** What is read of a confirmation link's claims. */
const LinkClaims = z.looseObject({ email: z.unknown().optional(), updateTo: z.unknown().optional(), requestType: z.unknown().optional(), userId: z.unknown().optional() })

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
export async function confirmUserAddress(auth: UserBetterAuth, db: Database, raw: ConfirmUserAddressInput, headers: Headers): Promise<{ headers: Headers }> {
  const input = parseInput(ConfirmUserAddressInput, raw)
  // The link's claims as Better Auth signed them, each read as unknown (`verifyJWT` gives null for a link it refuses).
  const payload = LinkClaims.safeParse(await verifyJWT(input.token, auth.options.secret ?? '')).data
  // A link for changing an address carries more (`updateTo`, `requestType`); users cannot change theirs.
  const email = typeof payload?.email === 'string' && payload.updateTo === undefined && payload.requestType === undefined ? payload.email.toLowerCase() : null
  if (!email) throw validation({ key: 'users.errors.linkExpired' }, 'This link no longer works')
  const [user] = await db.select({ id: userLogins.id, emailVerified: userLogins.emailVerified, hash: userAccounts.password })
    .from(userLogins)
    .leftJoin(userAccounts, and(eq(userAccounts.userId, userLogins.id), eq(userAccounts.providerId, 'credential')))
    .where(eq(userLogins.email, email))
  // The link is for the account it was sent to (`userId`, since Better Auth 1.7.16): not for a later account with the
  // same address. Checked before the password, so a stale link reads as one rather than as a wrong password (Better
  // Auth's own refusal of it is a 401).
  if (!user || payload?.userId !== user.id) throw validation({ key: 'users.errors.linkExpired' }, 'This link no longer works')
  if (!user.hash || !await verifyPassword(input.password, user.hash, { line: 'users' })) throw unauthorized({ key: 'users.errors.passwordWrong' }, 'That password is not right')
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
    if (isAPIError(error) && error.statusCode < 500) throw error.statusCode === 401 ? passwordWrong() : linkExpired()
    throw error
  }
}

/** The users' Better Auth instance: only this file and auth-loader.ts (which keeps it out of sight) know its type. */
export type UserBetterAuth = ReturnType<typeof userBetterAuth>

/** A confirmed account, as SHADE's user routes and plugins see it. */
export interface SessionUser {
  id: string
  name: string
  /** Lowercase. */
  email: string
}

const passwordWrong = () => unauthorized({ key: 'users.errors.passwordWrong' }, 'That password is not right')
const linkExpired = () => validation({ key: 'users.errors.linkExpired' }, 'This link no longer works')

/** The code in a Better Auth refusal's body (`INVALID_EMAIL_OR_PASSWORD`), read as data. */
const RefusalBody = z.looseObject({ code: z.string().optional() })

/**
 * Better Auth's refusal as SHADE's error (decision 0006): the user API answers with SHADE's codes and keys, never Better
 * Auth's. Anything that is not a refusal, Better Auth's own 5xx answers included, is a failure on the server's side: it
 * goes on to the API's error handler, which answers 500 or 503 and records it in the error log (decision 0019).
 */
function refusalOf(error: unknown): unknown {
  if (!isAPIError(error)) return error
  if (error.statusCode >= 500) return new Error(error.message, { cause: error })
  switch (RefusalBody.safeParse(error.body).data?.code) {
    case 'LIMIT_USERS': return conflict({ key: 'limits.errors.users' }, 'This site takes no new accounts just now.')
    case 'EMAIL_NOT_VERIFIED': return forbidden({ key: 'users.errors.notConfirmed' }, 'Confirm your address first, with the link in the email')
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_LONG': return validation({ key: 'users.errors.passwordLength', params: { min: USER_PASSWORD_MIN, max: USER_PASSWORD_MAX } }, `Choose a password of ${USER_PASSWORD_MIN} to ${USER_PASSWORD_MAX} characters`)
    case 'INVALID_TOKEN': return linkExpired()
    case 'INVALID_EMAIL_OR_PASSWORD':
    case 'INVALID_PASSWORD':
    case 'CREDENTIAL_ACCOUNT_NOT_FOUND': return passwordWrong()
  }
  if (error.statusCode === 401) return unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  if (error.statusCode === 403) return forbidden()
  if (error.statusCode === 404) return notFound()
  return validation()
}

/** Runs one Better Auth call, its refusals as SHADE's errors (`refusalOf`). */
async function asShade<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    throw refusalOf(error)
  }
}

/**
 * Who `headers`' cookie is signed in as: a confirmed account, or null (no session, an expired one, an unconfirmed
 * address). The answer headers carry a renewed cookie, to pass on.
 */
export async function readUserSession(auth: UserBetterAuth, headers: Headers): Promise<{ user: SessionUser | null, headers: Headers }> {
  const result = await asShade(() => auth.api.getSession({ headers, returnHeaders: true }))
  const user = result.response?.user
  return { user: user?.emailVerified ? { id: user.id, name: user.name, email: user.email.toLowerCase() } : null, headers: result.headers }
}

/** Signs a user in with their address and password (the session cookie in the answer headers). */
export async function signInUser(auth: UserBetterAuth, input: UserSignInInput, headers: Headers): Promise<{ user: SessionUser, headers: Headers }> {
  const result = await asShade(() => auth.api.signInEmail({ body: { email: input.email, password: input.password }, headers, returnHeaders: true }))
  const { user } = result.response
  return { user: { id: user.id, name: user.name, email: user.email.toLowerCase() }, headers: result.headers }
}

/**
 * Signs a user up: the confirmation email leads back to `back` (or the site's `/account`). The same answer whether the
 * address has an account or not; its owner gets a link to choose a password instead (`exists`).
 */
export async function signUpUser(auth: UserBetterAuth, input: UserSignUpInput, headers: Headers, siteOrigin: string): Promise<void> {
  const back = accountPage(input.back ?? null, siteOrigin)
  await signUpBack.run(back, () => asShade(() => auth.api.signUpEmail({ body: { name: input.name, email: input.email, password: input.password, callbackURL: back }, headers })))
}

/** Ends the session of `headers`' cookie; without one nothing happens. The answer headers clear the cookie. */
export async function signOutUserSession(auth: UserBetterAuth, headers: Headers): Promise<{ headers: Headers }> {
  if (!(await auth.api.getSession({ headers, query: { disableRefresh: true } }))) return { headers: new Headers() }
  const result = await asShade(() => auth.api.signOut({ headers, returnHeaders: true }))
  return { headers: result.headers }
}

/** Sends a link to choose a password, leading back to `back`; the same answer whether the address has an account or not. */
export async function requestUserPasswordReset(auth: UserBetterAuth, input: UserPasswordResetInput, siteOrigin: string): Promise<void> {
  await asShade(() => auth.api.requestPasswordReset({ body: { email: input.email, redirectTo: accountPage(input.back ?? null, siteOrigin) } }))
}

/** Chooses a new password with the reset email's token: confirms the address and ends every session of the account. */
export async function resetUserPassword(auth: UserBetterAuth, input: UserNewPasswordInput): Promise<void> {
  await asShade(() => auth.api.resetPassword({ body: { token: input.token, newPassword: input.password } }))
}

/** Sends the confirmation email again (the admin's help), leading to the site's `/account`. */
export async function sendUserConfirmation(auth: UserBetterAuth, email: string, siteOrigin: string): Promise<void> {
  await asShade(() => auth.api.sendVerificationEmail({ body: { email, callbackURL: accountPage(null, siteOrigin) } }))
}

/** Deletes the signed-in user's own account, confirmed with the password (decision 0018). The answer headers clear the cookie. */
export async function deleteOwnUserAccount(auth: UserBetterAuth, input: UserPasswordInput, headers: Headers): Promise<{ headers: Headers }> {
  const result = await asShade(() => auth.api.deleteUser({ body: { password: input.password }, headers, returnHeaders: true }))
  return { headers: result.headers }
}
