import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Better Auth's client, answering as it does when a ceremony fails: an English message.
const addPasskey = vi.fn()
const signInPasskey = vi.fn()
vi.mock('better-auth/client', () => ({ createAuthClient: () => ({ passkey: { addPasskey }, signIn: { passkey: signInPasskey } }), kBroadcastChannel: Symbol.for('better-auth:broadcast-channel') }))
vi.mock('@better-auth/passkey/client', () => ({ passkeyClient: () => ({}) }))

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://admin.example.org' }, PublicKeyCredential: function PublicKeyCredential() {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('usePasskeys', () => {
  it('gives a failed ceremony as a failure with Better Auth\'s text only as its details, never as the text to show', async () => {
    const { usePasskeys } = await import('../../../../../../modules/team/team/admin/composables/usePasskeys.ts')
    addPasskey.mockResolvedValue({ error: { message: 'The operation either timed out or was not allowed.' } })
    signInPasskey.mockResolvedValue({ error: {} })
    const passkeys = usePasskeys()
    expect(await passkeys.add('Laptop')).toEqual({ details: 'The operation either timed out or was not allowed.' })
    expect(await passkeys.signIn()).toEqual({ details: '' })
  })

  it('gives null when the ceremony worked', async () => {
    const { usePasskeys } = await import('../../../../../../modules/team/team/admin/composables/usePasskeys.ts')
    addPasskey.mockResolvedValue({ data: {} })
    signInPasskey.mockResolvedValue({ data: {} })
    const passkeys = usePasskeys()
    expect(await passkeys.add('Laptop')).toBeNull()
    expect(await passkeys.signIn()).toBeNull()
  })
})
