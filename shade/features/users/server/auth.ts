import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import type { Database } from '../../../platform/db'
import { hashPassword, verifyPassword } from './crypto'
import { authAccounts, authSessions, authVerifications, users } from './users.sql'

/** How long an editor's session lasts without activity. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14
/** Sessions are extended at most once a day while used (sliding expiry). */
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24

export interface EditorAuthOptions {
  db: Database
  /** APP_SECRET: signs the session cookie. */
  secret: string
  /** PUBLIC_URL of the admin. */
  baseURL: string
}

/**
 * Better Auth for editors (decision 0016): sessions, password sign-in and password changes, on SHADE's own tables
 * (`users`, `auth_sessions`, `auth_accounts`, `auth_verifications`). Better Auth answers "who is this"; SHADE keeps
 * roles, permissions, the audit log, the last-admin guard and API tokens.
 *
 * - Sign-up is off: admins create editors (users service).
 * - Passwords keep SHADE's scrypt format (crypto.ts), so existing hashes still verify.
 * - Inactive users and AI users never get a session: refused with the same error as a wrong password.
 * - No telemetry: nothing leaves the client's server.
 * - Its HTTP endpoints are not mounted; the API calls `auth.api` from its own routes (routes/admin/auth.ts).
 */
export function createEditorAuth(options: EditorAuthOptions) {
  const { db } = options
  return betterAuth({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: '/api/auth',
    secret: options.secret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: 'pg', schema: { users, authSessions, authAccounts, authVerifications } }),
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
    advanced: {
      cookiePrefix: 'shade',
      useSecureCookies: options.baseURL.startsWith('https://'),
      database: { generateId: 'uuid' }
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [user] = await db.select({ active: users.active, role: users.role }).from(users).where(eq(users.id, session.userId))
            if (!user?.active || user.role === 'ai') throw new APIError('UNAUTHORIZED', { message: 'Invalid email or password' })
          }
        }
      }
    }
  })
}

export type EditorAuth = ReturnType<typeof createEditorAuth>
