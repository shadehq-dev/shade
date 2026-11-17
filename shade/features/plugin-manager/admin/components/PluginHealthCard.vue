<script setup lang="ts">
import type { OutsideService } from '../../../health/shared'
import type { HealthProblem, PluginHealth } from '../../shared/health'

/**
 * A plugin's health (decision 0010 point 23; plugin platform design §5 item 4), inside its card on the Plugins page.
 * Admins are often the client, not a developer: a badge with what SHADE checks behind its info icon, and only when
 * something is wrong, what happened in plain words, whether the rest still works and what to do (Restart, Errors, the
 * plugin's developer). The plugin's own note shows beside its check, with when it last answered. Its data comes from
 * the Plugins page (`GET /api/plugins/health`, refreshed with the processes). The hosts SHADE stopped calling for the
 * plugin for a while (`outside`, decision 0019 point 13) are said under it, without making the plugin unhealthy.
 */
const props = withDefaults(defineProps<{ health: PluginHealth, outside?: OutsideService[] }>(), { outside: () => [] })

const { t } = useI18n()

function problemText(problem: HealthProblem): string {
  switch (problem.kind) {
    case 'process': return t(problem.status === 'failed' ? 'pluginManager.health.problems.processFailed' : 'pluginManager.health.problems.processRestarting', { process: problem.process })
    case 'schedule': return t('pluginManager.health.problems.schedule', { schedule: problem.schedule })
    case 'errors': return t('pluginManager.health.problems.errors', { count: problem.count })
    case 'deliveries': return t('pluginManager.health.problems.deliveries', problem.count)
    case 'webhooks': return t('pluginManager.health.problems.webhooks', problem.count)
    case 'jobs': return t('pluginManager.health.problems.jobs', problem.count)
    case 'own-check': return t(`pluginManager.health.problems.own.${problem.outcome}`)
  }
}

/** The plugin's own check's note, where it said one; a failed check's error is said in the problem's line. */
const ownNote = computed(() => props.health.own?.note ?? null)
</script>

<template>
  <div class="flex flex-col gap-1 text-sm" :data-testid="`plugin-health-${health.plugin}`">
    <div class="flex items-center gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('pluginManager.health.title') }}
      </h3>
      <UBadge
        :label="health.healthy ? t('pluginManager.health.healthy') : t('pluginManager.health.unhealthy')"
        :color="health.healthy ? 'success' : 'error'"
        variant="subtle"
        size="sm"
      />
      <UTooltip :text="t('pluginManager.health.about')">
        <UIcon name="i-lucide-info" class="size-4 text-dimmed" :aria-label="t('pluginManager.health.about')" />
      </UTooltip>
    </div>
    <p
      v-for="service in outside"
      :key="service.key"
      class="text-muted"
      :data-testid="`plugin-outside-${service.key}`"
    >
      {{ t('pluginManager.outsideServices.onPlugin', { host: service.host, next: formatDate(service.retryAt) }) }}
    </p>
    <p v-if="health.problems.length" class="text-error">
      {{ t('pluginManager.health.intro') }}
    </p>
    <ul v-if="health.problems.length" class="list-disc ps-5">
      <li v-for="(problem, index) in health.problems" :key="index">
        {{ problemText(problem) }}
        <ULink v-if="problem.kind === 'errors'" to="/errors" class="underline">
          {{ t('pluginManager.health.seeErrors') }}
        </ULink>
        <ULink v-else-if="problem.kind === 'deliveries'" to="/form-submissions" class="underline">
          {{ t('pluginManager.health.seeSubmissions') }}
        </ULink>
        <ULink v-else-if="problem.kind === 'webhooks'" to="/webhooks" class="underline">
          {{ t('pluginManager.health.seeWebhooks') }}
        </ULink>
        <ULink v-else-if="problem.kind === 'jobs'" to="/errors" class="underline">
          {{ t('pluginManager.health.seeErrors') }}
        </ULink>
      </li>
    </ul>
    <!-- Warnings never make the plugin unhealthy (decision 0019 point 11.6): said apart, with the way to them. -->
    <p v-if="health.measured.warnings" class="text-muted" :data-testid="`plugin-warnings-${health.plugin}`">
      {{ t('pluginManager.health.warnings', health.measured.warnings) }}
      <ULink to="/errors?level=warning" class="underline">
        {{ t('pluginManager.health.seeErrors') }}
      </ULink>
    </p>
    <p v-if="health.own" class="text-muted">
      <span v-if="ownNote">{{ t('pluginManager.health.note', { note: ownNote }) }} · </span>
      {{ t('pluginManager.health.lastAnswer', { date: formatDate(health.own.checkedAt) }) }}
    </p>
    <p v-else-if="health.hasCheck" class="text-muted">
      {{ t('pluginManager.health.notRunYet') }}
    </p>
  </div>
</template>
