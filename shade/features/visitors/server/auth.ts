import { createHash } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { isAPIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import type { Database } from '../../../platform/db'
import { hashPassword, verifyPassword } from '../../users/server'
import { visitorAccounts, visitors, visitorSessions, visitorVerifications } from './visitors.sql'
import { INTERNAL_NETWORKS } from '../../../platform/internal-networks'
import { recordAudit } from '../../audit/server'

/** How long a visitor stays signed in without activity. */
export const VISITOR_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

/** Where the visitor auth endpoints live (public role). */
export const VISITOR_AUTH_PATH = '/api/v1/visitor/auth'

export interface VisitorMail {
  kind: 'verify' | 'reset'
  to: string
  name: string
  /** The link to follow. */
  url: string
}

export interface VisitorAuthOptions {
  db: Database
  /** APP_SECRET; the visitor instance derives its own key from it, so its cookies never verify as an editor's. */
  secret: string
  /** Where visitors reach the visitor routes (SHADE_VISITOR_URL): email links point here, and the cookie belongs to it. */
  baseURL: string
  /** The site's origin (the Site URL setting): only it may call these endpoints. */
  siteOrigin: () => Promise<string>
  /** Sends a confirmation or reset email. Failures are the sender's to log. */
  sendMail: (mail: VisitorMail) => Promise<void>
}

/** How recent a visitor's sign-in must be to delete their account without the password. */
export const VISITOR_FRESH_SECONDS = 60 * 60

/**
 * Better Auth for visitors (decision 0016): sign-up with a confirmed email address, password sign-in, password
 * reset by email, and deleting one's own account. A separate instance from the editors': own tables (`visitor_*`),
 * own cookie (`shade_visitor.*`), own signing key, mounted only on the public role at `/api/v1/visitor/auth/*`.
 * - Visitors can sign in only after confirming their email; the link signs them in.
 * - Rate limiting by the API (Postgres), not Better Auth's; telemetry off.
 * - Errors that are not Better Auth's own refusals reach the API's error handler and the error log.
 * - Deleting one's own account needs a session younger than an hour (`freshAge`), or the password; it is audited
 *   like an admin's delete, without the address.
 * - A password reset ends every session of the account (decision 0069): the reset proves the mailbox, so whoever
 *   signed up with someone else's address before them is signed out with the old password.
 * - Only Better Auth's core, no plugins (decision 0069; `scripts/better-auth.test.ts` checks the list).
 */
export function createVisitorAuth(options: VisitorAuthOptions) {
  const url = new URL(options.baseURL)
  return betterAuth({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: VISITOR_AUTH_PATH,
    secret: createHash('sha256').update(`shade:visitor-auth:${options.secret}`).digest('hex'),
    // Better Auth asks at creation too; without the setting (no database yet) it trusts no origin.
    trustedOrigins: async () => [await options.siteOrigin().catch(() => null)],
    telemetry: { enabled: false },
    database: drizzleAdapter(options.db, {
      provider: 'pg',
      schema: { visitors, visitorSessions, visitorAccounts, visitorVerifications }
    }),
    user: {
      modelName: 'visitors',
      deleteUser: { enabled: true }
    },
    // A session older than an hour cannot delete the account without the password (Better Auth's `freshAge`).
    session: { modelName: 'visitorSessions', expiresIn: VISITOR_SESSION_TTL_SECONDS, updateAge: 60 * 60 * 24, freshAge: VISITOR_FRESH_SECONDS },
    account: { modelName: 'visitorAccounts' },
    verification: { modelName: 'visitorVerifications' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      // A reset proves the mailbox: every other session of the account ends (decision 0069, pre-account hijacking).
      revokeSessionsOnPasswordReset: true,
      // Visitors' hashes wait in a line of their own, after the editors' (crypto.ts).
      password: {
        hash: password => hashPassword(password, { line: 'visitors' }),
        verify: ({ hash, password }) => verifyPassword(password, hash, { line: 'visitors' })
      },
      sendResetPassword: async ({ user, url: link }) => options.sendMail({ kind: 'reset', to: user.email, name: user.name, url: link })
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url: link }) => options.sendMail({ kind: 'verify', to: user.email, name: user.name, url: link })
    },
    // Off: Better Auth's limiter keeps its counts in each process's memory and cannot see the client's IP behind
    // the proxy. The API limits these routes with SHADE's own limiter instead (Postgres, shared by every process;
    // `visitor.auth.*` in apps/api/src/http/controllers/visitors.ts).
    rateLimit: { enabled: false },
    // Better Auth answers its own refusals (a wrong password, an unconfirmed address). Anything else (a password that
    // could not be checked, a database that is down) is thrown on to the API's error handler, which answers 500 or 503
    // and records it in the error log (decision 0054), instead of Better Auth only logging it to the console.
    onAPIError: {
      // Failures on the server's side go on to the API's error handler and the error log (decision 0054): anything
      // that isn't an APIError, and Better Auth's own 5xx answers (a failed session read, an account it could not
      // create), wrapped so Better Auth doesn't answer them itself. Refusals (4xx) stay Better Auth's answers.
      onError: (error) => {
        if (!isAPIError(error)) throw error
        if (error.statusCode >= 500) throw new Error(error.message, { cause: error })
      }
    },
    databaseHooks: {
      user: {
        delete: {
          // A visitor deleting their own account: in the audit log like an admin's delete (no address: it is gone).
          after: async (visitor) => {
            await recordAudit(options.db, { actor: null, via: 'api' }, { action: 'visitors.delete', targetType: 'visitor', targetId: visitor.id, summary: 'A visitor deleted their own account' })
          }
        }
      }
    },
    advanced: {
      cookiePrefix: 'shade_visitor',
      useSecureCookies: url.protocol === 'https:',
      // The visitor's IP is read from the right of X-Forwarded-For, past our own proxies (the site's Caddy, Traefik).
      ipAddress: { trustedProxies: [...INTERNAL_NETWORKS] },
      database: { generateId: 'uuid' }
    }
  })
}

export type VisitorAuth = ReturnType<typeof createVisitorAuth>

/** A signed-in visitor as plugins' visitor routes get them (decision 0053). */
export interface SignedInVisitor {
  id: string
  /** Confirmed, lowercase. */
  email: string
}

/**
 * The visitor a request is signed in as (decision 0053): their account's id and address, only once the address is
 * confirmed; null without a session or with an unconfirmed address. `headers` are Better Auth's answer headers (a
 * renewed session cookie), to pass on.
 */
export async function resolveVisitorSession(auth: VisitorAuth, headers: Headers): Promise<{ visitor: SignedInVisitor | null, headers: Headers }> {
  const result = await auth.api.getSession({ headers, returnHeaders: true })
  const user = result.response?.user
  return { visitor: user?.emailVerified ? { id: user.id, email: user.email.toLowerCase() } : null, headers: result.headers }
}
