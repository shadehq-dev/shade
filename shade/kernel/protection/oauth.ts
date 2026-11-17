import { createHash, randomBytes } from 'node:crypto'

/*
 * The OAuth2 client's protocol parts (decision 0049 point 9.9, batch C2): the authorization code flow with PKCE
 * (RFC 7636, `S256` only) and the token endpoint's answers (RFC 6749 section 5). Pure: no database, no network. The
 * service that keeps and refreshes the tokens is the plugin manager's (`features/plugin-manager/server/oauth.ts`).
 */

/** How long a started connection waits for the provider to send the person back. */
export const OAUTH_STATE_TTL_MS = 10 * 60_000

/** An access token this close to its end is refreshed before it is used. */
export const OAUTH_REFRESH_MARGIN_MS = 60_000

/** A provider's name in the manifest part `oauth`, and an account's name under it. */
export const OAUTH_NAME = /^[a-z][a-z0-9-]{0,31}$/

/** The authorization request's parameters SHADE sets itself; a provider's `authorizeParams` may not name them. */
export const OAUTH_RESERVED_PARAMS: readonly string[] = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method']

/** A PKCE pair: the verifier kept on the server, the challenge sent with the person to the provider. */
export interface PkcePair {
  verifier: string
  challenge: string
}

/** The `S256` challenge of a verifier: base64url of its SHA-256, without padding. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/** A new PKCE pair: a verifier of 43 characters (32 random bytes, base64url) and its `S256` challenge. */
export function pkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: pkceChallenge(verifier) }
}

/** A new `state`: 32 random bytes, base64url. Stored only as a keyed hash. */
export function oauthState(): string {
  return randomBytes(32).toString('base64url')
}

/** What the authorization address is made of. */
export interface AuthorizationRequest {
  authorizeUrl: string
  clientId: string
  redirectUri: string
  scopes: readonly string[]
  state: string
  challenge: string
  /** The provider's own extra parameters (`access_type: 'offline'`); never one of `OAUTH_RESERVED_PARAMS`. */
  params?: Readonly<Record<string, string>> | undefined
}

/** The address the person is sent to: the provider's authorization endpoint with the request's parameters. */
export function authorizationUrl(request: AuthorizationRequest): string {
  const url = new URL(request.authorizeUrl)
  for (const [name, value] of Object.entries(request.params ?? {})) {
    if (OAUTH_RESERVED_PARAMS.includes(name)) throw new Error(`The authorization parameter "${name}" is SHADE's to set`)
    url.searchParams.set(name, value)
  }
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', request.clientId)
  url.searchParams.set('redirect_uri', request.redirectUri)
  if (request.scopes.length) url.searchParams.set('scope', request.scopes.join(' '))
  url.searchParams.set('state', request.state)
  url.searchParams.set('code_challenge', request.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

/** A token endpoint's successful answer, checked. */
export interface OAuthTokens {
  accessToken: string
  /** Absent when the provider gave none (or kept the earlier one on a refresh). */
  refreshToken: string | null
  /** When the access token ends, or null when the provider did not say. */
  expiresAt: Date | null
  /** The scopes granted, when the provider said. */
  scope: string | null
}

/**
 * Why a token call failed: `invalid_grant` (the code or refresh token is no longer valid: connect again), `refused`
 * (another error the provider named, such as `invalid_client`), `malformed` (an answer that is no token answer) or
 * `unavailable` (a server error, a timeout, no answer: try again later).
 */
export type OAuthFailureReason = 'invalid_grant' | 'refused' | 'malformed' | 'unavailable'

/** A token endpoint call that gave no tokens. The message never holds a token. */
export class OAuthTokenError extends Error {
  override name = 'OAuthTokenError'
  readonly reason: OAuthFailureReason
  /** The provider's `error` code, when it gave one (a short code from RFC 6749, never a secret). */
  readonly code: string | null
  constructor(reason: OAuthFailureReason, code: string | null = null) {
    super(`The token endpoint gave no tokens (${reason}${code ? `: ${code}` : ''})`)
    this.reason = reason
    this.code = code
  }
}

/** A provider's error code, kept only when it is the short code RFC 6749 describes. */
function errorCode(value: unknown): string | null {
  return typeof value === 'string' && /^[\w.-]{1,64}$/.test(value) ? value : null
}

/**
 * Reads a token endpoint's answer (`status` and its JSON body, or null when the body was no JSON): the tokens, or an
 * `OAuthTokenError`. Only `token_type: Bearer` is taken. `now` is when the call was made, for `expires_in`.
 */
export function readTokenAnswer(status: number, body: unknown, now: number): OAuthTokens {
  const fields = typeof body === 'object' && body !== null ? body as Record<string, unknown> : null
  if (status >= 500) throw new OAuthTokenError('unavailable')
  if (status >= 400 || (fields && 'error' in fields)) {
    const code = errorCode(fields?.error)
    throw new OAuthTokenError(code === 'invalid_grant' ? 'invalid_grant' : 'refused', code)
  }
  if (status !== 200 || !fields) throw new OAuthTokenError('malformed')
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn, token_type: tokenType, scope } = fields
  if (typeof accessToken !== 'string' || !accessToken) throw new OAuthTokenError('malformed')
  if (typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer') throw new OAuthTokenError('malformed')
  if (refreshToken !== undefined && (typeof refreshToken !== 'string' || !refreshToken)) throw new OAuthTokenError('malformed')
  const seconds = typeof expiresIn === 'string' && /^\d+$/.test(expiresIn) ? Number(expiresIn) : expiresIn
  if (seconds !== undefined && (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0)) throw new OAuthTokenError('malformed')
  return {
    accessToken,
    refreshToken: refreshToken ?? null,
    expiresAt: seconds === undefined ? null : new Date(now + seconds * 1000),
    scope: typeof scope === 'string' ? scope : null
  }
}

/** Whether an access token ending at `expiresAt` should be refreshed before it is used at `now`. */
export function needsRefresh(expiresAt: Date | null, now: number, marginMs = OAUTH_REFRESH_MARGIN_MS): boolean {
  return expiresAt !== null && expiresAt.getTime() - now <= marginMs
}

/**
 * Whether `returnTo` is a path on the admin's own origin (`/plugins/calendars`): it starts with one `/`, has no
 * backslash, scheme or host, so the callback never sends the person to another site.
 */
export function isLocalPath(returnTo: string): boolean {
  if (!returnTo.startsWith('/') || returnTo.startsWith('//') || returnTo.includes('\\')) return false
  // Control characters and spaces are never part of a path the admin links to.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f]/.test(returnTo)) return false
  try {
    return new URL(returnTo, 'https://shade.invalid').origin === 'https://shade.invalid'
  } catch {
    return false
  }
}
