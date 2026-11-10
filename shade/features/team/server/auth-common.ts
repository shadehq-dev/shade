import type { Database } from '../../../kernel/db/index.ts'

// The team's Better Auth settings: read by its instance (auth.ts) and, through auth-loader.ts, by everything else.

/** How long an editor's session lasts without activity. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14
/** Sessions are extended at most once a day while used (sliding expiry). */
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24
/** How long the code step may take after the password (the pending two-factor cookie). */
export const TWO_FACTOR_PENDING_SECONDS = 10 * 60
/** "Trust this browser for 30 days" on the code step. */
export const TRUST_BROWSER_SECONDS = 30 * 24 * 60 * 60

/** Better Auth endpoints the API exposes over HTTP (the passkey ceremonies run in the browser). */
export const PUBLIC_AUTH_PATHS = ['/passkey/']

export interface TeamAuthOptions {
  db: Database
  /** APP_SECRET: signs the session cookie and encrypts two-factor secrets. */
  secret: string
  /** Where the team opens the admin (`SHADE_ADMIN_URL`): its sign-in is answered there, and passkeys are bound to its host name. */
  baseURL: string
}
