import { passkeyClient } from '@better-auth/passkey/client'
import { createAuthClient } from 'better-auth/client'
import { keepSessionOutOfLocalStorage } from '../utils/auth-storage.ts'

/** A registered passkey, as Better Auth lists it. */
export interface Passkey {
  id: string
  name?: string | null
  createdAt?: string | null
  deviceType: string
}

/** A ceremony that failed. `details` is Better Auth's own text, in English: for the console, never the text a screen shows. */
interface PasskeyFailure {
  details: string
}

/** Better Auth's answer as a failure, or null when it worked. */
const failureOf = (result: { error?: { message?: string } | null } | null | undefined): PasskeyFailure | null =>
  result?.error ? { details: result.error.message ?? '' } : null

let client: ReturnType<typeof createPasskeyAuthClient> | undefined

function createPasskeyAuthClient() {
  // Before the client exists: Better Auth's broadcast channel would write session events to localStorage.
  keepSessionOutOfLocalStorage()
  return createAuthClient({ baseURL: window.location.origin, basePath: '/api/auth', plugins: [passkeyClient()] })
}

/**
 * Passkeys for the signed-in editor and for signing in. The WebAuthn ceremonies run in the browser with Better Auth's
 * client against `/api/auth/passkey/*`, the only Better Auth endpoints the API exposes. A ceremony resolves to a
 * failure (or null): screens show their own translated text for it.
 */
export function usePasskeys() {
  client ??= createPasskeyAuthClient()
  const auth = client
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window

  async function list(): Promise<Passkey[]> {
    return await $fetch<Passkey[]>('/api/auth/passkey/list-user-passkeys')
  }

  async function add(name: string): Promise<PasskeyFailure | null> {
    return failureOf(await auth.passkey.addPasskey({ name }))
  }

  async function remove(id: string): Promise<void> {
    await $fetch('/api/auth/passkey/delete-passkey', { method: 'POST', body: { id } })
  }

  async function rename(id: string, name: string): Promise<void> {
    await $fetch('/api/auth/passkey/update-passkey', { method: 'POST', body: { id, name } })
  }

  async function signIn(): Promise<PasskeyFailure | null> {
    return failureOf(await auth.signIn.passkey())
  }

  return { supported, list, add, remove, rename, signIn }
}
