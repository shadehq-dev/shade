import type { Schedule, ScheduleAction, ScheduleTarget } from '../../shared/scheduled-publications.ts'

/**
 * The schedules of one page, entry or release (decision 0012), for the editors: pending and past ones, scheduling and
 * canceling. Failures are shown as toasts; `schedule` resolves to whether it worked.
 */
export async function useSchedules(target: MaybeRefOrGetter<ScheduleTarget>) {
  const { t } = useI18n()
  const toast = useToast()
  const query = computed(() => {
    const value = toValue(target)
    return value.type === 'entry' ? { type: 'entry', collection: value.collection, id: value.id } : { type: value.type, id: value.id }
  })
  const { data: schedules, refresh } = await useFetch<Schedule[]>('/api/schedules', { query, default: () => [] })
  const pending = computed(() => schedules.value.filter(item => item.status === 'pending'))
  const past = computed(() => schedules.value.filter(item => item.status !== 'pending'))

  async function schedule(action: ScheduleAction, date: string, time: string): Promise<boolean> {
    try {
      await $fetch('/api/schedules', { method: 'POST', body: { target: toValue(target), action, date, time } })
      toast.add({ title: t('publishing.schedule.scheduled'), color: 'success' })
      await refresh()
      return true
    } catch (error) {
      toast.add({ title: t('publishing.schedule.failed'), description: apiErrorMessage(error), color: 'error' })
      return false
    }
  }

  async function cancel(item: Schedule): Promise<void> {
    try {
      await $fetch(`/api/schedules/${item.id}/cancel`, { method: 'POST' })
      await refresh()
    } catch (error) {
      toast.add({ title: t('publishing.schedule.cancelFailed'), description: apiErrorMessage(error), color: 'error' })
    }
  }

  return { schedules, pending, past, refresh, schedule, cancel }
}

export type Schedules = Awaited<ReturnType<typeof useSchedules>>
