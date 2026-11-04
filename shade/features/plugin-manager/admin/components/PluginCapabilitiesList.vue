<script setup lang="ts">
import type { PluginCapabilitiesView, PluginCapabilityView } from '../../shared/capabilities'

/**
 * A plugin's capabilities (decision 0008), inside its card: one row per capability with its lines, its parameters in
 * words and its data declaration; active (success) or skipped (neutral) with the reason; a switch for each optional one
 * for `plugins.manage`. Loaded when opened, from `GET /api/plugins/capabilities/:name`; a switch sends
 * `PATCH /api/plugins/capabilities/:name/:capability`.
 */
const props = defineProps<{ plugin: string }>()

const { t } = useI18n()
const toast = useToast()
const can = useCan()
const manage = computed(() => can('plugins.manage'))

const open = ref(false)
const view = ref<PluginCapabilitiesView | null>(null)
const capabilities = computed(() => view.value?.capabilities ?? [])
const busy = ref<string | null>(null)

async function load() {
  try {
    view.value = await $fetch<PluginCapabilitiesView>(`/api/plugins/capabilities/${encodeURIComponent(props.plugin)}`)
  } catch (error) {
    toast.add({ title: t('pluginManager.capabilities.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
watch(open, (value) => {
  if (value && !view.value) void load()
})

/** What a capability keeps, in words (decision 0018). */
function dataWords(capability: PluginCapabilityView): string | null {
  if (!capability.data) return null
  const personal = t(`pluginManager.capabilities.personal.${capability.data.personal}`)
  const kept = capability.data.retention ? `${personal}, ${t('pluginManager.capabilities.retention', { kind: capability.data.retention })}` : personal
  return t('pluginManager.capabilities.keepsData', { purpose: capability.data.purpose, personal: kept })
}

async function toggle(capability: PluginCapabilityView, on: boolean) {
  busy.value = capability.name
  try {
    const changed = await $fetch<PluginCapabilityView>(`/api/plugins/capabilities/${encodeURIComponent(props.plugin)}/${capability.name}`, { method: 'PATCH', body: { on } })
    if (view.value) view.value = { ...view.value, capabilities: view.value.capabilities.map(item => (item.name === changed.name ? changed : item)) }
    toast.add({ title: t(on ? 'pluginManager.capabilities.switchedOn' : 'pluginManager.capabilities.switchedOff', { name: capability.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('pluginManager.capabilities.switchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UCollapsible v-model:open="open" :data-testid="`plugin-capabilities-${plugin}`">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      trailing-icon="i-lucide-chevron-down"
      :label="t('pluginManager.capabilities.title')"
    />
    <template #content>
      <p v-if="view && !capabilities.length" class="text-sm text-muted">
        {{ t('pluginManager.capabilities.none') }}
      </p>
      <ul v-else class="flex flex-col gap-3 text-sm">
        <li
          v-for="capability in capabilities"
          :key="capability.name"
          class="flex flex-col gap-1"
          :data-testid="`plugin-capability-${plugin}-${capability.name}`"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-highlighted">{{ t(`pluginManager.capabilities.describe.${capability.name}`) }}</span>
            <code class="rounded bg-elevated px-1 text-xs text-default">{{ capability.name }}</code>
            <UBadge
              :label="capability.need === 'required' ? t('pluginManager.capabilities.required') : t('pluginManager.capabilities.optional')"
              color="neutral"
              variant="outline"
              size="sm"
            />
            <UBadge
              :label="capability.state === 'active' ? t('pluginManager.capabilities.active') : t('pluginManager.capabilities.skipped')"
              :color="capability.state === 'active' ? 'success' : 'neutral'"
              variant="subtle"
              size="sm"
            />
            <USwitch
              v-if="capability.need === 'optional' && manage && (capability.state === 'active' || capability.reason === 'admin')"
              :model-value="capability.state === 'active'"
              :loading="busy === capability.name"
              :aria-label="t('pluginManager.capabilities.switchLabel', { name: capability.name })"
              :data-testid="`plugin-capability-switch-${plugin}-${capability.name}`"
              @update:model-value="(on: boolean) => toggle(capability, on)"
            />
          </div>
          <p v-if="capability.reason" class="text-muted">
            {{ capability.needsSetup ? t('pluginManager.capabilities.reason.needsSetup') : t(`pluginManager.capabilities.reason.${capability.reason}`) }}
          </p>
          <ul v-if="capability.lines.length" class="list-disc ps-5 text-muted">
            <li v-for="line in capability.lines" :key="line">
              {{ line }}
            </li>
          </ul>
          <p v-if="capability.words.length" class="text-muted">
            {{ capability.words.join(' · ') }}
          </p>
          <p v-if="dataWords(capability)" class="text-muted">
            {{ dataWords(capability) }}
          </p>
        </li>
      </ul>
    </template>
  </UCollapsible>
</template>
