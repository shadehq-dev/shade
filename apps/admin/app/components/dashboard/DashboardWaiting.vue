<script setup lang="ts">
/**
 * Core's module "Waiting for you" (decision 0009 point 22, step D3): what waits in the inbox, as counts with a link each: unread
 * form submissions and what waits for review. Each only for an editor who may open it.
 */
const { t } = useI18n()
const can = useCan()
// Not while an admin has the forms feature switched off (decision 0004 point 20.5): its API answers 404.
const forms = can('collections.forms.read') && !usePluginSwitch().offFeatures.value.includes('forms')
const reviews = can('content.read')
const { data: unread } = await useFetch<{ count: number }>('/api/forms/submissions/unread-count', { key: 'dashboard:unread', immediate: forms })
const { data: review } = await useFetch<{ count: number }>('/api/reviews/count', { key: 'dashboard:reviews', immediate: reviews })
const rows = computed(() => [
  ...(forms ? [{ label: t('app.dashboard.modules.waiting.submissions', { count: unread.value?.count ?? 0 }), count: unread.value?.count ?? 0, to: '/form-submissions', icon: 'i-lucide-inbox' }] : []),
  ...(reviews ? [{ label: t('app.dashboard.modules.waiting.reviews', { count: review.value?.count ?? 0 }), count: review.value?.count ?? 0, to: '/reviews', icon: 'i-lucide-list-checks' }] : [])
])
</script>

<template>
  <ul class="flex flex-col gap-2" data-testid="dashboard-waiting">
    <li v-for="row in rows" :key="row.to">
      <NuxtLink :to="row.to" class="flex items-center gap-2 rounded-md p-2 hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary">
        <UIcon :name="row.icon" class="size-4 text-muted" aria-hidden="true" />
        <span class="flex-1">{{ row.label }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>
