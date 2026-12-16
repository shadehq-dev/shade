import type { Database } from '../../../../kernel/db/index.ts'
import { secretKeyId } from '../../../../kernel/vault.ts'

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

/**
 * Better Auth endpoints the API exposes over HTTP: the passkey ceremonies run in the browser, and an identity provider
 * sends the browser back to `/callback/<provider>` (decision 0009 point 10). Signing in through a provider starts at
 * SHADE's own route, never at Better Auth's `/sign-in/social`.
 */
export const PUBLIC_AUTH_PATHS = ['/passkey/', '/callback/']

/** The identity providers the team may sign in through (decision 0009 point 10): one preset each. */
export const TEAM_OIDC_PROVIDERS = ['microsoft', 'google', 'keycloak'] as const
export type TeamOidcProviderId = typeof TEAM_OIDC_PROVIDERS[number]

/** One identity provider, as the operator set it in the environment (`SHADE_OIDC_*`). */
export interface TeamOidcProvider {
  id: TeamOidcProviderId
  clientId: string
  clientSecret: string
  /** Microsoft Entra ID: the client's tenant (a GUID). Its issuer pins sign-in to that tenant. */
  tenantId?: string
  /** Keycloak: the realm's issuer, `https://<host>/realms/<realm>`. */
  issuer?: string
}

/** Team sign-in through identity providers (decision 0009 point 10), from the environment only. */
export interface TeamOidcOptions {
  providers: readonly TeamOidcProvider[]
  /** The email domains a provider's address must be in, lowercase (`SHADE_OIDC_DOMAINS`). */
  domains: readonly string[]
  /** `SHADE_OIDC_REQUIRED`: team members other than admins sign in only through a provider. */
  required: boolean
}

export interface TeamAuthOptions {
  db: Database
  /** APP_SECRET: signs the session cookie and encrypts two-factor secrets. */
  secret: string
  /**
   * APP_SECRET_PREVIOUS (decision 0007 point 12): two-factor secrets encrypted with one of them still open; nothing is
   * signed or encrypted with them. Sessions are signed with APP_SECRET alone, so a new one signs everyone out.
   */
  previousSecrets?: readonly string[]
  /** Where the team opens the admin (`SHADE_ADMIN_URL`): its sign-in is answered there, and passkeys are bound to its host name. */
  baseURL: string
  /** Sign-in through the client's identity providers (decision 0009 point 10); none when absent. */
  oidc?: TeamOidcOptions | null
}

/** APP_SECRET and the ones before it, newest first (decision 0007 point 12). */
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
