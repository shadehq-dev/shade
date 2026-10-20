<script setup lang="ts">
import type { Schedule, ScheduleAction } from '../../shared/schedules'
import type { Schedules } from '../composables/useSchedules'

/**
 * The schedules of one page or entry and the form to add one (decision 0012): pending ones with *Cancel*, a publish or
 * unpublish at a day and time in the site's time zone, and the last ones that ran with their outcome.
 */
const props = defineProps<{
  schedules: Schedules
  /** Only publishing can be scheduled (a release, decision 0012). */
  publishOnly?: boolean
}>()

const { t, locale } = useI18n()
const action = ref<ScheduleAction>('publish')
const date = ref('')
const time = ref('09:00')
const saving = ref(false)
const actions = computed(() => [
  { label: t('publishing.schedule.publish'), value: 'publish' },
  { label: t('publishing.schedule.unpublish'), value: 'unpublish' }
])
const timeZone = computed(() => props.schedules.schedules.value[0]?.timeZone)

/** "Publish on 1 Dec 2026, 09:00", in the site's time zone. */
const when = (item: Schedule) => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short', timeZone: item.timeZone }).format(new Date(item.runAt))
const label = (item: Schedule) => t(item.action === 'publish' ? 'publishing.schedule.publishOn' : 'publishing.schedule.unpublishOn', { when: when(item) })
/** "… — failed: Required fields are empty". */
const outcome = (item: Schedule) => {
  const status = `${label(item)} — ${t(`publishing.schedule.status.${item.status}`)}`
  return item.status === 'failed' && item.error ? `${status}: ${item.error}` : status
}

async function submit() {
  saving.value = true
  await props.schedules.schedule(action.value, date.value, time.value)
  saving.value = false
}
</script>

<template>
  <div class="flex flex-col gap-4 text-sm" data-testid="publish-schedule-form">
    <ul v-if="schedules.pending.value.length" class="flex flex-col divide-y divide-default rounded-md ring ring-default" data-testid="publish-schedule-pending">
      <li v-for="item in schedules.pending.value" :key="item.id" class="flex items-center gap-2 px-3 py-2">
        <UIcon :name="item.action === 'publish' ? 'i-lucide-upload' : 'i-lucide-eye-off'" class="size-4 shrink-0 text-muted" />
        <span class="flex-1">
          {{ label(item) }}
          <span v-if="item.hasNewerEdits" class="block text-xs text-warning" data-testid="publish-schedule-newer">{{ t('publishing.schedule.newer') }}</span>
        </span>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :label="t('common.actions.cancel')"
          @click="schedules.cancel(item)"
        />
      </li>
    </ul>
    <p v-else class="text-muted">
      {{ t('publishing.schedule.none') }}
    </p>

    <div class="flex flex-col gap-3">
      <UFormField v-if="!publishOnly" :label="t('publishing.schedule.action')" name="action">
        <USelect v-model="action" :items="actions" class="w-full" />
      </UFormField>
      <div class="flex gap-3">
        <UFormField :label="t('publishing.schedule.date')" name="date" class="flex-1">
          <UInput v-model="date" type="date" class="w-full" />
        </UFormField>
        <UFormField :label="t('publishing.schedule.time')" name="time" class="flex-1">
          <UInput v-model="time" type="time" class="w-full" />
        </UFormField>
      </div>
      <p class="text-xs text-dimmed">
        {{ timeZone ? t('publishing.schedule.timeZone', { zone: timeZone }) : t('publishing.schedule.siteTimeZone') }}
        {{ t('publishing.schedule.latest') }}
      </p>
      <UButton
        icon="i-lucide-calendar-check"
        class="self-start"
        :label="t('publishing.schedule.submit')"
        :loading="saving"
        :disabled="!date || !time"
        @click="submit"
      />
    </div>

    <div v-if="schedules.past.value.length">
      <p class="font-medium text-highlighted">
        {{ t('publishing.schedule.past') }}
      </p>
      <ul class="mt-1 flex flex-col gap-1 text-muted">
        <li v-for="item in schedules.past.value" :key="item.id">
          {{ outcome(item) }}
        </li>
      </ul>
    </div>
  </div>
</template>
