/**
 * A passkey assertion (WebAuthn `navigator.credentials.get`) for options as Better Auth makes them (base64url
 * strings), returned as the JSON Better Auth checks: what the approval flow sends to sign in again (decision 0007
 * point 6). No library: the browser's own API, encoded and decoded here. Resolves to null when the browser has no
 * passkeys or the person cancels.
 */
interface AssertionOptions {
  challenge: string
  rpId?: string
  timeout?: number
  userVerification?: UserVerificationRequirement
  allowCredentials?: { id: string, type?: string, transports?: string[] }[]
}

function fromBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes.buffer
}

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function usePasskeyAssertion() {
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window

  async function assert(options: AssertionOptions): Promise<Record<string, unknown> | null> {
    if (!supported) return null
    let credential: Credential | null
    try {
      credential = await navigator.credentials.get({
        publicKey: {
          challenge: fromBase64Url(options.challenge),
          ...(options.rpId ? { rpId: options.rpId } : {}),
          ...(options.timeout ? { timeout: options.timeout } : {}),
          userVerification: options.userVerification ?? 'preferred',
          allowCredentials: (options.allowCredentials ?? []).map(item => ({ id: fromBase64Url(item.id), type: 'public-key' as const, ...(item.transports ? { transports: item.transports as AuthenticatorTransport[] } : {}) }))
        }
      })
    } catch {
      return null
    }
    if (!(credential instanceof PublicKeyCredential)) return null
    const response = credential.response as AuthenticatorAssertionResponse
    return {
      id: credential.id,
      rawId: toBase64Url(credential.rawId),
      type: credential.type,
      response: {
        authenticatorData: toBase64Url(response.authenticatorData),
        clientDataJSON: toBase64Url(response.clientDataJSON),
        signature: toBase64Url(response.signature),
        ...(response.userHandle ? { userHandle: toBase64Url(response.userHandle) } : {})
      },
      clientExtensionResults: credential.getClientExtensionResults(),
      ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {})
    }
  }

  return { supported, assert }
}
