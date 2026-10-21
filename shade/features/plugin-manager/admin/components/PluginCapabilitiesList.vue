<script setup lang="ts">
import type { PluginCapabilityView } from '../../shared/capabilities'

/**
 * A plugin's capabilities (decision 0008), inside its card: one row per capability with its lines, its parameters in
 * words and its data declaration; active (success) or skipped (neutral) with the reason; a switch for each optional one
 * for `plugins.manage`. Scaffold (plugin platform, Phase 3): markup only, not mounted yet.
 */
const props = defineProps<{ plugin: string }>()

const { t } = useI18n()
const can = useCan()
const manage = computed(() => can('plugins.manage'))

// TODO(Dimitri): `useFetch<PluginCapabilityView[]>(`/api/plugins/${props.plugin}/capabilities`)` once the route exists
// (plugin platform design §5 item 3).
const capabilities = ref<PluginCapabilityView[]>([])
const open = ref(false)

// TODO(Dimitri): `PATCH /api/plugins/:name/capabilities/:capability` with `{ on }`; a switch that widens shows the
// consent again (plugin platform design §3.5).
function toggle(capability: PluginCapabilityView, on: boolean) {
  void [props.plugin, capability, on]
}
</script>

<template>
  <UCollapsible v-model:open="open">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      trailing-icon="i-lucide-chevron-down"
      :label="t('plugins.capabilities.title')"
    />
    <template #content>
      <p v-if="!capabilities.length" class="text-sm text-muted">
        {{ t('plugins.capabilities.none') }}
      </p>
      <ul v-else class="flex flex-col gap-3 text-sm">
        <li v-for="capability in capabilities" :key="capability.name" class="flex flex-col gap-1">
          <div class="flex items-center gap-2">
            <span class="font-medium">{{ capability.name }}</span>
            <UBadge
              :label="capability.need === 'required' ? t('plugins.capabilities.required') : t('plugins.capabilities.optional')"
              color="neutral"
              variant="outline"
              size="sm"
            />
            <UBadge
              :label="capability.state === 'active' ? t('plugins.capabilities.active') : t('plugins.capabilities.skipped')"
              :color="capability.state === 'active' ? 'success' : 'neutral'"
              variant="subtle"
              size="sm"
            />
            <USwitch
              v-if="capability.need === 'optional' && manage"
              :model-value="capability.state === 'active'"
              :aria-label="t('plugins.capabilities.switchLabel', { name: capability.name })"
              @update:model-value="(on: boolean) => toggle(capability, on)"
            />
          </div>
          <p v-if="capability.reason" class="text-muted">
            {{ t(`plugins.capabilities.reason.${capability.reason}`) }}
          </p>
          <ul class="list-disc ps-5 text-muted">
            <li v-for="line in capability.lines" :key="line">
              {{ line }}
            </li>
          </ul>
          <p v-if="capability.data" class="text-muted">
            {{ t('plugins.capabilities.keeps', { data: capability.data }) }}
          </p>
        </li>
      </ul>
    </template>
  </UCollapsible>
</template>
