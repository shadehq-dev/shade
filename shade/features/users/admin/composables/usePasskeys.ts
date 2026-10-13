import { passkeyClient } from '@better-auth/passkey/client'
import { createAuthClient } from 'better-auth/client'

/** A registered passkey, as Better Auth lists it. */
export interface Passkey {
  id: string
  name?: string | null
  createdAt?: string | null
  deviceType: string
}

let client: ReturnType<typeof createPasskeyAuthClient> | undefined

function createPasskeyAuthClient() {
  return createAuthClient({ baseURL: window.location.origin, basePath: '/api/auth', plugins: [passkeyClient()] })
}

/**
 * Passkeys for the signed-in editor and for signing in. The WebAuthn ceremonies run in the browser with Better Auth's
 * client against `/api/auth/passkey/*`, the only Better Auth endpoints the API exposes. Each call resolves to an
 * error message (or null), so screens can show it directly.
 */
export function usePasskeys() {
  client ??= createPasskeyAuthClient()
  const auth = client
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window

  async function list(): Promise<Passkey[]> {
    return await $fetch<Passkey[]>('/api/auth/passkey/list-user-passkeys')
  }

  async function add(name: string): Promise<string | null> {
    const result = await auth.passkey.addPasskey({ name })
    return result?.error ? result.error.message ?? 'Could not add the passkey' : null
  }

  async function remove(id: string): Promise<void> {
    await $fetch('/api/auth/passkey/delete-passkey', { method: 'POST', body: { id } })
  }

  async function rename(id: string, name: string): Promise<void> {
    await $fetch('/api/auth/passkey/update-passkey', { method: 'POST', body: { id, name } })
  }

  async function signIn(): Promise<string | null> {
    const result = await auth.signIn.passkey()
    return result?.error ? result.error.message ?? 'Could not sign in with a passkey' : null
  }

  return { supported, list, add, remove, rename, signIn }
}
