<script setup lang="ts">
import type { OutboundCalls } from '../../shared/outbound'

/**
 * Plugins' calls out beside the outside services' breakers (decision 0011 point 13): for each plugin and host, the calls
 * in the last minute, the calls SHADE refused over the plugin's limit in the last hour, and the limit in force (the
 * default, lowered by what the plugin declares and by an admin; never raised). An admin with `plugins.manage` may lower
 * a plugin's limit. Shows nothing while no plugin has called out. Its data comes from the Plugins page
 * (`GET /api/plugins/outbound`, refreshed with the health).
 */
const props = defineProps<{ outbound: OutboundCalls }>()
const emit = defineEmits<{ changed: [outbound: OutboundCalls] }>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const busy = ref<string | null>(null)
const drafts = reactive<Record<string, number | undefined>>({})

const plugins = computed(() => [...new Set(props.outbound.calls.map(call => call.plugin))])
const limitOf = (plugin: string) => props.outbound.limits.find(entry => entry.plugin === plugin)

async function save(plugin: string, callsPerMinute: number | null) {
  busy.value = plugin
  try {
    const outbound = await $fetch<OutboundCalls>('/api/plugins/outbound', { method: 'PUT', body: { plugin, callsPerMinute } })
    drafts[plugin] = undefined
    toast.add({ title: t('pluginManager.outbound.saved', { name: plugin }), color: 'success' })
    emit('changed', outbound)
  } catch (error) {
    toast.add({ title: t('pluginManager.outbound.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UCard v-if="outbound.calls.length" data-testid="outbound-calls">
    <div class="flex flex-col gap-3 text-sm">
      <h2 class="font-semibold text-highlighted">
        {{ t('pluginManager.outbound.title') }}
      </h2>
      <p class="text-muted">
        {{ t('pluginManager.outbound.intro', { limit: outbound.defaultLimit }) }}
      </p>
      <ul class="flex flex-col divide-y divide-default">
        <li
          v-for="call in outbound.calls"
          :key="`${call.plugin}:${call.host}`"
          class="flex flex-wrap items-center justify-between gap-2 py-2"
          :data-testid="`outbound-call-${call.plugin}-${call.host}`"
        >
          <span>
            <span class="font-medium text-highlighted">{{ t('pluginManager.outbound.plugin', { name: call.plugin }) }}</span>:
            <span class="font-mono">{{ call.host }}</span>
          </span>
          <span class="flex flex-wrap items-center gap-2 text-muted">
            {{ t('pluginManager.outbound.calls', { count: call.calls, limit: call.limit }) }}
            <UBadge
              v-if="call.throttled"
              :label="t('pluginManager.outbound.throttled', { count: call.throttled })"
              color="warning"
              variant="subtle"
              size="sm"
            />
          </span>
        </li>
      </ul>
      <ul v-if="can('plugins.manage')" class="flex flex-col gap-2">
        <li
          v-for="plugin in plugins"
          :key="plugin"
          class="flex flex-wrap items-center gap-2"
          :data-testid="`outbound-limit-${plugin}`"
        >
          <span class="min-w-40">{{ t('pluginManager.outbound.limitFor', { name: plugin }) }}</span>
          <UInput
            v-model="drafts[plugin]"
            type="number"
            :min="1"
            :max="outbound.defaultLimit"
            :placeholder="String(limitOf(plugin)?.limit ?? outbound.defaultLimit)"
            :aria-label="t('pluginManager.outbound.limitFor', { name: plugin })"
            size="sm"
            class="w-28"
          />
          <UButton
            :label="t('common.actions.save')"
            size="sm"
            color="neutral"
            variant="outline"
            :disabled="!drafts[plugin]"
            :loading="busy === plugin"
            @click="save(plugin, Number(drafts[plugin]))"
          />
          <UButton
            v-if="limitOf(plugin)?.admin !== null"
            :label="t('pluginManager.outbound.remove')"
            size="sm"
            color="neutral"
            variant="ghost"
            :loading="busy === plugin"
            @click="save(plugin, null)"
          />
        </li>
      </ul>
    </div>
  </UCard>
</template>
