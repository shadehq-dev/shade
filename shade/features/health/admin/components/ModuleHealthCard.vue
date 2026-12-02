<script setup lang="ts">
import type { ModuleProblem } from '../../../../kernel/module-switch'
import type { ModuleHealth } from '../../shared/health'

/**
 * The modules that need attention, beside the plugins' health on the Plugins page (decision 0003 point 20.6): a
 * switchable module SHADE paused after repeated failures (resumed under Settings, Modules), or one without a switch that
 * keeps failing and is only reported. Shows nothing while every module is fine. Its data comes from the Plugins page
 * (`GET /api/modules/health`, refreshed with the plugins' health).
 */
const props = defineProps<{ modules: ModuleHealth[] }>()

const { t, te } = useI18n()

const attention = computed(() => props.modules.filter(module => module.state === 'paused' || (module.state === 'on' && module.problems.length)))

/** Switchable modules have a title of their own in Settings; another is named by its name. */
const titleOf = (module: ModuleHealth) => (te(`settings.modules.items.${module.module}.title`) ? t(`settings.modules.items.${module.module}.title`) : module.module)

const reasonsOf = (module: ModuleHealth) => (module.state === 'paused' ? module.pausedReason : module.problems)
  .map((problem: ModuleProblem) => t(`settings.modules.reasons.${problem.kind}`, { schedule: 'schedule' in problem ? problem.schedule : '', count: 'count' in problem ? problem.count : 0 }))
  .join('; ')
</script>

<template>
  <UCard v-if="attention.length" data-testid="module-health">
    <div class="flex flex-col gap-3 text-sm">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold text-highlighted">
          {{ t('health.moduleHealth.title') }}
        </h2>
        <UBadge
          :label="t('pluginManager.health.unhealthy')"
          color="error"
          variant="subtle"
          size="sm"
        />
      </div>
      <ul class="flex flex-col gap-2">
        <li v-for="module in attention" :key="module.module" :data-testid="`module-health-${module.module}`">
          <span class="font-medium text-highlighted">{{ titleOf(module) }}</span>:
          {{ module.state === 'paused' ? t('health.moduleHealth.paused') : t('health.moduleHealth.failing') }}
          {{ reasonsOf(module) }}.
          <ULink v-if="module.state === 'paused'" to="/settings#modules" class="underline">
            {{ t('health.moduleHealth.resume') }}
          </ULink>
          <ULink v-else-if="module.problems.some(problem => problem.kind === 'jobs')" to="/errors#failed-deliveries" class="underline">
            {{ t('health.moduleHealth.seeDeliveries') }}
          </ULink>
          <ULink v-else to="/errors" class="underline">
            {{ t('pluginManager.health.seeErrors') }}
          </ULink>
        </li>
      </ul>
    </div>
  </UCard>
</template>
