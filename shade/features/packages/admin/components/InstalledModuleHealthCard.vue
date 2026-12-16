<script setup lang="ts">
import type { OutsideService } from '../../../../modules/operations/health/shared'
import type { HealthProblem, InstalledModuleHealth } from '../../shared/health'

/**
 * A module's health (decision 0013 point 19; module platform design §5 item 4), inside its card on the Modules page.
 * Admins are often the client, not a developer: a badge with what SHADE checks behind its info icon, and only when
 * something is wrong, what happened in plain words, whether the rest still works and what to do (Restart, Errors, the
 * module's developer). The module's own note shows beside its check, with when it last answered. Its data comes from
 * the Modules page (`GET /api/packages/health`, refreshed with the processes). The hosts SHADE stopped calling for the
 * module for a while (`outside`, decision 0018 point 13) are said under it, without making the module unhealthy.
 */
const props = withDefaults(defineProps<{ health: InstalledModuleHealth, outside?: OutsideService[] }>(), { outside: () => [] })

const { t } = useI18n()

function problemText(problem: HealthProblem): string {
  switch (problem.kind) {
    case 'process': return t(problem.status === 'failed' ? 'packages.health.problems.processFailed' : 'packages.health.problems.processRestarting', { process: problem.process })
    case 'schedule': return t('packages.health.problems.schedule', { schedule: problem.schedule })
    case 'errors': return t('packages.health.problems.errors', { count: problem.count })
    case 'webhooks': return t('packages.health.problems.webhooks', problem.count)
    case 'jobs': return t('packages.health.problems.jobs', problem.count)
    case 'own-check': return t(`packages.health.problems.own.${problem.outcome}`)
  }
}

/** The module's own check's note, where it said one; a failed check's error is said in the problem's line. */
const ownNote = computed(() => props.health.own?.note ?? null)
</script>

<template>
  <div class="flex flex-col gap-1 text-sm" :data-testid="`package-health-${health.plugin}`">
    <div class="flex items-center gap-2">
      <h3 class="font-medium text-highlighted">
        {{ t('packages.health.title') }}
      </h3>
      <UBadge
        :label="health.healthy ? t('packages.health.healthy') : t('packages.health.unhealthy')"
        :color="health.healthy ? 'success' : 'error'"
        variant="subtle"
        size="sm"
      />
      <UTooltip :text="t('packages.health.about')">
        <UIcon name="i-lucide-info" class="size-4 text-dimmed" :aria-label="t('packages.health.about')" />
      </UTooltip>
    </div>
    <p
      v-for="service in outside"
      :key="service.key"
      class="text-muted"
      :data-testid="`plugin-outside-${service.key}`"
    >
      {{ t('packages.outsideServices.onModule', { host: service.host, next: formatDate(service.retryAt) }) }}
    </p>
    <p v-if="health.problems.length" class="text-error">
      {{ t('packages.health.intro') }}
    </p>
    <ul v-if="health.problems.length" class="list-disc ps-5">
      <li v-for="(problem, index) in health.problems" :key="index">
        {{ problemText(problem) }}
        <ULink v-if="problem.kind === 'errors'" to="/errors" class="underline">
          {{ t('packages.health.seeErrors') }}
        </ULink>
        <ULink v-else-if="problem.kind === 'webhooks'" to="/webhooks" class="underline">
          {{ t('packages.health.seeWebhooks') }}
        </ULink>
        <ULink v-else-if="problem.kind === 'jobs'" to="/errors" class="underline">
          {{ t('packages.health.seeErrors') }}
        </ULink>
      </li>
    </ul>
    <!-- Warnings never make the module unhealthy (decision 0018 point 2): said apart, with the way to them. -->
    <p v-if="health.measured.warnings" class="text-muted" :data-testid="`plugin-warnings-${health.plugin}`">
      {{ t('packages.health.warnings', health.measured.warnings) }}
      <ULink to="/errors?level=warning" class="underline">
        {{ t('packages.health.seeErrors') }}
      </ULink>
    </p>
    <p v-if="health.own" class="text-muted">
      <span v-if="ownNote">{{ t('packages.health.note', { note: ownNote }) }} · </span>
      {{ t('packages.health.lastAnswer', { date: formatDate(health.own.checkedAt) }) }}
    </p>
    <p v-else-if="health.hasCheck" class="text-muted">
      {{ t('packages.health.notRunYet') }}
    </p>
  </div>
</template>
