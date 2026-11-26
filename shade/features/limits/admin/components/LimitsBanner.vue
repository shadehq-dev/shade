<script setup lang="ts">
import type { UsageOverview } from '../../shared/limits'

/*
 * Usage limits near or at their maximum (decision 0004 point 15.7): a banner on every screen for team members who may read
 * the settings, at 80% and at 100% of any limit, with a link to the Usage card. Asked when the admin opens and every
 * 5 minutes, as often as the worker counts.
 */
const { t } = useI18n()
const can = useCan()
const usage = ref<UsageOverview | null>(null)

async function load() {
  if (!can('settings.read')) return
  // A check that fails (signed out, the API away) shows nothing: this banner is only about the limits.
  usage.value = await $fetch<UsageOverview>('/api/settings/usage').catch(() => null)
}
onMounted(() => void load())
useIntervalFn(() => void load(), 5 * 60_000)

const reached = computed(() => (usage.value?.limits ?? []).filter(limit => limit.level > 0))
const full = computed(() => reached.value.some(limit => limit.level === 100 && limit.limit !== 'api-requests'))
const names = computed(() => reached.value.map(limit => t(`limits.names.${limit.limit}`)).join(', '))
</script>

<template>
  <UAlert
    v-if="reached.length"
    data-testid="limits-banner"
    role="status"
    :color="full ? 'error' : 'warning'"
    variant="subtle"
    icon="i-lucide-gauge"
    :title="full ? t('limits.banner.full') : t('limits.banner.near')"
    :description="t('limits.banner.which', { names })"
    class="fixed right-4 bottom-4 z-40 max-w-md shadow-lg"
  >
    <template #actions>
      <UButton
        to="/settings#usage"
        :label="t('limits.banner.see')"
        color="neutral"
        variant="outline"
        size="sm"
      />
    </template>
  </UAlert>
</template>
