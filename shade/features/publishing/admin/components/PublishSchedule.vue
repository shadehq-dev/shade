<script setup lang="ts">
import type { ScheduleTarget } from '../../shared/scheduled-publications'

/**
 * Scheduled publishing for one page or entry (decision 0012).
 * - `inline`: a section with a heading and the form, for the page editor's Inspector (*Page* tab), where there is
 *   room; the editor's top bar has none left.
 * - Otherwise a button for an editor's bar, showing how many are pending, that opens the form in a dialog.
 */
const props = defineProps<{ target: ScheduleTarget, inline?: boolean }>()

const { t } = useI18n()
const open = ref(false)
const schedules = await useSchedules(() => props.target)
watch(open, (value) => {
  if (value) void schedules.refresh()
})
</script>

<template>
  <section v-if="inline" class="flex flex-col gap-3" data-testid="publish-schedule-section">
    <USeparator :label="t('publishing.schedule.title')" />
    <PublishScheduleForm :schedules="schedules" :publish-only="target.type === 'release'" />
  </section>
  <template v-else>
    <UTooltip :text="t('publishing.schedule.open')">
      <UChip :show="schedules.pending.value.length > 0" :text="schedules.pending.value.length" size="3xl">
        <UButton
          icon="i-lucide-calendar-clock"
          color="neutral"
          variant="ghost"
          :aria-label="t('publishing.schedule.open')"
          :title="t('publishing.schedule.open')"
          data-testid="publish-schedule"
          @click="open = true"
        />
      </UChip>
    </UTooltip>
    <UModal v-model:open="open" :title="t('publishing.schedule.title')">
      <template #body>
        <PublishScheduleForm :schedules="schedules" :publish-only="target.type === 'release'" />
      </template>
    </UModal>
  </template>
</template>
