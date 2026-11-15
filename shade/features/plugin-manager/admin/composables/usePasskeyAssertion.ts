import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser'

/**
 * A passkey assertion for options as Better Auth makes them (base64url strings), returned as the JSON Better Auth
 * checks: what the approval flow sends to sign in again (decision 0007 point 6). The browser ceremony is
 * `@simplewebauthn/browser`'s, the same code Better Auth's passkey client runs for signing in (review API 17).
 * Resolves to null when the browser has no passkeys or the person cancels.
 */
interface AssertionOptions {
  challenge: string
  rpId?: string
  timeout?: number
  userVerification?: UserVerificationRequirement
  allowCredentials?: { id: string, type?: string, transports?: string[] }[]
}

export function usePasskeyAssertion() {
  const supported = typeof window !== 'undefined' && browserSupportsWebAuthn()

  async function assert(options: AssertionOptions): Promise<Record<string, unknown> | null> {
    if (!supported) return null
    try {
      const response = await startAuthentication({
        optionsJSON: {
          challenge: options.challenge,
          ...(options.rpId ? { rpId: options.rpId } : {}),
          ...(options.timeout ? { timeout: options.timeout } : {}),
          userVerification: options.userVerification ?? 'preferred',
          allowCredentials: (options.allowCredentials ?? []).map(item => ({
            id: item.id,
            type: 'public-key' as const,
            ...(item.transports ? { transports: item.transports as AuthenticatorTransport[] } : {})
          }))
        }
      })
      // A copy as plain JSON fields, what the API's body takes.
      return { ...response }
    } catch {
      // Cancelled, timed out, or no passkey for this site.
      return null
    }
  }

  return { supported, assert }
}
