import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toasts: unknown[] = []
const fetches: { url: string, options: unknown }[] = []
let assertion: Record<string, unknown> | null = null
beforeEach(() => {
  toasts.length = 0
  fetches.length = 0
  assertion = { id: 'credential' }
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('usePasskeyAssertion', () => ({ assert: async () => assertion }))
  vi.stubGlobal('$fetch', async (url: string, options: unknown) => {
    fetches.push({ url, options })
    return { challenge: 'c' }
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('useSecondFactor', () => {
  it('gives the typed code, trimmed, without asking for a challenge', async () => {
    const { useSecondFactor } = await import('../../../app/composables/useSecondFactor.ts')
    const { code, secondFactor } = useSecondFactor('/api/x/options', 'x.passkeyFailed')
    code.value = ' 123456 '
    expect(await secondFactor()).toEqual({ code: '123456' })
    expect(fetches).toEqual([])
  })

  it('asks the options URL for a challenge and gives the passkey assertion', async () => {
    const { useSecondFactor } = await import('../../../app/composables/useSecondFactor.ts')
    let base = 'a'
    const { method, secondFactor } = useSecondFactor(() => `/api/${base}/options`, 'x.passkeyFailed')
    method.value = 'passkey'
    base = 'b'
    expect(await secondFactor()).toEqual({ passkey: { id: 'credential' } })
    expect(fetches).toEqual([{ url: '/api/b/options', options: { method: 'POST' } }])
  })

  it('shows the failure and gives nothing when the passkey was cancelled', async () => {
    const { useSecondFactor } = await import('../../../app/composables/useSecondFactor.ts')
    assertion = null
    const { method, secondFactor } = useSecondFactor('/api/x/options', () => 'passkey failed')
    method.value = 'passkey'
    expect(await secondFactor()).toBeNull()
    expect(toasts).toEqual([{ title: 'passkey failed', color: 'error' }])
  })

  it('translates a key', async () => {
    const { useSecondFactor } = await import('../../../app/composables/useSecondFactor.ts')
    assertion = null
    const { method, secondFactor } = useSecondFactor('/api/x/options', 'x.passkeyFailed')
    method.value = 'passkey'
    await secondFactor()
    expect(toasts).toEqual([{ title: 'x.passkeyFailed', color: 'error' }])
  })
})
