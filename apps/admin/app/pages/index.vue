<script setup lang="ts">
import type { PageSummary, Paginated } from '@shadestack/core/schema'

const { t } = useI18n()

useSeoMeta({ title: () => t('app.dashboard.title') })

const can = useCan()
const { user } = useSession()

/**
 * Overview for editors: pages waiting to be published, recently edited pages, quick actions, and the plugins' cards
 * (PluginWidgets, decision 0056). The deploy status is in the sidebar (DeployStatus), on every screen.
 */
const canReadPages = can('collections.pages.read')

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
  const part = hour < 12 ? t('app.dashboard.greeting.morning') : hour < 18 ? t('app.dashboard.greeting.afternoon') : t('app.dashboard.greeting.evening')
  const first = user.value?.name.split(' ')[0]
  return first ? t('app.dashboard.greeting.withName', { greeting: part, name: first }) : part
})

const createOpen = ref(false)

const quickActions = computed(() => [
  { label: t('app.dashboard.actions.newPage'), icon: 'i-lucide-file-plus', onClick: () => { createOpen.value = true }, show: can('collections.pages.create') },
  { label: t('app.dashboard.actions.mediaLibrary'), icon: 'i-lucide-image', to: '/media', show: can('media.read') },
  { label: t('app.dashboard.actions.theme'), icon: 'i-lucide-palette', to: '/theme', show: can('theme.update') }
].filter(action => action.show))
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar :title="t('app.dashboard.title')">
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
            {{ t('app.dashboard.intro') }}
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
            :title="t('app.dashboard.pending.title')"
            :description="pending.total ? t('app.dashboard.pending.description', pending.total) : t('app.dashboard.pending.empty')"
            variant="subtle"
          >
            <ul v-if="pending.items.length" class="flex flex-col divide-y divide-default">
              <li v-for="page in pending.items" :key="page.id">
                <NuxtLink :to="`/pages/${page.id}`" class="flex items-center gap-3 py-2 hover:text-highlighted">
                  <UIcon name="i-lucide-file-pen" class="size-4 shrink-0 text-warning" />
                  <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || t('common.untitled') }}</span>
                  <UBadge :color="page.status === 'published' ? 'warning' : 'neutral'" variant="subtle" :label="page.status === 'published' ? t('app.dashboard.status.changes') : t('app.dashboard.status.draft')" />
                  <span class="shrink-0 text-xs text-muted">{{ timeAgo(page.updatedAt) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <USkeleton v-else-if="pendingStatus === 'pending'" class="h-16 w-full" />
          </UPageCard>

          <UPageCard :title="t('app.dashboard.recent.title')" variant="subtle">
            <ul v-if="recent.items.length" class="flex flex-col divide-y divide-default">
              <li v-for="page in recent.items" :key="page.id">
                <NuxtLink :to="`/pages/${page.id}`" class="flex items-center gap-3 py-2 hover:text-highlighted">
                  <UIcon name="i-lucide-file-text" class="size-4 shrink-0 text-muted" />
                  <span class="min-w-0 flex-1 truncate font-medium">{{ page.title || t('common.untitled') }}</span>
                  <span class="shrink-0 font-mono text-xs text-muted">/{{ page.slug }}</span>
                  <span class="w-20 shrink-0 text-right text-xs text-muted">{{ timeAgo(page.updatedAt) }}</span>
                </NuxtLink>
              </li>
            </ul>
            <USkeleton v-else-if="recentStatus === 'pending'" class="h-16 w-full" />
            <UEmpty
              v-else
              icon="i-lucide-file-text"
              :title="t('app.dashboard.recent.emptyTitle')"
              :description="t('app.dashboard.recent.emptyDescription')"
            />
          </UPageCard>
        </div>

        <!-- The plugins' cards (decision 0056), each on its own: a failing one leaves the rest working. -->
        <PluginWidgets />
      </div>
      <EditorCreatePageModal v-model:open="createOpen" />
    </template>
  </UDashboardPanel>
</template>
