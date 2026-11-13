<script setup lang="ts">
import type { ReviewQueue } from '@shadestack/core/schema'

/**
 * Core's module "Waiting for review" (decision 0009 point 22, step D3): the first five requests in the review queue, each with
 * who sent it and when, linked to the queue; or that nothing waits.
 */
const { t } = useI18n()
const { data, error } = await useFetch<ReviewQueue>('/api/reviews', { key: 'dashboard:review-queue' })
const waiting = computed(() => (data.value?.requests ?? []).filter(request => request.status === 'pending').slice(0, 5))
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="dashboard-reviews">
    <p v-if="error" class="text-sm text-muted">
      {{ t('app.dashboard.modules.reviews.failed') }}
    </p>
    <p v-else-if="!waiting.length" class="text-sm text-muted">
      {{ t('app.dashboard.modules.reviews.none') }}
    </p>
    <ul v-else class="flex flex-col gap-1">
      <li v-for="request in waiting" :key="request.id" class="flex flex-wrap items-baseline gap-x-2">
        <span class="font-medium text-highlighted">{{ request.title }}</span>
        <span class="text-sm text-muted">
          {{ request.submittedBy?.name ?? t('app.dashboard.modules.reviews.someone') }} ·
          <RelativeTime :value="request.createdAt" />
        </span>
      </li>
    </ul>
    <div>
      <UButton
        to="/reviews"
        color="neutral"
        variant="link"
        class="px-0"
        :label="t('app.dashboard.modules.reviews.open')"
        trailing-icon="i-lucide-arrow-right"
      />
    </div>
  </div>
</template>
