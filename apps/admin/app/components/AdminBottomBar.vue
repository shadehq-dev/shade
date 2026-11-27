<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

/*
 * The phone's bottom bar (below `sm`): Home, the Inbox with what waits, Content as a sheet of what that section holds,
 * Search and the Menu with everything. Each tab is at least 44 by 44 pixels, above the phone's safe area.
 */
const emit = defineEmits<{ search: [], menu: [] }>()

const { t } = useI18n()
const route = useRoute()
const nav = inject(ADMIN_NAV, null)

const current = computed(() => (nav ? bottomTabOf(route.path, nav.value) : undefined))
const hasInbox = computed(() => !!nav?.value.inbox.length)
const waiting = computed(() => nav?.value.inbox.reduce((sum, source) => sum + source.waiting, 0) ?? 0)
const contentOpen = ref(false)
/** The Content sheet's links, each closing it when chosen, the screen already open too; a group only opens or closes. */
function closing(items: NavigationMenuItem[]): NavigationMenuItem[] {
  return items.map(item => item.children?.length
    ? { ...item, children: closing(item.children) }
    : {
        ...item,
        onSelect: (event: Event) => {
          contentOpen.value = false
          if (typeof item.onSelect === 'function') item.onSelect(event)
        }
      })
}
const content = computed(() => closing(nav?.value.content ?? []))
/** The Content sheet's groups, all open: on a phone there is room to read them, not to open them one by one. */
const contentGroups = computed(() => content.value.filter(item => item.value).map(item => String(item.value)))

const tab = 'flex min-h-14 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium text-muted hover:text-default focus-visible:outline-2 focus-visible:outline-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary'
</script>

<template>
  <nav
    :aria-label="t('app.bottomBar.label')"
    class="fixed inset-x-0 bottom-0 z-40 border-t border-default bg-default pb-[env(safe-area-inset-bottom)] sm:hidden"
    data-testid="bottom-bar"
  >
    <ul class="flex items-stretch px-1">
      <li class="flex flex-1">
        <ULink
          to="/"
          raw
          :class="tab"
          :aria-current="current === 'home' ? 'page' : undefined"
        >
          <UIcon name="i-lucide-house" class="size-5" aria-hidden="true" />
          {{ t('app.nav.home') }}
        </ULink>
      </li>
      <li v-if="hasInbox" class="flex flex-1">
        <ULink
          :to="INBOX_SCREEN"
          :class="tab"
          :aria-current="current === 'inbox' ? 'page' : undefined"
          :aria-label="waiting ? t('app.bottomBar.inboxCount', { count: waiting }) : undefined"
          raw
        >
          <UChip
            :show="waiting > 0"
            :text="waiting > 99 ? '99+' : String(waiting)"
            color="error"
            size="3xl"
          >
            <UIcon name="i-lucide-inbox" class="size-5" aria-hidden="true" />
          </UChip>
          {{ t('app.nav.sections.inbox') }}
        </ULink>
      </li>
      <li v-if="content.length" class="flex flex-1">
        <UDrawer v-model:open="contentOpen" direction="bottom" :title="t('app.nav.sections.content')">
          <button
            type="button"
            :class="tab"
            :aria-current="current === 'content' ? 'page' : undefined"
            aria-haspopup="dialog"
            data-testid="bottom-bar-content"
          >
            <UIcon name="i-lucide-files" class="size-5" aria-hidden="true" />
            {{ t('app.nav.sections.content') }}
          </button>
          <template #body>
            <UNavigationMenu
              :items="content"
              :default-value="contentGroups"
              type="multiple"
              orientation="vertical"
              :ui="{ link: 'min-h-11' }"
              data-testid="bottom-bar-content-nav"
            />
          </template>
        </UDrawer>
      </li>
      <li class="flex flex-1">
        <button
          type="button"
          :class="tab"
          aria-haspopup="dialog"
          data-testid="bottom-bar-search"
          @click="emit('search')"
        >
          <UIcon name="i-lucide-search" class="size-5" aria-hidden="true" />
          {{ t('app.bottomBar.search') }}
        </button>
      </li>
      <li class="flex flex-1">
        <button
          type="button"
          :class="tab"
          aria-haspopup="dialog"
          data-testid="bottom-bar-menu"
          @click="emit('menu')"
        >
          <UIcon name="i-lucide-menu" class="size-5" aria-hidden="true" />
          {{ t('app.nav.menu') }}
        </button>
      </li>
    </ul>
  </nav>
</template>
