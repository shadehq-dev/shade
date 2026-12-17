<script setup lang="ts">
import { capabilityDataWords } from '../composables/capabilityDataWords'
import { capabilityDescriptionKeys, type ModuleCapabilitiesView, type ModuleCapabilityView } from '../../shared/capabilities'

/**
 * A module's capabilities (decision 0011), inside its card: one row per capability with its lines, its parameters in
 * words and its data declaration; active (success) or skipped (neutral) with the reason; a switch for each optional one
 * for `packages.manage`. Loaded when opened, from `GET /api/packages/capabilities/:name`; a switch sends
 * `PUT /api/packages/capabilities/:name/:capability`.
 */
const props = defineProps<{ plugin: string }>()

const { t } = useI18n()
const toast = useToast()
const can = useCan()
const manage = computed(() => can('packages.manage'))

const open = ref(false)
const view = ref<ModuleCapabilitiesView | null>(null)
const capabilities = computed(() => view.value?.capabilities ?? [])
const busy = ref<string | null>(null)

async function load() {
  try {
    view.value = await $fetch<ModuleCapabilitiesView>(`/api/packages/capabilities/${encodeURIComponent(props.plugin)}`)
  } catch (error) {
    toast.add({ title: t('packages.capabilities.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
watch(open, (value) => {
  if (value && !view.value) void load()
})

async function toggle(capability: ModuleCapabilityView, on: boolean) {
  busy.value = capability.name
  try {
    const changed = await $fetch<ModuleCapabilityView>(`/api/packages/capabilities/${encodeURIComponent(props.plugin)}/${capability.name}`, { method: 'PUT', body: { on } })
    if (view.value) view.value = { ...view.value, capabilities: view.value.capabilities.map(item => (item.name === changed.name ? changed : item)) }
    toast.add({ title: t(on ? 'packages.capabilities.switchedOn' : 'packages.capabilities.switchedOff', { name: capability.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('packages.capabilities.switchFailed'), description: apiErrorMessage(error), color: 'error' })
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
      :label="t('packages.capabilities.title')"
    />
    <template #content>
      <p v-if="view && !capabilities.length" class="text-sm text-muted">
        {{ t('packages.capabilities.none') }}
      </p>
      <ul v-else class="flex flex-col gap-3 text-sm">
        <li
          v-for="capability in capabilities"
          :key="capability.name"
          class="flex flex-col gap-1"
          :data-testid="`plugin-capability-${plugin}-${capability.name}`"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span v-for="key in capabilityDescriptionKeys(capability.name, capability.lines)" :key="key" class="text-highlighted">{{ t(key) }}</span>
            <code class="rounded bg-elevated px-1 text-xs text-default">{{ capability.name }}</code>
            <UBadge
              :label="capability.need === 'required' ? t('packages.capabilities.required') : t('packages.capabilities.optional')"
              color="neutral"
              variant="outline"
              size="sm"
            />
            <UBadge
              :label="capability.state === 'active' ? t('packages.capabilities.active') : t('packages.capabilities.skipped')"
              :color="capability.state === 'active' ? 'success' : 'neutral'"
              variant="subtle"
              size="sm"
            />
            <USwitch
              v-if="capability.need === 'optional' && manage && (capability.state === 'active' || capability.reason === 'admin')"
              :model-value="capability.state === 'active'"
              :loading="busy === capability.name"
              :aria-label="t('packages.capabilities.switchLabel', { name: capability.name })"
              :data-testid="`plugin-capability-switch-${plugin}-${capability.name}`"
              @update:model-value="(on: boolean) => toggle(capability, on)"
            />
          </div>
          <p v-if="capability.reason" class="text-muted">
            {{ capability.needsSetup ? t('packages.capabilities.reason.needsSetup') : t(`packages.capabilities.reason.${capability.reason}`) }}
          </p>
          <ul v-if="capability.lines.length" class="list-disc ps-5 text-muted">
            <li v-for="line in capability.lines" :key="line">
              {{ line }}
            </li>
          </ul>
          <p v-if="capability.words.length" class="text-muted">
            {{ capability.words.join(' · ') }}
          </p>
          <p v-if="capabilityDataWords(t, capability)" class="text-muted">
            {{ capabilityDataWords(t, capability) }}
          </p>
        </li>
      </ul>
    </template>
  </UCollapsible>
</template>
