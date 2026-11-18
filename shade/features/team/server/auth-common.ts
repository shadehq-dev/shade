import type { Database } from '../../../kernel/db/index.ts'
import { secretKeyId } from '../../../kernel/vault.ts'

// The team's Better Auth settings: read by its instance (auth.ts) and, through auth-loader.ts, by everything else.

/** How long an editor's session lasts without activity. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14
/** Sessions are extended at most once a day while used (sliding expiry). */
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24
/** How long the code step may take after the password (the pending two-factor cookie). */
export const TWO_FACTOR_PENDING_SECONDS = 10 * 60
/** "Trust this browser for 30 days" on the code step. */
export const TRUST_BROWSER_SECONDS = 30 * 24 * 60 * 60

/**
 * A refusal by the team's sign-in (a wrong password or code, a stale session), as opposed to a failure: SHADE's own
 * type, with the sign-in's code (`INVALID_PASSWORD`), so nothing outside auth.ts knows Better Auth's errors.
 */
export class AuthRefusal extends Error {
  override readonly name = 'AuthRefusal'
  readonly code: string

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.code = code
  }
}

/** Whether `error` is the team's sign-in refusing (`AuthRefusal`), not failing. */
export const isAuthRefusal = (error: unknown): error is AuthRefusal => error instanceof AuthRefusal

/** Better Auth endpoints the API exposes over HTTP (the passkey ceremonies run in the browser). */
export const PUBLIC_AUTH_PATHS = ['/passkey/']

export interface TeamAuthOptions {
  db: Database
  /** APP_SECRET: signs the session cookie and encrypts two-factor secrets. */
  secret: string
  /**
   * APP_SECRET_PREVIOUS (decision 0003 point 12): two-factor secrets encrypted with one of them still open; nothing is
   * signed or encrypted with them. Sessions are signed with APP_SECRET alone, so a new one signs everyone out.
   */
  previousSecrets?: readonly string[]
  /** Where the team opens the admin (`SHADE_ADMIN_URL`): its sign-in is answered there, and passkeys are bound to its host name. */
  baseURL: string
}

/** APP_SECRET and the ones before it, newest first (decision 0003 point 12). */
export interface TeamAuthKeys {
  current: string
  previous: readonly string[]
}

/**
 * Better Auth's versioned secrets for the team (`secrets`): each APP_SECRET under a version derived from it (its key id,
 * `secretKeyId`, as a number), the current one first, so what Better Auth encrypts (two-factor secrets and backup codes)
 * names the secret that did. `legacy` opens what was encrypted before versions (bare hex): the oldest secret given,
 * the one that was APP_SECRET when versions came.
 */
export function teamAuthSecrets(keys: TeamAuthKeys): { secrets: { version: number, value: string }[], legacy: string } {
  const values = [...new Set([keys.current, ...keys.previous])]
  return { secrets: values.map(value => ({ version: Number.parseInt(secretKeyId(value), 16), value })), legacy: values[values.length - 1]! }
}
