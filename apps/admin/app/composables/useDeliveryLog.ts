import { h, ref, resolveComponent, watch, type Ref } from 'vue'

type DeliveryStatus = 'queued' | 'sending' | 'delivered' | 'failed'

/** Where deliveries go (a webhook address, a channel): whether it is on and how its last delivery went. */
export interface DeliveryTarget {
  id: string
  enabled: boolean
  lastDelivery: { status: DeliveryStatus, at: string } | null
}

/** One delivery in a log: its status, its tries and the last answer. */
export interface LoggedDelivery {
  id: string
  status: DeliveryStatus
  attempts: number
  responseStatus: number | null
  error: string | null
}

/**
 * A screen's texts for the log, each a function giving the text (as `useApiAction`'s `failed`), so the screen writes
 * its keys out as `t('webhooks.log.resent')` and the locales check sees each one.
 */
export interface DeliveryLogTexts {
  status: (status: DeliveryStatus) => string
  loadFailed: () => string
  resent: () => string
  resendFailed: () => string
  /** A target switched off, in the list's last-delivery cell. */
  off: () => string
  noneYet: () => string
  tries: (count: number) => string
  /** The answer's HTTP status. */
  answered: (status: number) => string
  copied: () => string
  copyFailed: () => string
  removeDescription: () => string
  remove: () => string
  removed: () => string
  removeFailed: () => string
}

const statusColor = { delivered: 'success', failed: 'error', queued: 'neutral', sending: 'neutral' } as const

/**
 * A screen of targets that each keep a delivery log (Webhooks, Channels): the log of one target, opened below the list
 * and paged, with Send again for a delivery that failed; the status cells of both tables; copying a secret shown once;
 * loading a target changed meanwhile into its form; and removing a target. `base` is the API's path
 * (`/api/webhooks`), `texts` the screen's texts (`DeliveryLogTexts`), `list` and
 * `refresh` the targets' `useFetch`.
 */
export function useDeliveryLog<Target extends DeliveryTarget, Delivery extends LoggedDelivery>(
  base: string,
  texts: DeliveryLogTexts,
  list: Ref<Target[]>,
  refresh: () => Promise<void>
) {
  const toast = useToast()
  const confirm = useConfirm()
  const UBadge = resolveComponent('UBadge')
  const RelativeTime = resolveComponent('RelativeTime')

  /** The target whose log is open. */
  const logOf: Ref<Target | null> = ref(null)
  const log: Ref<{ items: Delivery[], total: number } | null> = ref(null)
  const logPage = ref(1)
  const loadingLog = ref(false)

  async function loadLog() {
    if (!logOf.value) return
    loadingLog.value = true
    try {
      log.value = await $fetch<{ items: Delivery[], total: number }>(`${base}/${logOf.value.id}/deliveries`, { query: { page: logPage.value } })
    } catch (error) {
      toast.add({ title: texts.loadFailed(), description: apiErrorMessage(error), color: 'error' })
    } finally {
      loadingLog.value = false
    }
  }
  function openLog(target: Target) {
    logOf.value = target
    logPage.value = 1
    void loadLog()
  }
  watch(logPage, () => void loadLog())

  async function resend(delivery: Delivery) {
    try {
      await $fetch(`${base}/${logOf.value!.id}/deliveries/${delivery.id}/resend`, { method: 'POST' })
      toast.add({ title: texts.resent(), color: 'success' })
      await Promise.all([loadLog(), refresh()])
    } catch (error) {
      toast.add({ title: texts.resendFailed(), description: apiErrorMessage(error), color: 'error' })
    }
  }

  /** The list's cell for how a target's last delivery went (or that it is off). */
  function lastDeliveryCell(target: Target) {
    if (!target.enabled) return h(UBadge, { color: 'neutral', variant: 'outline' }, () => texts.off())
    const last = target.lastDelivery
    return last
      ? h(UBadge, { color: statusColor[last.status], variant: last.status === 'failed' ? 'outline' : 'subtle' }, () => [`${texts.status(last.status)} · `, h(RelativeTime, { value: last.at })])
      : h('span', { class: 'text-muted text-sm' }, texts.noneYet())
  }

  /** The log's cell for a delivery's status, its tries and the last answer. */
  function statusCell(delivery: Delivery) {
    return h('div', { class: 'flex flex-col items-start gap-1' }, [
      h(UBadge, { color: statusColor[delivery.status], variant: delivery.status === 'failed' ? 'outline' : 'subtle' }, () => texts.status(delivery.status)),
      h('span', { class: 'text-xs text-muted' }, [
        texts.tries(delivery.attempts),
        delivery.responseStatus ? ` · ${texts.answered(delivery.responseStatus)}` : '',
        delivery.error ? ` · ${serverMessage(delivery.error)}` : ''
      ].join(''))
    ])
  }

  async function copySecret(secret: string) {
    try {
      await navigator.clipboard.writeText(secret)
      toast.add({ title: texts.copied(), color: 'success' })
    } catch {
      toast.add({ title: texts.copyFailed(), color: 'warning' })
    }
  }

  /** Loads target `id` as it is now into its form (`open`); `close` when it was removed meanwhile. */
  async function reloadForm(id: string | undefined, open: (target: Target) => void, close: () => void) {
    await refresh()
    const current = list.value.find(target => target.id === id)
    if (current) open(current)
    else close()
  }

  /** Removes a target and its log once confirmed; `title` is the question, naming it. */
  async function remove(target: Target, title: string) {
    const ok = await confirm({ title, description: texts.removeDescription(), confirmLabel: texts.remove(), danger: true })
    if (!ok) return
    try {
      await $fetch(`${base}/${target.id}`, { method: 'DELETE' })
      if (logOf.value?.id === target.id) logOf.value = null
      await refresh()
      toast.add({ title: texts.removed(), color: 'success' })
    } catch (error) {
      toast.add({ title: texts.removeFailed(), description: apiErrorMessage(error), color: 'error' })
    }
  }

  return { logOf, log, logPage, loadingLog, loadLog, openLog, resend, lastDeliveryCell, statusCell, copySecret, reloadForm, remove }
}
