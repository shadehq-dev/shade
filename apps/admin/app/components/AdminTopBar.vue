<script setup lang="ts">
import type { AdminScreen } from '~/utils/build-admin-nav'

/*
 * The one top bar of every admin screen (core's and plugins'): the sidebar's collapse button, where the screen is
 * (its section or group, and the screen above it; a back link on a phone), its title, the screen's own actions (the
 * `right` slot), then search, what waits and the site.
 */
const props = defineProps<{
  /** The screen's title, its one `h1`. */
  title: string
  /**
   * The screen above this one, when its address doesn't say it (an import of a collection, one tab's item); `null`
   * for none (a tab beside its siblings). Left out, it is the sidebar or settings link this address is under.
   */
  parent?: AdminScreen | null
  /** Classes for the bar's title, added to its own (a screen that sizes its title, like the entry editor). */
  ui?: { title?: string }
}>()

const { t } = useI18n()
const route = useRoute()
const nav = inject(ADMIN_NAV, null)

const bar = computed(() => (nav ? topBarOf(route.path, nav.value, props.parent) : {}))
const place = computed(() => bar.value.place)
const above = computed(() => bar.value.parent)

/** The bell's list: open until something in it is chosen. */
const waitingOpen = ref(false)
const waitingHeading = useId()
// Below the bell, at its end, and named by its heading.
const waitingContent = { 'side': 'bottom', 'align': 'end', 'aria-labelledby': waitingHeading } as const
const waiting = computed(() => nav?.value.waiting ?? [])
/** Whether this team member has an Inbox at all: a source they may see. */
const hasInbox = computed(() => !!nav?.value.inbox.length)
const waitingCount = computed(() => waiting.value.reduce((sum, item) => sum + item.count, 0))

const siteUrl = useSiteLink()
const PHONE_TARGETS = 'max-sm:[&_:is(button,a)]:min-h-11 max-sm:[&_:is(button,a)]:min-w-11 max-sm:[&_:is(button,a)]:justify-center'
</script>

<template>
  <!-- On a phone every button here is at least 44 by 44 pixels, the screen's own actions too. -->
  <UDashboardNavbar :title="title" :ui="{ ...ui, left: PHONE_TARGETS, right: PHONE_TARGETS }" data-testid="top-bar">
    <template #leading>
      <UDashboardSidebarCollapse />
      <UButton
        v-if="above"
        :to="above.to"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="sm:hidden"
        :aria-label="t('app.topBar.back', { screen: above.label })"
        :title="t('app.topBar.back', { screen: above.label })"
        data-testid="top-bar-back"
      />
      <nav
        v-if="place || above"
        :aria-label="t('app.topBar.breadcrumbs')"
        class="hidden sm:block"
        data-testid="top-bar-breadcrumbs"
      >
        <ol class="flex items-center gap-1 text-sm text-muted">
          <li v-if="place" class="flex items-center gap-1">
            <span>{{ place }}</span>
            <UIcon name="i-lucide-chevron-right" class="size-4" aria-hidden="true" />
          </li>
          <li v-if="above" class="flex items-center gap-1">
            <ULink :to="above.to" class="hover:text-default">
              {{ above.label }}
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
      <UPopover v-model:open="waitingOpen" :content="waitingContent">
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
            <p :id="waitingHeading" class="px-2 py-1 text-sm font-semibold text-highlighted">
              {{ t('app.topBar.waiting') }}
            </p>
            <ul v-if="waiting.length">
              <li v-for="item in waiting" :key="item.to">
                <ULink :to="item.to" class="flex min-h-11 items-center gap-2 rounded-md px-2 text-default hover:bg-elevated" @click="waitingOpen = false">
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
            <ULink
              v-if="hasInbox"
              :to="INBOX_SCREEN"
              class="mt-1 flex min-h-11 items-center gap-2 rounded-md border-t border-default px-2 text-sm text-default hover:bg-elevated"
              data-testid="top-bar-open-inbox"
              @click="waitingOpen = false"
            >
              <UIcon name="i-lucide-inbox" class="size-4 text-muted" aria-hidden="true" />
              {{ t('app.topBar.openInbox') }}
            </ULink>
          </div>
        </template>
      </UPopover>
      <UButton
        v-if="siteUrl"
        :to="siteUrl"
        target="_blank"
        rel="noopener noreferrer"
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
