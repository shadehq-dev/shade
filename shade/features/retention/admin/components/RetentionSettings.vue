<script setup lang="ts">
import type { RetentionKindView, RetentionOverview } from '../../shared/retention'

/**
 * Settings card: how long each kind of personal data is kept, in days (decision 0017). Core and module kinds, each
 * with its default and minimum; fixed periods are shown but not editable. Saved on its own with PATCH /api/retention.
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
/** Module labels come from the module's locales; an unknown key shows as-is rather than blank. */
const label = (key: string) => (te(key) ? t(key) : key)

/** SHADE's own kinds first, then each module's under its title, A to Z; within a group, the fixed periods last. */
const groups = computed(() => {
  // A module's own title, else its name (never the raw key of a title it has no text for).
  const titleOf = (plugin: string) => {
    const key = `${plugin.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
    return te(key) ? t(key) : plugin
  }
  const byGroup = new Map<string, RetentionKindView[]>()
  for (const kind of data.value.kinds) byGroup.set(kind.plugin ?? '', [...byGroup.get(kind.plugin ?? '') ?? [], kind])
  return [...byGroup.entries()]
    .map(([plugin, kinds]) => ({ key: plugin || 'shade', title: plugin ? titleOf(plugin) : t('retention.groups.shade'), kinds: kinds.toSorted((a, b) => Number(a.fixed) - Number(b.fixed)) }))
    .toSorted((a, b) => (a.key === 'shade' ? -1 : b.key === 'shade' ? 1 : a.title.localeCompare(b.title)))
})

// The next clean-up, per kind: null until checked.
const due = ref<Record<string, number> | null>(null)
const running = ref(false)
const { busy: checking, run: check } = useApiAction(async () => {
  due.value = await $fetch<Record<string, number>>('/api/retention/preview')
}, { failed: 'retention.checkFailed' })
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
    await $fetch('/api/retention', { method: 'PATCH', body: { days: changed } })
    await refresh()
    toast.add({ title: t('retention.saved'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    errors.value = Object.fromEntries(fieldErrors.map(item => [item.name.replace(/^days\./, ''), item.message]))
    const unshown = unshownIssueReasons(error, { getErrors: () => data.value.kinds.filter(kind => errors.value[kind.key]).map(kind => ({ name: `days.${kind.key}` })) })
    if (!fieldErrors.length || unshown.length) toast.add({ title: t('retention.saveFailed'), description: unshown.length ? unshown.join('; ') : apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UPageCard :title="t('retention.title')" :description="t('retention.description')" variant="subtle">
    <div class="flex flex-col gap-4">
      <section
        v-for="group in groups"
        :key="group.key"
        class="flex flex-col gap-4"
        :data-testid="`retention-group-${group.key}`"
      >
        <h3 v-if="groups.length > 1" class="text-sm font-semibold text-highlighted">
          {{ group.title }}
        </h3>
        <UFormField
          v-for="kind in group.kinds"
          :key="kind.key"
          :label="label(kind.label)"
          :description="kind.help ? label(kind.help) : undefined"
          :help="kind.fixed ? undefined : t('retention.defaultAndMinimum', { default: kind.defaultDays, minimum: kind.minDays }, kind.defaultDays)"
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
      </section>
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
