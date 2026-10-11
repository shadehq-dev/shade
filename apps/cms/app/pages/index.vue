<script setup lang="ts">
import type { PageSummary, Paginated } from '@shadecms/shade/schema'

useSeoMeta({ title: 'Dashboard' })

const can = useCan()
const { user } = useSession()

/**
 * Overview for editors: pages waiting to be published, recently edited pages, quick actions.
 * Deploy status joins once the deploy log API exists (phase 04).
 */
const canReadPages = can('pages.read')

const { data: pending, status: pendingStatus } = useFetch<Paginated<PageSummary>>('/api/pages', {
  key: 'dashboard:pending',
  query: { hasUnpublishedChanges: 'true', sort: 'updatedAt', order: 'desc', perPage: 5 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 5 }),
  immediate: canReadPages
})
const { data: recent, status: recentStatus } = useFetch<Paginated<PageSummary>>('/api/pages', {
  key: 'dashboard:recent',
  query: { sort: 'updatedAt', order: 'desc', perPage: 8 },
  default: () => ({ items: [], total: 0, page: 1, perPage: 8 }),
  immediate: canReadPages
})

const greeting = computed(() => {
  const hour = new Date().getHours()
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const first = user.value?.name.split(' ')[0]
  return first ? `${part}, ${first}` : part
})

const createOpen = ref(false)

const quickActions = computed(() => [
  { label: 'New page', icon: 'i-lucide-file-plus', onClick: () => { createOpen.value = true }, show: can('pages.create') },
  { label: 'Media library', icon: 'i-lucide-image', to: '/media', show: can('media.read') },
  { label: 'Theme', icon: 'i-lucide-palette', to: '/theme', show: can('theme.update') }
].filter(action => action.show))
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar title="Dashboard">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 class="text-xl font-semibold text-highlighted">
            {{ greeting }}
          </h1>
          <p class="text-sm text-muted">
            Here is what is happening on the site.
          </p>
        </div>

        <div v-if="quickActions.length" class="flex flex-wrap gap-2">
          <UButton
            v-for="action in quickActions"
            :key="action.label"
            :label="action.label"
            :icon="action.icon"
            :to="action.to"
            color="neutral"
            variant="outline"
            @click="action.onClick?.()"
          />
        </div>

        <div v-if="canReadPages" class="grid gap-6 lg:grid-cols-2">
          <UPageCard
            title="Waiting to be published"
            :description="pending.total ? `${pending.total} page${pending.total === 1 ? '' : 's'} with changes that are not live yet.` : 'Everything that was edited is live.'"
            variant="subtle"
          >
            <ul v-if="pending.items.length" class="flex flex-col divide-y divide-default">
              <li v-for="page in pending.items" :key="page.id">
                <NuxtLink :to="`/pages/${page.id}`" class="flex items-center gap-3 py-2 hover:text-highlighted">
                  <UIcon name="i-lucide-file-pen" class="size-4 shrink-0 text-warning" />
                  <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || 'Untitled' }}</span>
                  <UBadge :color="page.status === 'published' ? 'warning' : 'neutral'" variant="subtle" :label="page.status === 'published' ? 'Changes' : 'Draft'" />
                  <span class="shrink-0 text-xs text-muted">{{ timeAgo(page.updatedAt) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <USkeleton v-else-if="pendingStatus === 'pending'" class="h-16 w-full" />
          </UPageCard>

          <UPageCard title="Recently edited" variant="subtle">
            <ul v-if="recent.items.length" class="flex flex-col divide-y divide-default">
              <li v-for="page in recent.items" :key="page.id">
                <NuxtLink :to="`/pages/${page.id}`" class="flex items-center gap-3 py-2 hover:text-highlighted">
                  <UIcon name="i-lucide-file-text" class="size-4 shrink-0 text-muted" />
                  <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || 'Untitled' }}</span>
                  <span class="shrink-0 font-mono text-xs text-muted">/{{ page.slug }}</span>
                  <span class="w-20 shrink-0 text-right text-xs text-muted">{{ timeAgo(page.updatedAt) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <USkeleton v-else-if="recentStatus === 'pending'" class="h-16 w-full" />
            <UEmpty
              v-else
              icon="i-lucide-file-text"
              title="No pages yet"
              description="Create the first page to get started."
            />
          </UPageCard>
        </div>
      </div>
      <EditorCreatePageModal v-model:open="createOpen" />
    </template>
  </UDashboardPanel>
</template>
