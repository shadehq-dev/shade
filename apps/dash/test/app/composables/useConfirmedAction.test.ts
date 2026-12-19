import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

// The composable uses the app's auto-imports: stand in for the ones it calls.
const toasts: unknown[] = []
const events: string[] = []
let confirmed = true
const asked: unknown[] = []
beforeEach(async () => {
  toasts.length = 0
  events.length = 0
  asked.length = 0
  confirmed = true
  const { useApiAction } = await import('../../../app/composables/useApiAction.ts')
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useApiAction', useApiAction)
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useToast', () => ({ add: (toast: unknown) => toasts.push(toast) }))
  vi.stubGlobal('useConfirm', () => async (props: unknown) => {
    asked.push(props)
    return confirmed
  })
  vi.stubGlobal('apiFormErrors', () => [])
  vi.stubGlobal('unshownIssueReasons', () => [])
  vi.stubGlobal('apiErrorMessage', (error: unknown) => (error instanceof Error ? error.message : 'failed'))
})
afterEach(() => vi.unstubAllGlobals())

async function setUp(request: (name: string) => Promise<unknown> = async (name) => {
  events.push(`request ${name}`)
}) {
  const { useConfirmedAction } = await import('../../../app/composables/useConfirmedAction.ts')
  return useConfirmedAction<string>({
    confirm: name => ({ title: `delete ${name}?`, description: 'for good', confirmLabel: 'Delete', danger: true }),
    request,
    done: name => `deleted ${name}`,
    failed: () => 'delete failed',
    refresh: async () => {
      events.push('refresh')
    }
  })
}

describe('useConfirmedAction', () => {
  it('asks, sends the request, loads again and then says it was done', async () => {
    const { run } = await setUp()
    expect(await run('a')).toBe(true)
    expect(asked).toEqual([{ title: 'delete a?', description: 'for good', confirmLabel: 'Delete', danger: true }])
    expect(events).toEqual(['request a', 'refresh'])
    expect(toasts).toEqual([{ title: 'deleted a', color: 'success' }])
  })

  it('sends nothing when the question is declined', async () => {
    confirmed = false
    const { run } = await setUp()
    expect(await run('a')).toBe(false)
    expect(events).toEqual([])
    expect(toasts).toEqual([])
  })

  it('shows a failure with the API message, does not load again and is busy only while it runs', async () => {
    let busyWhileRunning: boolean | undefined
    const seen: { busy?: { value: boolean } } = {}
    const { run, busy } = await setUp(async () => {
      busyWhileRunning = seen.busy?.value
      throw new Error('nope')
    })
    seen.busy = busy
    expect(await run('a')).toBe(false)
    expect(busyWhileRunning).toBe(true)
    expect(busy.value).toBe(false)
    expect(events).toEqual([])
    expect(toasts).toEqual([{ title: 'delete failed', description: 'nope', color: 'error' }])
  })

  it('shows a description with the success toast when done gives one', async () => {
    const { useConfirmedAction } = await import('../../../app/composables/useConfirmedAction.ts')
    const { run } = useConfirmedAction<string>({
      confirm: () => ({ title: 'sure?' }),
      request: async () => {},
      done: name => ({ title: `removed ${name}`, description: 'the site will rebuild' }),
      failed: 'x.failed'
    })
    expect(await run('a')).toBe(true)
    expect(toasts).toEqual([{ title: 'removed a', description: 'the site will rebuild', color: 'success' }])
  })

  it('needs neither a toast nor a refresh', async () => {
    const { useConfirmedAction } = await import('../../../app/composables/useConfirmedAction.ts')
    const { run } = useConfirmedAction<string>({
      confirm: () => ({ title: 'sure?' }),
      request: async () => {
        events.push('request')
      },
      failed: 'x.failed'
    })
    expect(await run('a')).toBe(true)
    expect(events).toEqual(['request'])
    expect(toasts).toEqual([])
  })
})
