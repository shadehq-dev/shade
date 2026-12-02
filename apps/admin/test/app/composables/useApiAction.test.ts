import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

// The composable uses the app's auto-imports: stand in for the ones it calls.
const toasts: unknown[] = []
beforeEach(() => {
  toasts.length = 0
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('apiFormErrors', (error: { issues?: { path: string, message: string }[] }) => (error.issues ?? []).filter(issue => issue.path).map(issue => ({ name: issue.path, message: issue.message })))
  // Reasons of the issues the form did not take, as the app's helper gives them.
  vi.stubGlobal('unshownIssueReasons', (error: { issues?: { path: string, message: string }[] }, form?: { getErrors?: () => { name: string }[] }) => {
    const shown = new Set(form?.getErrors?.().map(item => item.name))
    return (error.issues ?? []).filter(issue => !shown.has(issue.path)).map(issue => `${issue.path}: ${issue.message}`)
  })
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

  it('puts a reason on its field and lists the ones no field took in the toast', async () => {
    const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
    const failure = Object.assign(new Error('Invalid input'), { issues: [{ path: 'fromAddress', message: 'Enter a valid email address' }, { path: 'smtp.hostname', message: 'Required' }] })
    const setErrors = vi.fn()
    const clear = vi.fn()
    const form = ref({ setErrors, clear, getErrors: () => [{ name: 'fromAddress' }] })
    const { run } = useApiAction(vi.fn().mockRejectedValue(failure), { failed: 'x.failed', form })
    await run()
    // Earlier refusals leave the fields before the try.
    expect(clear).toHaveBeenCalledTimes(1)
    expect(setErrors).toHaveBeenCalledWith([{ name: 'fromAddress', message: 'Enter a valid email address' }, { name: 'smtp.hostname', message: 'Required' }])
    expect(toasts).toEqual([{ title: 'x.failed', description: 'smtp.hostname: Required', color: 'error' }])
  })

  it('shows no toast when every reason is on its field', async () => {
    const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
    const failure = Object.assign(new Error('Invalid input'), { issues: [{ path: 'fromAddress', message: 'Enter a valid email address' }] })
    const form = ref({ setErrors: vi.fn(), getErrors: () => [{ name: 'fromAddress' }] })
    const { run } = useApiAction(vi.fn().mockRejectedValue(failure), { failed: 'x.failed', form })
    await run()
    expect(toasts).toEqual([])
  })
})
