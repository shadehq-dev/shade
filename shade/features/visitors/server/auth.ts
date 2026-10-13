import { createHash } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import type { Database } from '../../../platform/db'
import { hashPassword, verifyPassword } from '../../users/server/crypto'
import { visitorAccounts, visitors, visitorSessions, visitorVerifications } from './visitors.sql'
import { INTERNAL_NETWORKS } from '../../../platform/internal-networks'

/** How long a visitor stays signed in without activity. */
export const VISITOR_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

/** Where the visitor auth endpoints live (public role). */
export const VISITOR_AUTH_PATH = '/api/visitor/auth'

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
  /** The site's origin: links in emails lead back there, and only it may call these endpoints. */
  siteOrigin: string
  /** Sends a confirmation or reset email. Failures are the sender's to log. */
  sendMail: (mail: VisitorMail) => Promise<void>
  /** Better Auth's rate limits (sign-up and sign-in a few times per 10 seconds). Default on; tests switch them off. */
  rateLimit?: boolean
}

/**
 * Better Auth for visitors (decision 0016): sign-up with a confirmed email address, password sign-in, password
 * reset by email, and deleting one's own account. A separate instance from the editors': own tables (`visitor_*`),
 * own cookie (`shade_visitor.*`), own signing key, mounted only on the public role at `/api/visitor/auth/*`.
 * - Visitors can sign in only after confirming their email; the link signs them in.
 * - Built-in rate limiting; telemetry off.
 */
export function createVisitorAuth(options: VisitorAuthOptions) {
  const url = new URL(options.baseURL)
  return betterAuth({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: VISITOR_AUTH_PATH,
    secret: createHash('sha256').update(`shade:visitor-auth:${options.secret}`).digest('hex'),
    trustedOrigins: [options.siteOrigin],
    telemetry: { enabled: false },
    database: drizzleAdapter(options.db, {
      provider: 'pg',
      schema: { visitors, visitorSessions, visitorAccounts, visitorVerifications }
    }),
    user: {
      modelName: 'visitors',
      deleteUser: { enabled: true }
    },
    session: { modelName: 'visitorSessions', expiresIn: VISITOR_SESSION_TTL_SECONDS, updateAge: 60 * 60 * 24 },
    account: { modelName: 'visitorAccounts' },
    verification: { modelName: 'visitorVerifications' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(password, hash)
      },
      sendResetPassword: async ({ user, url: link }) => options.sendMail({ kind: 'reset', to: user.email, name: user.name, url: link })
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url: link }) => options.sendMail({ kind: 'verify', to: user.email, name: user.name, url: link })
    },
    rateLimit: { enabled: options.rateLimit ?? true, window: 60, max: 30 },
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
