<script setup lang="ts">
import type { LimitUsage, UsageOverview } from '../../shared/limits'

/**
 * Settings card: what this instance uses of the limits whoever runs the server set (decision 0004 point 15.9). Each limit
 * as used, its maximum and a bar, or "No limit". No button: the limits are in the server's environment, not here.
 * For team members who may read the settings.
 */
const { t, n } = useI18n()
const { data } = await useFetch<UsageOverview | null>('/api/settings/usage', { default: () => null })

const bytes = (value: number) => (value >= 1024 ** 3 ? `${n(value / 1024 ** 3, { maximumFractionDigits: 1 })} GB` : `${n(value / 1024 ** 2, { maximumFractionDigits: 1 })} MB`)
const amount = (usage: LimitUsage, value: number) => (usage.limit === 'storage' || usage.limit === 'database' ? bytes(value) : n(value))
const percent = (usage: LimitUsage) => (usage.max ? Math.min(100, Math.round((usage.used / usage.max) * 100)) : 0)
const color = (usage: LimitUsage) => (usage.level === 100 ? 'error' : usage.level === 80 ? 'warning' : 'primary')
</script>

<template>
  <UPageCard
    v-if="data"
    :title="t('limits.title')"
    :description="t('limits.description')"
    variant="subtle"
    data-testid="usage-card"
  >
    <ul class="flex flex-col gap-4">
      <li
        v-for="usage in data.limits"
        :key="usage.limit"
        class="flex flex-col gap-1"
        :data-testid="`usage-${usage.limit}`"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span class="font-medium text-highlighted">{{ t(`limits.names.${usage.limit}`) }}</span>
          <span v-if="usage.max !== null" :class="usage.level ? 'text-highlighted' : 'text-muted'">
            {{ t('limits.usedOf', { used: amount(usage, usage.used), max: amount(usage, usage.max) }) }}
          </span>
          <span v-else class="text-muted">{{ t('limits.noLimit', { used: amount(usage, usage.used) }) }}</span>
        </div>
        <UProgress
          v-if="usage.max !== null"
          :model-value="percent(usage)"
          :color="color(usage)"
          size="sm"
          :aria-label="t('limits.barLabel', { limit: t(`limits.names.${usage.limit}`), percent: percent(usage) })"
        />
        <p v-if="usage.level === 100 && usage.limit !== 'api-requests'" class="text-xs text-error">
          {{ t('limits.reached') }}
        </p>
        <p v-else-if="usage.level === 100" class="text-xs text-warning">
          {{ t('limits.requestsOver') }}
        </p>
      </li>
    </ul>
    <p class="mt-4 text-xs text-muted">
      {{ t('limits.setBy') }}
      <template v-if="data.takenAt">
        {{ t('limits.takenAt', { when: formatDate(data.takenAt) }) }}
      </template>
    </p>
  </UPageCard>
</template>
