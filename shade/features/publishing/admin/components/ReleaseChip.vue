<script setup lang="ts">
import type { ReleaseMembership } from '../../shared/releases'

/**
 * The open release a page or entry is in, as a link to it, beside the publish bar (UI review 5d); nothing when it is in
 * none. It shares `ReleaseAdd`'s request (the same key), so adding or removing there shows here at once.
 */
const props = defineProps<{ collection: string, id: string }>()
const { t } = useI18n()
const { data: membership } = await useFetch<ReleaseMembership | null>('/api/releases/for', {
  key: `releases:${props.collection}:${props.id}`,
  query: computed(() => ({ collection: props.collection, id: props.id })),
  default: () => null
})
</script>

<template>
  <UButton
    v-if="membership"
    :to="`/releases/${membership.release.id}`"
    icon="i-lucide-package"
    color="info"
    variant="soft"
    size="sm"
    :label="t('publishing.releases.inRelease', { name: membership.release.name })"
    data-testid="release-chip"
  />
</template>
