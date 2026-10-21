<script setup lang="ts">
/**
 * A plugin's health (decision 0010 point 23): what SHADE measured (processes, schedules, failed jobs, errors) beside
 * the plugin's own check, with when it last answered. Scaffold (plugin platform, Phase 3): markup only, not mounted
 * yet.
 */
const props = defineProps<{ plugin: string }>()

const { t } = useI18n()

/** What `GET /api/plugins/:name/health` answers (`PluginHealth`, server/health.ts), as far as this card shows it. */
interface HealthView {
  measured: { healthy: boolean, deadLetters: number, routeErrors: number, sandboxErrors: number }
  own: { ok: boolean, note: string | null, checkedAt: string } | null
}

// TODO(Dimitri): `useFetch<HealthView>(`/api/plugins/${props.plugin}/health`)` once the route exists (plugin platform
// design §5 item 4).
const health = ref<HealthView | null>(null)
void props.plugin
</script>

<template>
  <UCard v-if="health">
    <template #header>
      <h3 class="font-medium">
        {{ t('plugins.health.title') }}
      </h3>
    </template>
    <div class="grid gap-4 text-sm sm:grid-cols-2">
      <div class="flex flex-col gap-1">
        <span class="text-muted">{{ t('plugins.health.measured') }}</span>
        <UBadge
          :label="health.measured.healthy ? t('plugins.health.healthy') : t('plugins.health.unhealthy')"
          :color="health.measured.healthy ? 'success' : 'error'"
          variant="subtle"
          class="self-start"
        />
        <span>{{ t('plugins.health.deadLetters', { count: health.measured.deadLetters }) }}</span>
        <span>{{ t('plugins.health.errors', { count: health.measured.routeErrors + health.measured.sandboxErrors }) }}</span>
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-muted">{{ t('plugins.health.own') }}</span>
        <template v-if="health.own">
          <UBadge
            :label="health.own.ok ? t('plugins.health.healthy') : t('plugins.health.unhealthy')"
            :color="health.own.ok ? 'success' : 'error'"
            variant="subtle"
            class="self-start"
          />
          <span v-if="health.own.note">{{ health.own.note }}</span>
          <span class="text-muted">{{ t('plugins.health.lastAnswer', { date: formatDate(health.own.checkedAt) }) }}</span>
        </template>
        <span v-else class="text-muted">{{ t('plugins.health.noCheck') }}</span>
      </div>
    </div>
  </UCard>
</template>
