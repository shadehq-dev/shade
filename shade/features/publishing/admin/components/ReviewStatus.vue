<script setup lang="ts">
import type { ReviewRequest } from '../../shared/reviews'

/**
 * The latest review request of a page or entry (decision 0012), for the writer in the editor: waiting for review
 * (with *Withdraw*), approved, or sent back with the reviewer's comment. Nothing when there is none.
 */
const props = defineProps<{ collection: string, id: string }>()

const { t } = useI18n()
const toast = useToast()
const { data: requests, refresh } = await useFetch<ReviewRequest[]>('/api/reviews/for', {
  // ReviewSubmit refreshes this key after a request is submitted.
  key: `reviews:${props.collection}:${props.id}`,
  query: computed(() => ({ collection: props.collection, id: props.id })),
  default: () => []
})
const latest = computed(() => requests.value.find(request => request.status !== 'superseded' && request.status !== 'withdrawn') ?? null)

async function withdraw() {
  if (!latest.value) return
  try {
    await $fetch(`/api/reviews/${latest.value.id}/withdraw`, { method: 'POST' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('publishing.reviews.withdrawFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <UAlert
    v-if="latest?.status === 'pending'"
    color="info"
    variant="subtle"
    icon="i-lucide-hourglass"
    :title="t('publishing.reviews.status.pending')"
    :description="latest.note ?? undefined"
    :actions="[{ label: t('publishing.reviews.withdraw'), color: 'neutral', variant: 'outline', onClick: withdraw }]"
    data-testid="review-status"
  />
  <UAlert
    v-else-if="latest?.status === 'sent-back'"
    color="warning"
    variant="subtle"
    icon="i-lucide-message-square-warning"
    :title="t('publishing.reviews.status.sentBack', { name: latest.reviewedBy?.name ?? '' })"
    :description="latest.comment ?? undefined"
    data-testid="review-status"
  />
  <UAlert
    v-else-if="latest?.status === 'approved'"
    color="success"
    variant="subtle"
    icon="i-lucide-check"
    :title="t('publishing.reviews.status.approved', { name: latest.reviewedBy?.name ?? '' })"
    :description="latest.comment ?? undefined"
    data-testid="review-status"
  />
</template>
