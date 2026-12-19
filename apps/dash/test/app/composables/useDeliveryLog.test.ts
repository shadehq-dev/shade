import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { DeliveryLogTexts } from '../../../app/composables/useDeliveryLog.ts'

interface Target { id: string, enabled: boolean, lastDelivery: null }
interface Delivery { id: string, status: 'failed', attempts: number, responseStatus: number | null, error: string | null }

// The composable uses the app's auto-imports: stand in for the ones it calls.
const toasts: { title: string, color: string }[] = []
let confirmed = true
const fetches: { url: string, options: unknown }[] = []
let answer: () => unknown = () => ({ items: [], total: 0 })
beforeEach(async () => {
  toasts.length = 0
  fetches.length = 0
  confirmed = true
  answer = () => ({ items: [], total: 0 })
  // The helpers the composable builds on, as the app auto-imports them.
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('apiFormErrors', () => [])
  vi.stubGlobal('unshownIssueReasons', () => [])
  vi.stubGlobal('useApiAction', (await import('../../../app/composables/useApiAction.ts')).useApiAction)
  vi.stubGlobal('useConfirmedAction', (await import('../../../app/composables/useConfirmedAction.ts')).useConfirmedAction)
  vi.stubGlobal('useCopy', (await import('../../../app/composables/useCopy.ts')).useCopy)
  vi.stubGlobal('useReloadedEditor', (await import('../../../app/composables/useReloadedEditor.ts')).useReloadedEditor)
  vi.stubGlobal('useToast', () => ({ add: (toast: { title: string, color: string }) => toasts.push(toast) }))
  vi.stubGlobal('useConfirm', () => async () => confirmed)
  vi.stubGlobal('apiErrorMessage', (error: unknown) => (error instanceof Error ? error.message : 'failed'))
  vi.stubGlobal('$fetch', async (url: string, options: unknown) => {
    fetches.push({ url, options })
    return answer()
  })
})
afterEach(() => vi.unstubAllGlobals())

// The screen's `t`: the key, whatever it is given with it.
const t = (...args: [key: string, values?: unknown]) => args[0]
const TEXTS: DeliveryLogTexts = {
  status: status => t(`webhooks.status.${status}`),
  loadFailed: () => t('webhooks.log.loadFailed'),
  resent: () => t('webhooks.log.resent'),
  resendFailed: () => t('webhooks.log.resendFailed'),
  off: () => t('webhooks.off'),
  noneYet: () => t('webhooks.noneYet'),
  tries: count => t('webhooks.log.tries', count),
  answered: status => t('webhooks.log.answered', { status }),
  copied: () => t('webhooks.copied'),
  copyFailed: () => t('webhooks.copyFailed'),
  removeDescription: () => t('webhooks.removeDescription'),
  remove: () => t('webhooks.remove'),
  removed: () => t('webhooks.removed'),
  removeFailed: () => t('webhooks.removeFailed')
}

async function setUp() {
  const { useDeliveryLog } = await import('../../../app/composables/useDeliveryLog.ts')
  const list = ref<Target[]>([{ id: 'a', enabled: true, lastDelivery: null }, { id: 'b', enabled: true, lastDelivery: null }])
  const refresh = vi.fn(async () => {})
  return { list, refresh, log: useDeliveryLog<Target, Delivery>('/api/webhooks', TEXTS, list, refresh) }
}

describe('useDeliveryLog', () => {
  it('opens a target\'s log on its first page and loads the next page when the page changes', async () => {
    const { log } = await setUp()
    log.openLog({ id: 'a', enabled: true, lastDelivery: null })
    await vi.waitFor(() => expect(log.loadingLog.value).toBe(false))
    expect(fetches).toEqual([{ url: '/api/webhooks/a/deliveries', options: { query: { page: 1 } } }])
    log.logPage.value = 2
    await vi.waitFor(() => expect(fetches).toHaveLength(2))
    expect(fetches[1]).toEqual({ url: '/api/webhooks/a/deliveries', options: { query: { page: 2 } } })
  })

  it('sends a delivery again, then loads the log and the list again', async () => {
    const { log, refresh } = await setUp()
    log.openLog({ id: 'a', enabled: true, lastDelivery: null })
    await vi.waitFor(() => expect(log.loadingLog.value).toBe(false))
    fetches.length = 0
    await log.resend({ id: 'd1', status: 'failed', attempts: 6, responseStatus: 500, error: null })
    expect(fetches.map(item => item.url)).toEqual(['/api/webhooks/a/deliveries/d1/resend', '/api/webhooks/a/deliveries'])
    expect(refresh).toHaveBeenCalled()
    expect(toasts).toEqual([{ title: 'webhooks.log.resent', color: 'success' }])
  })

  it('removes a target once confirmed, and closes its log', async () => {
    const { log, refresh } = await setUp()
    log.openLog({ id: 'a', enabled: true, lastDelivery: null })
    await vi.waitFor(() => expect(log.loadingLog.value).toBe(false))
    fetches.length = 0
    confirmed = false
    await log.remove({ id: 'a', enabled: true, lastDelivery: null }, 'Remove a?')
    expect(fetches).toEqual([])
    confirmed = true
    await log.remove({ id: 'a', enabled: true, lastDelivery: null }, 'Remove a?')
    expect(fetches).toEqual([{ url: '/api/webhooks/a', options: { method: 'DELETE' } }])
    expect(log.logOf.value).toBeNull()
    expect(refresh).toHaveBeenCalled()
    expect(toasts.at(-1)).toMatchObject({ title: 'webhooks.removed', color: 'success' })
  })

  it('shows a failure to remove as an error toast, and keeps the log open', async () => {
    const { log } = await setUp()
    log.openLog({ id: 'a', enabled: true, lastDelivery: null })
    await vi.waitFor(() => expect(log.loadingLog.value).toBe(false))
    answer = () => {
      throw new Error('Gone')
    }
    await log.remove({ id: 'a', enabled: true, lastDelivery: null }, 'Remove a?')
    expect(log.logOf.value?.id).toBe('a')
    expect(toasts.at(-1)).toMatchObject({ title: 'webhooks.removeFailed', color: 'error' })
  })

  it('loads a target into its form again, or closes the form when it was removed meanwhile', async () => {
    const { log, list } = await setUp()
    const open = vi.fn()
    const close = vi.fn()
    await log.reloadForm('b', open, close)
    expect(open).toHaveBeenCalledWith(list.value[1])
    await log.reloadForm('gone', open, close)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
