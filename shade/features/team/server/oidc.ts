import type { TeamOidcProvider } from './auth-common.ts'

/*
 * SHADE's rule for an identity provider's address (decision 0006 point 18), apart from Better Auth: when a signed and
 * checked ID token's address may be taken as the team member's. Better Auth has verified the token (signature, issuer,
 * audience, expiry, nonce) before this runs.
 */

/** Why the provider's claims are not a verified address in an allowed domain, or null when they are. */
export type OidcAddressProblem = 'no-email' | 'domain' | 'not-verified' | 'tenant' | 'hosted-domain'

/** A claim that says true, as providers write it (a boolean, or the string "true"). */
const isTrue = (value: unknown) => value === true || value === 'true'

/** The address in the provider's claims, in lower case, or null without one (never the display name or UPN). */
export function oidcEmail(claims: Record<string, unknown>): string | null {
  const email = claims.email
  return typeof email === 'string' && email.includes('@') ? email.trim().toLowerCase() : null
}

/**
 * Whether the claims give an address SHADE takes as proved, by provider:
 * - Microsoft Entra ID: the token is the client's tenant (`tid`; its issuer pins it already), and the address is in
 *   an allowed domain. Entra sends no `email_verified`; the tenant and the domains stand for it.
 * - Google Workspace: Google verified the address, the account is a Workspace account of an allowed domain (`hd`,
 *   checked here: the `hd` asked for only filters the account chooser), and the address is in that domain.
 * - Keycloak: the realm verified the address, and it is in an allowed domain.
 */
export function oidcAddressProblem(provider: TeamOidcProvider, claims: Record<string, unknown>, domains: readonly string[]): OidcAddressProblem | null {
  const email = oidcEmail(claims)
  if (!email) return 'no-email'
  const domain = email.slice(email.lastIndexOf('@') + 1)
  if (!domains.includes(domain)) return 'domain'
  switch (provider.id) {
    case 'microsoft':
      return typeof claims.tid === 'string' && claims.tid.toLowerCase() === provider.tenantId ? null : 'tenant'
    case 'google': {
      if (!isTrue(claims.email_verified)) return 'not-verified'
      const hostedDomain = typeof claims.hd === 'string' ? claims.hd.toLowerCase() : null
      return hostedDomain === domain ? null : 'hosted-domain'
    }
    case 'keycloak':
      return isTrue(claims.email_verified) ? null : 'not-verified'
  }
}
