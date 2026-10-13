import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins'
import { eq } from 'drizzle-orm'
import type { Database } from '../../../platform/db'
import { recordAudit } from '../../audit/server/audit'
import { hashPassword, verifyPassword } from './crypto'
import { authAccounts, authPasskeys, authSessions, authTwoFactors, authVerifications, users } from './users.sql'
import { INTERNAL_NETWORKS } from '../../../platform/internal-networks'

/** How long an editor's session lasts without activity. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14
/** Sessions are extended at most once a day while used (sliding expiry). */
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24

/** Better Auth endpoints the API exposes over HTTP (the passkey ceremonies run in the browser). */
export const PUBLIC_AUTH_PATHS = ['/passkey/']

export interface EditorAuthOptions {
  db: Database
  /** APP_SECRET: signs the session cookie and encrypts two-factor secrets. */
  secret: string
  /** PUBLIC_URL of the admin. Passkeys are bound to its host name. */
  baseURL: string
}

/**
 * Better Auth for editors (decision 0016): sessions, password sign-in and password changes, two-factor (TOTP with
 * backup codes) and passkeys, on SHADE's own tables (`users`, `auth_*`). Better Auth answers "who is this"; SHADE
 * keeps roles, permissions, the audit log, the last-admin guard and API tokens.
 *
 * - Sign-up is off: admins create editors (users service).
 * - Passwords keep SHADE's scrypt format (crypto.ts), so existing hashes still verify.
 * - Inactive users and AI users never get a session: refused with the same error as a wrong password.
 * - Every new session (password, two-factor, passkey) sets `last_login_at` and is audited as `users.login`.
 * - No telemetry: nothing leaves the client's server.
 * - Only the passkey endpoints are reachable over HTTP (PUBLIC_AUTH_PATHS); everything else goes through the API's
 *   own routes, which call `auth.api` and add SHADE's rules.
 */
export function createEditorAuth(options: EditorAuthOptions) {
  const { db } = options
  const url = new URL(options.baseURL)

  const audit = async (userId: string, action: string, summary: string, meta?: Record<string, unknown>) => {
    const [user] = await db.select({ id: users.id, role: users.role, name: users.name }).from(users).where(eq(users.id, userId))
    if (user) await recordAudit(db, { actor: user, via: 'admin' }, { action, targetType: 'user', targetId: userId, summary, meta })
  }

  return betterAuth({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: '/api/auth',
    secret: options.secret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { users, authSessions, authAccounts, authVerifications, authTwoFactors, authPasskeys }
    }),
    user: {
      modelName: 'users',
      additionalFields: {
        role: { type: 'string', required: true, input: false },
        active: { type: 'boolean', required: true, defaultValue: true, input: false },
        lastLoginAt: { type: 'date', required: false, input: false }
      }
    },
    session: { modelName: 'authSessions', expiresIn: SESSION_TTL_SECONDS, updateAge: SESSION_UPDATE_AGE_SECONDS },
    account: { modelName: 'authAccounts' },
    verification: { modelName: 'authVerifications' },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(password, hash)
      }
    },
    plugins: [
      twoFactor({ issuer: 'SHADE', schema: { twoFactor: { modelName: 'authTwoFactors' } } }),
      passkey({ rpID: url.hostname, rpName: 'SHADE', origin: url.origin, schema: { passkey: { modelName: 'authPasskeys' } } })
    ],
    advanced: {
      cookiePrefix: 'shade',
      useSecureCookies: url.protocol === 'https:',
      // The visitor's IP is read from the right of X-Forwarded-For, past our own proxies (not the spoofable left).
      ipAddress: { trustedProxies: [...INTERNAL_NETWORKS] },
      database: { generateId: 'uuid' }
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [user] = await db.select({ active: users.active, role: users.role }).from(users).where(eq(users.id, session.userId))
            if (!user?.active || user.role === 'ai') throw new APIError('UNAUTHORIZED', { message: 'Invalid email or password' })
          },
          after: async (session, context) => {
            // A password change re-issues the session: that is not a new sign-in.
            if (context?.path === '/change-password') return
            await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, session.userId))
            await audit(session.userId, 'users.login', 'Signed in', { ip: session.ipAddress ?? null, method: signInMethod(context?.path) })
          }
        }
      }
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const userId = ctx.context.session?.user.id ?? ctx.context.newSession?.user.id
        if (ctx.path === '/passkey/verify-registration' && userId && !(ctx.context.returned instanceof Error)) {
          await audit(userId, 'users.security', 'Added a passkey')
        }
        if (ctx.path === '/passkey/delete-passkey' && userId && !(ctx.context.returned instanceof Error)) {
          await audit(userId, 'users.security', 'Removed a passkey')
        }
      })
    }
  })
}

/** How a session was opened, for the audit entry. */
function signInMethod(path: string | undefined): string {
  if (path?.startsWith('/passkey/')) return 'passkey'
  if (path?.startsWith('/two-factor/')) return 'two-factor'
  return 'password'
}

export type EditorAuth = ReturnType<typeof createEditorAuth>
