<script setup lang="ts">
import type { AuditExportFormat, AuditExportQuery } from '../../shared/audit.ts'

/**
 * Exporting the audit log (decision 0018 point 12), the kind `audit` of the one dialog every copy of the instance's data uses
 * (the team's `TakeDataModal`): the format, the days (the screen's, or the last 30) and the screen's other filters, a
 * warning that the file holds personal data, then signing in again. Once the browser saves the file, the server's count
 * and SHA-256, as audited and emailed, stay on screen, so the file can be checked against them by hand.
 */
const props = defineProps<{ filters: Omit<AuditExportQuery, 'from' | 'to'> & { from?: string, to?: string } }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()

const MAX_DAYS = 366
const DAY_MS = 86_400_000
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
const timeOf = (day: string) => Date.parse(`${day}T00:00:00Z`)
const today = dayOf(Date.now())

// The screen's days, or the last 30 (UTC, as the screen's are).
const to = ref(props.filters.to || today)
const from = ref(props.filters.from || dayOf(timeOf(to.value) - 29 * DAY_MS))
const format = ref<AuditExportFormat>('csv')
const formats = computed(() => [
  { value: 'csv', label: t('audit.export.csv'), description: t('audit.export.csvHelp') },
  { value: 'ndjson', label: t('audit.export.ndjson'), description: t('audit.export.ndjsonHelp') }
])
const earliest = ref<string | null>(null)

/** No day before the oldest entry kept (decision 0018 point 12.10). */
function onFactors(factors: Record<string, unknown>) {
  earliest.value = typeof factors.earliest === 'string' ? factors.earliest : null
  if (earliest.value && from.value < earliest.value) from.value = earliest.value < to.value ? earliest.value : to.value
}

const days = computed(() => (timeOf(to.value) - timeOf(from.value)) / DAY_MS + 1)
const rangeError = computed(() => {
  if (!from.value || !to.value) return t('audit.export.daysRequired')
  if (days.value < 1) return t('audit.export.daysOrder')
  if (days.value > MAX_DAYS) return t('audit.export.daysTooMany', { count: MAX_DAYS })
  return null
})
const otherFilters = computed(() => !!(props.filters.actorId || props.filters.action || props.filters.via || props.filters.search))
const options = computed(() => ({ format: format.value, query: { ...props.filters, from: from.value, to: to.value } }))
/** What the export holds, as the copy's result gives it (its `entries` and `sha256` beside the file's name). */
const shown = (result: { filename: string, entries?: unknown, sha256?: unknown }) => ({ file: result.filename, count: Number(result.entries), sha256: String(result.sha256) })
</script>

<template>
  <TakeDataModal
    kind="audit"
    :options="options"
    :title="t('audit.export.title')"
    :confirm-label="t('audit.export.confirm')"
    :started="t('audit.export.title')"
    :started-help="t('audit.export.doneHelp')"
    :failed="t('audit.export.failed')"
    :blocked="!!rangeError"
    show-result
    @factors="onFactors"
    @close="emit('close')"
  >
    <div class="flex flex-col gap-4" data-testid="audit-export">
      <URadioGroup v-model="format" :items="formats" :legend="t('audit.export.format')" />
      <div class="flex flex-wrap gap-2">
        <UFormField :label="t('audit.filters.from')" name="from">
          <UInput
            v-model="from"
            type="date"
            :min="earliest || undefined"
            :max="to || today"
            data-testid="audit-export-from"
          />
        </UFormField>
        <UFormField :label="t('audit.filters.to')" name="to">
          <UInput
            v-model="to"
            type="date"
            :min="from || undefined"
            :max="today"
            data-testid="audit-export-to"
          />
        </UFormField>
      </div>
      <p v-if="rangeError" class="text-error" role="alert">
        {{ rangeError }}
      </p>
      <p class="text-muted">
        {{ otherFilters ? t('audit.export.withFilters') : t('audit.export.allEntries') }}
      </p>
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :description="t('audit.export.personalData')"
        data-testid="audit-export-personal-data"
      />
    </div>
    <template #done="{ result }">
      <div class="flex flex-col gap-3" data-testid="audit-export-done">
        <p>{{ t('audit.export.done', { count: shown(result).count, file: shown(result).file }) }}</p>
        <div class="flex flex-col gap-1">
          <span class="text-muted">{{ t('audit.export.sha256') }}</span>
          <code class="break-all rounded-lg bg-muted p-2 text-xs" data-testid="audit-export-sha256">{{ shown(result).sha256 }}</code>
        </div>
        <p class="text-muted">
          {{ t('audit.export.doneHelp') }}
        </p>
      </div>
    </template>
  </TakeDataModal>
</template>
