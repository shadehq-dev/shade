import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

// The composable uses the app's auto-imports: stand in for the ones it calls.
const toasts: unknown[] = []
beforeEach(() => {
  toasts.length = 0
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('apiFormErrors', () => [])
  vi.stubGlobal('apiErrorMessage', (error: unknown) => (error instanceof Error ? error.message : 'failed'))
})
afterEach(() => vi.unstubAllGlobals())

describe('useApiAction', () => {
  it('runs once at a time: a second call while one runs gets its result and starts no other request', async () => {
    const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
    let finish: (value: string) => void = () => {}
    const action = vi.fn(() => new Promise<string>((resolve) => {
      finish = resolve
    }))
    const { busy, run } = useApiAction(action, { failed: 'x.failed' })
    const first = run()
    const second = run()
    expect(busy.value).toBe(true)
    expect(action).toHaveBeenCalledTimes(1)
    finish('done')
    expect(await first).toBe('done')
    expect(await second).toBe('done')
    expect(busy.value).toBe(false)
    // Done: it runs again.
    const third = run()
    expect(action).toHaveBeenCalledTimes(2)
    finish('again')
    expect(await third).toBe('again')
  })

  it('shows a failure as a toast, returns nothing and can run again', async () => {
    const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
    const action = vi.fn().mockRejectedValueOnce(new Error('nope')).mockResolvedValue('ok')
    const { run } = useApiAction(action, { failed: 'x.failed' })
    expect(await run()).toBeUndefined()
    expect(toasts).toEqual([{ title: 'x.failed', description: 'nope', color: 'error' }])
    expect(await run()).toBe('ok')
  })
})
