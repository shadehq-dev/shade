<script setup lang="ts">
import type { SearchRebuildStatus } from '../../shared'

/**
 * On the Settings screen, for admins (`settings.update`) while search is on (decision 0008 point 12.4): building the search
 * index again. The button queues a build of every collection (POST /api/search/rebuild, audited); the worker runs it a
 * page at a time, so the card looks again every few seconds and shows how many entries it indexed until it is done.
 */
const { t } = useI18n()
const toast = useToast()

const { data, refresh } = await useFetch<SearchRebuildStatus>('/api/search/rebuild', { default: () => ({ rebuilding: false, indexed: 0 }) })
const asking = ref(false)

async function rebuild() {
  asking.value = true
  try {
    data.value = await $fetch<SearchRebuildStatus>('/api/search/rebuild', { method: 'POST' })
  } catch (error) {
    toast.add({ title: t('search.rebuild.failed'), description: apiErrorMessage(error), color: 'error' })
    await refresh()
  } finally {
    asking.value = false
  }
}

let looking: ReturnType<typeof setInterval> | undefined
watch(() => data.value.rebuilding, (rebuilding, before) => {
  clearInterval(looking)
  if (rebuilding) looking = setInterval(() => void refresh(), 2000)
  else if (before) toast.add({ title: t('search.rebuild.done'), color: 'success' })
}, { immediate: true })
onBeforeUnmount(() => clearInterval(looking))
</script>

<template>
  <UPageCard
    :title="t('search.rebuild.title')"
    :description="t('search.rebuild.description')"
    variant="subtle"
    data-testid="search-rebuild"
  >
    <div class="flex flex-col gap-3 text-sm">
      <p
        v-if="data.rebuilding"
        role="status"
        class="text-muted"
        data-testid="search-rebuild-progress"
      >
        {{ t('search.rebuild.rebuilding') }} {{ t('search.rebuild.indexed', { count: data.indexed }, data.indexed) }}
      </p>
      <UButton
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="outline"
        class="self-start"
        :label="t('search.rebuild.start')"
        :loading="asking || data.rebuilding"
        :disabled="asking || data.rebuilding"
        data-testid="search-rebuild-start"
        @click="rebuild"
      />
    </div>
  </UPageCard>
</template>
