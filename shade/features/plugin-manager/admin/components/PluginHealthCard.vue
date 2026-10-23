<script setup lang="ts">
import type { HealthProblem, PluginHealth } from '../../shared/health'

/**
 * A plugin's health (decision 0010 point 23; plugin platform design §5 item 4), inside its card on the Plugins page:
 * a badge, and only when something is wrong, what in plain words (a process that failed, a schedule whose last run
 * failed, many errors, the plugin's own check). The plugin's own note shows beside its check, with when it last
 * answered. Its data comes from the Plugins page (`GET /api/plugins/health`, refreshed with the processes).
 */
const props = defineProps<{ health: PluginHealth }>()

const { t } = useI18n()

function problemText(problem: HealthProblem): string {
  switch (problem.kind) {
    case 'process': return t(problem.status === 'failed' ? 'plugins.health.problems.processFailed' : 'plugins.health.problems.processRestarting', { process: problem.process })
    case 'schedule': return t('plugins.health.problems.schedule', { schedule: problem.schedule })
    case 'errors': return t('plugins.health.problems.errors', { count: problem.count })
    case 'own-check': return t(`plugins.health.problems.own.${problem.outcome}`)
  }
}

/** The plugin's own check's note, where it said one; a failed check's error is said in the problem's line. */
const ownNote = computed(() => props.health.own?.note ?? null)
</script>

<template>
  <div class="flex flex-col gap-1 text-sm" :data-testid="`plugin-health-${health.plugin}`">
    <div class="flex items-center gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('plugins.health.title') }}
      </h3>
      <UBadge
        :label="health.healthy ? t('plugins.health.healthy') : t('plugins.health.unhealthy')"
        :color="health.healthy ? 'success' : 'error'"
        variant="subtle"
        size="sm"
      />
    </div>
    <ul v-if="health.problems.length" class="list-disc ps-5 text-error">
      <li v-for="(problem, index) in health.problems" :key="index">
        {{ problemText(problem) }}
        <ULink v-if="problem.kind === 'errors'" to="/errors" class="underline">
          {{ t('plugins.health.seeErrors') }}
        </ULink>
      </li>
    </ul>
    <p v-if="health.own" class="text-muted">
      <span v-if="ownNote">{{ t('plugins.health.note', { note: ownNote }) }} · </span>
      {{ t('plugins.health.lastAnswer', { date: formatDate(health.own.checkedAt) }) }}
    </p>
    <p v-else-if="health.hasCheck" class="text-muted">
      {{ t('plugins.health.notRunYet') }}
    </p>
  </div>
</template>
