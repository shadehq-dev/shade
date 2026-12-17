import { kBroadcastChannel } from 'better-auth/client'

/**
 * Better Auth's client keeps a cross-tab sync channel as a global singleton (`Symbol.for("better-auth:broadcast-channel")`):
 * every session event it broadcasts is written to `localStorage["better-auth.message"]`. The session itself is the
 * HttpOnly cookie and must never be readable from storage (decision 0010 point 14: session only, never a token), so the
 * admin replaces that channel with one whose `post` writes nothing, before any Better Auth client is created.
 * Cross-tab sign-out sync is the only thing lost; refetch on focus/online and the `$sessionSignal` in-tab path remain.
 */
export function keepSessionOutOfLocalStorage(): void {
  if (typeof window === 'undefined') return
  const global = globalThis as Record<symbol, unknown>
  const listeners = new Set<(message: unknown) => void>()
  global[kBroadcastChannel] = {
    subscribe(listener: (message: unknown) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    post() { /* never written to storage: the session is the cookie, never a token */ },
    setup() { return () => {} }
  }
  window.localStorage?.removeItem('better-auth.message')
}
