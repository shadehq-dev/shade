<script setup lang="ts">
import type { SiteSettings } from '@shadestack/core/schema'

/*
 * The one top bar of every admin screen (core's and plugins'): the sidebar's collapse button, where the screen is
 * (its section or group, and the screen above it; a back link on a phone), its title, the screen's own actions (the
 * `right` slot), then search, what waits and the site.
 */
defineProps<{
  /** The screen's title, its one `h1`. */
  title: string
}>()

const { t } = useI18n()
const route = useRoute()
const nav = inject(ADMIN_NAV, null)

const place = computed(() => (nav ? placeOf(route.path, nav.value) : {}))
/** The screen above this one, when this is an item of it (a contact, an entry). */
const parent = computed(() => (place.value.screen && place.value.screen.to !== route.path ? place.value.screen : undefined))

const waiting = computed(() => nav?.value.waiting ?? [])
const waitingCount = computed(() => waiting.value.reduce((sum, item) => sum + item.count, 0))

// The site's address, read once for every screen (every role may read it; a custom role that may not shows no link).
const { data: site } = useFetch<Pick<SiteSettings, 'siteUrl'>>('/api/settings/public', { key: 'top-bar-site', headers: BACKGROUND_REQUEST, server: false, lazy: true })
const siteUrl = computed(() => site.value?.siteUrl || undefined)
</script>

<template>
  <UDashboardNavbar :title="title">
    <template #leading>
      <UDashboardSidebarCollapse />
      <UButton
        v-if="parent"
        :to="parent.to"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="sm:hidden"
        :aria-label="t('app.topBar.back', { screen: parent.label })"
        :title="t('app.topBar.back', { screen: parent.label })"
        data-testid="top-bar-back"
      />
      <nav
        v-if="place.place || parent"
        :aria-label="t('app.topBar.breadcrumbs')"
        class="hidden sm:block"
        data-testid="top-bar-breadcrumbs"
      >
        <ol class="flex items-center gap-1 text-sm text-muted">
          <li v-if="place.place" class="flex items-center gap-1">
            <span>{{ place.place }}</span>
            <UIcon name="i-lucide-chevron-right" class="size-4" aria-hidden="true" />
          </li>
          <li v-if="parent" class="flex items-center gap-1">
            <ULink :to="parent.to" class="hover:text-default">
              {{ parent.label }}
            </ULink>
            <UIcon name="i-lucide-chevron-right" class="size-4" aria-hidden="true" />
          </li>
        </ol>
      </nav>
    </template>

    <template #right>
      <slot name="right" />
      <!-- On a phone the menu has search, and the bar keeps its room for the screen's title and actions. -->
      <UDashboardSearchButton
        collapsed
        color="neutral"
        variant="ghost"
        class="hidden sm:inline-flex"
      />
      <UPopover>
        <UButton
          color="neutral"
          variant="ghost"
          square
          :aria-label="waitingCount ? t('app.topBar.waitingCount', { count: waitingCount }) : t('app.topBar.waiting')"
          data-testid="top-bar-waiting"
        >
          <UChip :show="waitingCount > 0" color="error" inset>
            <UIcon name="i-lucide-bell" class="size-5 shrink-0" aria-hidden="true" />
          </UChip>
        </UButton>
        <template #content>
          <div class="w-72 p-2" data-testid="top-bar-waiting-list">
            <p class="px-2 py-1 text-sm font-semibold text-highlighted">
              {{ t('app.topBar.waiting') }}
            </p>
            <ul v-if="waiting.length">
              <li v-for="item in waiting" :key="item.to">
                <ULink :to="item.to" class="flex min-h-11 items-center gap-2 rounded-md px-2 text-default hover:bg-elevated">
                  <UIcon
                    v-if="item.icon"
                    :name="item.icon"
                    class="size-4 text-muted"
                    aria-hidden="true"
                  />
                  <span class="flex-1">{{ item.label }}</span>
                  <UBadge :label="String(item.count)" color="neutral" variant="subtle" />
                </ULink>
              </li>
            </ul>
            <p v-else class="px-2 py-1 text-sm text-muted">
              {{ t('app.topBar.nothingWaits') }}
            </p>
          </div>
        </template>
      </UPopover>
      <UButton
        v-if="siteUrl"
        :to="siteUrl"
        target="_blank"
        icon="i-lucide-external-link"
        color="neutral"
        variant="ghost"
        class="hidden sm:inline-flex"
        :aria-label="t('app.topBar.viewSiteNewTab')"
        data-testid="top-bar-view-site"
      >
        <span class="hidden lg:inline" aria-hidden="true">{{ t('app.topBar.viewSite') }}</span>
      </UButton>
    </template>
  </UDashboardNavbar>
</template>
