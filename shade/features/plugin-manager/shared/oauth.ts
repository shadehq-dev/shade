/*
 * The OAuth2 client's shapes (decision 0002 point 9.9, batch C2; experimental, decision 0012 point 6): a trusted
 * plugin's manifest part `oauth`, and the accounts it is connected to, as admins and the plugin see them (never a
 * token).
 */

/**
 * One OAuth2 provider a trusted plugin connects accounts at (the authorization code flow with PKCE), under its name
 * in the manifest part `oauth` (`google`, `microsoft`).
 */
export interface PluginOAuthProvider {
  /** The provider's authorization endpoint (https), where the admin's browser is sent to agree. */
  authorizeUrl: string
  /** Its token endpoint (https); its host must be one the plugin's `network` capability names. */
  tokenUrl: string
  /** Its revocation endpoint (RFC 7009, https, a host `network` names), called when the plugin is uninstalled or an admin disconnects. */
  revokeUrl?: string
  /** The scopes asked for, as the provider names them. Ask for the fewest that do the job (read-only where it can). */
  scopes: readonly string[]
  /** The setting holding the client id the provider gave. */
  clientId: string
  /** The secret setting holding the client secret (`settings.secrets`); left out for a public client. */
  clientSecret?: string
  /** The provider's own extra authorization parameters (`{ access_type: 'offline', prompt: 'consent' }` for Google). */
  authorizeParams?: Readonly<Record<string, string>>
}

/** One connected account, without its tokens. */
export interface OAuthAccount {
  plugin: string
  provider: string
  account: string
  /** `broken`: the provider refused to refresh it; an admin connects it again. */
  status: 'connected' | 'broken'
  scope: string | null
  /** When the current access token ends (ISO), or null. */
  expiresAt: string | null
  /** The provider's error code that broke it, or null. */
  lastError: string | null
  connectedAt: string
  updatedAt: string
}
