<script setup lang="ts">
import type { FeatureProblem } from '../../../settings/shared'
import type { FeatureHealth } from '../../shared/health'

/**
 * The core features that need attention, beside the plugins' health on the Plugins page (decision 0003 point 20.6): an
 * optional feature SHADE paused after repeated failures (resumed under Settings, Features), or a required one that keeps
 * failing and is only reported. Shows nothing while every feature is fine. Its data comes from the Plugins page
 * (`GET /api/features/health`, refreshed with the plugins' health).
 */
const props = defineProps<{ features: FeatureHealth[] }>()

const { t, te } = useI18n()

const attention = computed(() => props.features.filter(feature => feature.state === 'paused' || (feature.state === 'on' && feature.problems.length)))

/** Optional features have a title of their own in Settings; a required one is named by its folder. */
const titleOf = (feature: FeatureHealth) => (te(`settings.features.items.${feature.feature}.title`) ? t(`settings.features.items.${feature.feature}.title`) : feature.feature)

const reasonsOf = (feature: FeatureHealth) => (feature.state === 'paused' ? feature.pausedReason : feature.problems)
  .map((problem: FeatureProblem) => t(`settings.features.reasons.${problem.kind}`, { schedule: 'schedule' in problem ? problem.schedule : '', count: 'count' in problem ? problem.count : 0 }))
  .join('; ')
</script>

<template>
  <UCard v-if="attention.length" data-testid="feature-health">
    <div class="flex flex-col gap-3 text-sm">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold text-highlighted">
          {{ t('health.featureHealth.title') }}
        </h2>
        <UBadge
          :label="t('pluginManager.health.unhealthy')"
          color="error"
          variant="subtle"
          size="sm"
        />
      </div>
      <ul class="flex flex-col gap-2">
        <li v-for="feature in attention" :key="feature.feature" :data-testid="`feature-health-${feature.feature}`">
          <span class="font-medium text-highlighted">{{ titleOf(feature) }}</span>:
          {{ feature.state === 'paused' ? t('health.featureHealth.paused') : t('health.featureHealth.failing') }}
          {{ reasonsOf(feature) }}.
          <ULink v-if="feature.state === 'paused'" to="/settings#features" class="underline">
            {{ t('health.featureHealth.resume') }}
          </ULink>
          <ULink v-else-if="feature.problems.some(problem => problem.kind === 'jobs')" to="/errors#failed-deliveries" class="underline">
            {{ t('health.featureHealth.seeDeliveries') }}
          </ULink>
          <ULink v-else to="/errors" class="underline">
            {{ t('pluginManager.health.seeErrors') }}
          </ULink>
        </li>
      </ul>
    </div>
  </UCard>
</template>
