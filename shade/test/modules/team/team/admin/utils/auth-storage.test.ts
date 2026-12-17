import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getGlobalBroadcastChannel, kBroadcastChannel } from 'better-auth/client'

// A localStorage stub that records every write, so the test can see exactly what Better Auth tried to store.
function stubStorage() {
  const written = new Map<string, string>()
  const storage = {
    getItem: (key: string) => written.get(key) ?? null,
    setItem: (key: string, value: string) => { written.set(key, String(value)) },
    removeItem: (key: string) => { written.delete(key) },
    clear: () => written.clear(),
    key: (index: number) => [...written.keys()][index] ?? null,
    get length() { return written.size }
  }
  vi.stubGlobal('window', { localStorage: storage })
  vi.stubGlobal('localStorage', storage)
  return written
}

// A fresh global channel per test: Better Auth caches it on globalThis under a well-known symbol.
const resetChannel = () => Reflect.deleteProperty(globalThis, kBroadcastChannel)

beforeEach(resetChannel)
afterEach(() => {
  vi.unstubAllGlobals()
  resetChannel()
})

describe('keepSessionOutOfLocalStorage', () => {
  it('stops Better Auth\'s broadcast channel from writing session events to localStorage', async () => {
    const written = stubStorage()
    const { keepSessionOutOfLocalStorage } = await import('../../../../../../modules/team/team/admin/utils/auth-storage.ts')
    keepSessionOutOfLocalStorage()
    // What Better Auth's client posts on a session event (session-refresh.mjs): the guard must swallow it.
    getGlobalBroadcastChannel().post({ event: 'session', data: { trigger: 'updateUser', token: 'shd_should_never_be_stored' }, clientId: 'abc123' })
    expect([...written.keys()]).toEqual([])
  })

  it('removes a better-auth.message entry left by an older build', async () => {
    const written = stubStorage()
    written.set('better-auth.message', '{"event":"session","data":{"trigger":"signout"}}')
    const { keepSessionOutOfLocalStorage } = await import('../../../../../../modules/team/team/admin/utils/auth-storage.ts')
    keepSessionOutOfLocalStorage()
    expect(written.has('better-auth.message')).toBe(false)
  })

  it('without the guard, Better Auth does write the broadcast to localStorage (the leak this closes)', () => {
    const written = stubStorage()
    getGlobalBroadcastChannel().post({ event: 'session', data: { trigger: 'updateUser' }, clientId: 'abc123' })
    expect(written.has('better-auth.message')).toBe(true)
  })
})
