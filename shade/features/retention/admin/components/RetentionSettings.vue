<script setup lang="ts">
import type { RetentionOverview } from '../../shared/retention'

/**
 * Settings card: how long each kind of personal data is kept, in days (decision 0018). Core and plugin kinds, each
 * with its default and minimum; fixed periods are shown but not editable. Saved on its own with PUT /api/retention.
 * *Check what goes* shows per kind what the next clean-up deletes (GET /api/retention/preview, nothing deleted);
 * *Clean up now* runs it at once (POST /api/retention/run) instead of waiting for the hourly job.
 */
const { t, te } = useI18n()
const can = useCan()
const readonly = computed(() => !can('settings.update'))
const toast = useToast()
const confirm = useConfirm()

const { data, refresh } = await useFetch<RetentionOverview>('/api/retention', { default: () => ({ kinds: [] }) })
const days = reactive<Record<string, number>>({})
watch(data, (value) => {
  for (const kind of value.kinds) days[kind.key] = kind.days
}, { immediate: true })

const errors = ref<Record<string, string>>({})
const saving = ref(false)
/** Plugin labels come from the plugin's locales; an unknown key shows as-is rather than blank. */
const label = (key: string) => (te(key) ? t(key) : key)

// The next clean-up, per kind: null until checked.
const due = ref<Record<string, number> | null>(null)
const checking = ref(false)
const running = ref(false)
async function check() {
  checking.value = true
  try {
    due.value = await $fetch<Record<string, number>>('/api/retention/preview')
  } catch (error) {
    toast.add({ title: t('retention.checkFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}
async function runNow() {
  if (!(await confirm({ title: t('retention.run.title'), description: t('retention.run.description'), confirmLabel: t('retention.run.confirm'), danger: true }))) return
  running.value = true
  try {
    const deleted = await $fetch<Record<string, number>>('/api/retention/run', { method: 'POST' })
    const total = Object.values(deleted).reduce((sum, count) => sum + count, 0)
    toast.add({ title: t('retention.run.done', { count: total }, total), color: 'success' })
    due.value = {}
  } catch (error) {
    toast.add({ title: t('retention.run.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    running.value = false
  }
}

async function save() {
  const changed = Object.fromEntries(data.value.kinds
    .filter(kind => !kind.fixed && days[kind.key] !== kind.days)
    .map(kind => [kind.key, Number(days[kind.key])]))
  if (!Object.keys(changed).length) {
    toast.add({ title: t('settings.settings.nothingChanged') })
    return
  }
  saving.value = true
  errors.value = {}
  try {
    await $fetch('/api/retention', { method: 'PUT', body: { days: changed } })
    await refresh()
    toast.add({ title: t('retention.saved'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) errors.value = Object.fromEntries(fieldErrors.map(item => [item.name.replace(/^days\./, ''), item.message]))
    else toast.add({ title: t('retention.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UPageCard :title="t('retention.title')" :description="t('retention.description')" variant="subtle">
    <div class="flex flex-col gap-4">
      <UFormField
        v-for="kind in data.kinds"
        :key="kind.key"
        :label="label(kind.label)"
        :description="kind.help ? label(kind.help) : undefined"
        :help="kind.fixed ? undefined : t('retention.defaultAndMinimum', { default: kind.defaultDays, minimum: kind.minDays })"
        :error="errors[kind.key]"
      >
        <div class="flex items-center gap-2">
          <UInputNumber
            v-model="days[kind.key]"
            :min="kind.minDays"
            :max="36500"
            :format-options="{ useGrouping: false }"
            :disabled="readonly || kind.fixed"
            :aria-label="label(kind.label)"
            class="w-40"
          />
          <span class="text-sm text-muted">{{ t('retention.days', days[kind.key] ?? 0) }}</span>
          <UBadge
            v-if="due"
            :color="due[kind.key] ? 'warning' : 'neutral'"
            variant="subtle"
            :data-testid="`retention-due-${kind.key}`"
          >
            {{ t('retention.due', { count: due[kind.key] ?? 0 }, due[kind.key] ?? 0) }}
          </UBadge>
        </div>
      </UFormField>
      <div class="flex flex-wrap justify-end gap-2">
        <UButton
          :label="t('retention.check')"
          color="neutral"
          variant="outline"
          icon="i-lucide-search"
          :loading="checking"
          @click="check"
        />
        <UButton
          v-if="!readonly"
          :label="t('retention.run.button')"
          color="neutral"
          variant="outline"
          icon="i-lucide-trash-2"
          :loading="running"
          @click="runNow"
        />
        <UButton
          v-if="!readonly"
          :label="t('retention.save')"
          :loading="saving"
          @click="save"
        />
      </div>
    </div>
  </UPageCard>
</template>
