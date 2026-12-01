<script setup lang="ts">
import type { Action, PluginInfo, UntrustedPluginPageLink } from '@shadestack/core/schema'
import { nav as coreEntries } from '#build/shade-feature-nav.mjs'
import { inbox as coreInbox } from '#build/shade-feature-inbox.mjs'
import { StorageSerializers } from '@vueuse/core'

const open = ref(false)
const can = useCan()
const { t, te, locale } = useI18n()
// Which plugins are on decides which plugin entries and collections appear.
await usePluginSwitch().load().catch(() => null)

const route = useRoute()
/** The plugin whose page this is (`meta.plugin`, set for every plugin page), or null on the admin's own screens. */
const pagePlugin = computed(() => typeof route.meta.plugin === 'string' ? route.meta.plugin : null)
const managesTeam = useManagesTeam()

/** Admin pages of untrusted plugins that are on (decision 0011), in the settings area's Plugins group; admins only. */
const pluginPages = ref<UntrustedPluginPageLink[]>([])
/** The plugins with settings of their own, each a page in the settings area's Plugins group; admins only. */
const configurable = ref<PluginInfo[]>([])
async function loadPluginPlaces() {
  if (!can('plugins.manage')) return
  const [pages, catalog] = await Promise.all([
    $fetch<UntrustedPluginPageLink[]>('/api/plugins/untrusted/pages').catch(() => []),
    $fetch<PluginInfo[]>('/api/plugins/catalog').catch(() => [])
  ])
  pluginPages.value = pages
  configurable.value = catalog
}
onMounted(() => void loadPluginPlaces())
// Read again when they can have changed (review API 7): a plugin switched on or off, installed or removed here (the
// switch is read again then), or elsewhere while this window was in the background.
watch(() => usePluginSwitch().enabled.value?.join(','), () => void loadPluginPlaces())
useEventListener(window, 'focus', () => void loadPluginPlaces())

// Plugin entries, declared in each plugin's manifest (server packages' and development plugins', usePluginContributions).
const { sidebar: pluginSidebar } = usePluginContributions()
const { settings: settingsSections } = usePluginParts()
const pluginTitle = usePluginTitle()
/** Counts of new items next to core's entries and the plugins' own. */
const badges = ref<Record<string, number>>({})
/** What waits in each source of the Inbox (decision 0012 point 12), by its key: the Inbox row's total and the bell. */
const inboxSources = useInboxSources(coreInbox)
const inboxCounts = ref<Record<string, number>>({})

/*
 * The navigation (buildAdminNav): work, the main sidebar with what editors use every day; settings, running the
 * instance, with a menu of its own and "Back to work" at its top; search over both. The foot, pinned under both, holds
 * the Trash, the Settings link that opens the settings area, and the account menu.
 */
const nav = computed(() => buildAdminNav({
  core: coreEntries,
  offFeatures: usePluginSwitch().offFeatures.value,
  collectionGroups: useCollections().groups,
  pluginSidebar: pluginSidebar.value,
  catalog: configurable.value,
  settingsSectionPlugins: settingsSections.value.map(section => section.plugin),
  pluginPages: pluginPages.value,
  badges: badges.value,
  inboxSources: inboxSources.value,
  inboxCounts: inboxCounts.value,
  can,
  managesTeam: managesTeam.value,
  texts: { t, has: te },
  locale: locale.value,
  pluginTitle,
  onSelect: () => {
    open.value = false
  }
}))
provide(ADMIN_NAV, nav)
const workLinks = computed(() => nav.value.work)
const settingsLinks = computed(() => nav.value.settingsMenu)
const footLinks = computed(() => nav.value.foot)
/** On a phone the top bar has no room for the site link, so the menu's foot has it. */
const siteUrl = useSiteLink()
/** What is typed in search, and what the search sources found for it (usePaletteSearch), before the screens. */
const searchTerm = ref('')
/** Whether search is open: Ctrl+K, the search buttons, or the phone's bottom bar. */
const searchOpen = ref(false)
const found = usePaletteSearch(searchTerm)
const groups = computed(() => [...found.groups.value, ...nav.value.search])
/** Search finds screens by their name, the line beside it, and their keywords, which are not shown. */
const searchFuse = { fuseOptions: { keys: ['label', 'suffix', 'keywords'] } }
/** The rail the sidebar collapses to: 76 px, in rem as the dashboard group's unit. */
const RAIL_WIDTH = 4.75
const collapseLabel = (collapsed: boolean) => t(collapsed ? 'app.nav.expandSidebar' : 'app.nav.collapseSidebar')
/** On a phone the menu's rows are at least 44 pixels high, an easy target for a thumb. */
const PHONE_ROWS = { link: 'max-sm:min-h-11' }
/**
 * The sidebar sits on the ground from `lg` up (the phone's menu is a white panel): the current section is a white pill
 * with a faint shadow, and a row under the pointer is a soft tint instead of the card colour.
 */
const PILL = 'lg:before:bg-white lg:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)] lg:hover:before:bg-white lg:dark:before:bg-accented lg:dark:hover:before:bg-accented'
const SIDEBAR_ROWS = {
  link: [
    PHONE_ROWS.link,
    'lg:aria-[current=page]:before:bg-white lg:aria-[current=page]:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)] lg:dark:aria-[current=page]:before:bg-accented',
    // The tint is smaller in dark, so a row under the pointer differs from the current one.
    'lg:not-aria-[current=page]:hover:before:bg-black/5 lg:dark:not-aria-[current=page]:hover:before:bg-white/[0.03]'
  ].join(' ')
}
/** The buttons on the ground (collapse, search): the same tint under the pointer as the rows, as the card colour is the ground's own in dark. */
const SIDEBAR_BUTTON = 'lg:hover:bg-black/5 lg:active:bg-black/5 lg:dark:hover:bg-white/[0.03] lg:dark:active:bg-white/[0.03]'
/** Whether this screen is in the settings area: one of its entries' screens (or under one), else work. */
const inSettings = computed(() => inSettingsArea(route.path, nav.value.settingsGroups))

// Keyboard shortcuts: `g` then a letter jumps to a screen (the dashboard, and the entries that name one); `?` lists them
// (never while typing in a field).
const router = useRouter()
const shortcutsOpen = useState('keyboard-shortcuts', () => false)
const shortcutScreens = computed(() => nav.value.core.filter(entry => entry.shortcut && (!entry.requires || can(entry.requires as Action) || (entry.orManagesTeam && managesTeam.value))).map(entry => ({ label: t(entry.label), shortcut: entry.shortcut! })))
defineShortcuts(Object.fromEntries([
  ['g-h', () => router.push('/')],
  ...nav.value.core.filter(entry => entry.shortcut).map(entry => [entry.shortcut!, () => router.push(entry.to)]),
  ['?', () => {
    shortcutsOpen.value = true
  }]
]))

/** The entries with a count this team member may see. */
const counted = () => [...nav.value.core, ...pluginSidebar.value].filter(entry => entry.badge && (!entry.requires || can(entry.requires as Action)))
const countOf = (url: string) => $fetch<{ count: number }>(url, { headers: BACKGROUND_REQUEST }).then(body => body.count, () => 0)
async function loadBadges() {
  const entries = counted()
  const sources = nav.value.inbox
  const [counts, waiting] = await Promise.all([Promise.all(entries.map(entry => countOf(entry.badge!))), Promise.all(sources.map(source => countOf(source.count)))])
  badges.value = Object.fromEntries(entries.map((entry, index) => [entry.to, counts[index]!]))
  inboxCounts.value = Object.fromEntries(sources.map((source, index) => [source.key, waiting[index]!]))
}
onMounted(() => void loadBadges())
// A source that shows only once the plugins are read, or a plugin switched on.
watch(() => nav.value.inbox.map(source => source.key).join(','), () => void loadBadges())
// Read again when they can have changed (review API 7): on entering or leaving a counted screen (reading there lowers
// its count; the Inbox and each source's own screen), when the window gets focus, and every minute for what arrives
// meanwhile; not on every navigation.
const isCounted = (path: string | undefined) => !!path && (path.startsWith(INBOX_SCREEN)
  || [...nav.value.core, ...pluginSidebar.value].some(entry => entry.badge && path.startsWith(entry.to))
  || nav.value.inbox.some(source => path.startsWith(source.to)))
watch(() => route.path, (to, from) => {
  if (isCounted(to) || isCounted(from)) void loadBadges()
})
useEventListener(window, 'focus', () => void loadBadges())
useIntervalFn(() => void loadBadges(), 60_000)
/** The skip link: focus to the screen's content, without the hash in the address (screens use it for their own places). */
const main = useTemplateRef<HTMLElement>('main')
function skipToContent() {
  main.value?.focus()
}
/**
 * After moving to another screen, its title for screen readers (WCAG 4.1.3): read out from a polite live region, with
 * focus left where it is, since some screens move it to a field themselves (Dimitri, 14 November 2026). The new screen
 * sets its title as it renders, so it is read a moment later; a place on the same screen (`#retention`) says nothing.
 */
const announcement = ref('')
let announcing: ReturnType<typeof setTimeout> | undefined
watch(() => route.path, () => {
  clearTimeout(announcing)
  announcing = setTimeout(() => {
    announcement.value = document.title.replace(/ · SHADE$/, '')
  }, 500)
})
onBeforeUnmount(() => clearTimeout(announcing))

/**
 * In the rail the work menu is made again on every screen (so a group's popover closes), which would drop the focus
 * a team member had on the link they followed by keyboard. If focus was in the menu or its popover when the screen changed and it
 * has fallen to the page since, it goes to the menu's current item (a group's icon, for a link in its popover); a screen
 * that moved focus itself keeps it.
 */
let focusWasInMenu = false
const stopFocusGuard = router.beforeEach(() => {
  const active = document.activeElement
  const collapsed = document.getElementById('dashboard-sidebar-default')?.getAttribute('data-collapsed') === 'true'
  // Only the rail's own menu and its popover (the one with the group's child list), not the top bar's or a row's.
  focusWasInMenu = collapsed && !!(active?.closest('[data-testid="work-nav"]') || active?.closest('[data-reka-popper-content-wrapper]')?.querySelector('[data-slot="childList"]'))
})
onBeforeUnmount(stopFocusGuard)
watch(() => route.path, async () => {
  if (!focusWasInMenu) return
  focusWasInMenu = false
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  document.querySelector<HTMLElement>('[data-testid="work-nav"] [aria-current="page"], [data-testid="work-nav"] [aria-current="true"]')?.focus()
})

/**
 * Which collection and plugin groups are open (frontend plan step 6): remembered per browser once someone opens or
 * closes one; until then all are open. The group of the current screen opens too, without that being remembered.
 */
const storedGroups = useLocalStorage<string[] | null>('shade:sidebar-open', null, { serializer: StorageSerializers.object })
/** Groups holding the current screen, opened for it; closing one by hand takes it out. */
const currentGroups = ref<string[]>([])
/** In the rail a group is one icon: the one holding the current screen shows the pill, as the current section does when open. */
const railLinks = computed(() => workLinks.value.map(item => item.value && currentGroups.value.includes(String(item.value)) ? { ...item, 'active': true, 'aria-current': 'true', 'ui': { link: PILL } } : item))
watch([() => route.path, workLinks], () => {
  currentGroups.value = workLinks.value
    .filter(item => item.value && item.children?.some(child => child.to && route.path.startsWith(String(child.to))))
    .map(item => String(item.value))
}, { immediate: true })
const openGroups = computed<string[]>({
  get: () => [...new Set([...(storedGroups.value ?? workLinks.value.filter(item => item.value).map(item => String(item.value))), ...currentGroups.value])],
  set: (value) => {
    currentGroups.value = currentGroups.value.filter(group => value.includes(group))
    storedGroups.value = value
  }
})
</script>

<template>
  <!-- The window is the ground; the screen's content (the `main` below) is one sheet on it. On a phone there is no ground:
       the sheet fills the screen. -->
  <UDashboardGroup unit="rem" class="bg-default lg:bg-(--shade-ground)">
    <!-- First on every screen: the keyboard past the sidebar, to the content (WCAG 2.4.1). Shown when it has focus. -->
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-default focus:px-3 focus:py-2 focus:text-sm focus:ring-2 focus:ring-primary"
      @click.prevent="skipToContent"
    >{{ t('app.skipToContent') }}</a>
    <!-- The new screen's title, for screen readers; no status role, which screens use for their own messages. -->
    <p
      id="screen-announcer"
      class="sr-only"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ announcement }}
    </p>
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      :menu="{ title: t('app.nav.menu') }"
      :collapsed-size="RAIL_WIDTH"
      :ui="{ root: 'border-e-0' }"
    >
      <template #header="{ collapsed }">
        <div class="flex items-center px-2.5 py-2">
          <UColorModeImage
            v-if="collapsed"
            light="/brand/shade-mark-ink.svg"
            dark="/brand/shade-mark-white.svg"
            alt="SHADE"
            class="size-6 shrink-0"
          />
          <UColorModeImage
            v-else
            light="/brand/shade-logo-ink.svg"
            dark="/brand/shade-logo-white.svg"
            alt="SHADE"
            class="h-5 w-auto shrink-0"
          />
        </div>
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton
          :collapsed="collapsed"
          tooltip
          class="bg-transparent ring-default max-sm:min-h-11"
          :class="[SIDEBAR_BUTTON, collapsed && 'w-full justify-center']"
        />

        <nav v-if="inSettings" :aria-label="t('app.nav.settingsArea')" data-testid="settings-nav">
          <UNavigationMenu
            :collapsed="collapsed"
            :items="settingsLinks"
            orientation="vertical"
            tooltip
            :ui="SIDEBAR_ROWS"
          />
        </nav>
        <template v-else>
          <UNavigationMenu
            :key="collapsed ? route.path : 'open'"
            v-model="openGroups"
            :collapsed="collapsed"
            :items="collapsed ? railLinks : workLinks"
            orientation="vertical"
            tooltip
            :popover="{ mode: 'click' }"
            :ui="SIDEBAR_ROWS"
            data-testid="work-nav"
          />
        </template>
      </template>

      <!-- Pinned, never scrolled away with the sections above: the Trash, Settings and the account. -->
      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-1">
          <!-- The sidebar becomes a rail of icons (remembered per browser by the dashboard group); on a phone the menu has no rail. -->
          <UTooltip :text="collapseLabel(collapsed)" :disabled="!collapsed">
            <UDashboardSidebarCollapse
              :label="collapsed ? undefined : collapseLabel(collapsed)"
              :aria-label="collapseLabel(collapsed)"
              block
              :class="[SIDEBAR_BUTTON, collapsed ? '' : 'justify-start']"
              data-testid="sidebar-collapse"
            />
          </UTooltip>
          <UNavigationMenu
            v-if="footLinks.length"
            :collapsed="collapsed"
            :items="footLinks"
            orientation="vertical"
            tooltip
            :ui="SIDEBAR_ROWS"
            data-testid="sidebar-foot"
          />
          <UButton
            v-if="siteUrl"
            :to="siteUrl"
            target="_blank"
            rel="noopener noreferrer"
            icon="i-lucide-external-link"
            :label="t('app.topBar.viewSite')"
            :aria-label="t('app.topBar.viewSiteNewTab')"
            color="neutral"
            variant="ghost"
            block
            class="min-h-11 justify-start sm:hidden"
            data-testid="sidebar-view-site"
          />
          <TeamMemberMenu :collapsed="collapsed" />
        </div>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch
      v-model:open="searchOpen"
      v-model:search-term="searchTerm"
      :groups="groups"
      :fuse="searchFuse"
      :loading="found.loading.value"
    />
    <KeyboardShortcuts v-model:open="shortcutsOpen" :screens="shortcutScreens" />

    <!-- No worker container answers (decision 0004 point 3): said on every screen. -->
    <BackgroundWorkAlert />
    <!-- Maintenance mode is on (decision 0004 point 14): said to admins on every screen, with the switch. -->
    <MaintenanceBanner />
    <!-- The session ended while a screen was open (review P3): said with the draft kept. -->
    <SessionEndedBanner />
    <!-- A usage limit at 80% or 100% (decision 0004 point 15): said to those who may read the settings. -->
    <LimitsBanner />

    <!-- The screen's content: the page's main landmark, where the skip link goes. On a phone it ends above the bottom bar, a
         plugin's page as much as core's. -->
    <main
      id="main"
      ref="main"
      tabindex="-1"
      class="flex min-w-0 flex-1 overflow-hidden bg-default focus:outline-none max-sm:pb-[calc(3.5rem+1px+env(safe-area-inset-bottom))] lg:my-2.5 lg:me-2.5 lg:rounded-[18px] lg:border lg:border-default lg:shadow-[0_1px_3px_rgb(0_0_0/0.06)]"
    >
      <!-- A plugin's page is the plugin's own markup (decision 0012): its package's stylesheet applies there only. -->
      <PluginScope :plugin="pagePlugin">
        <slot />
      </PluginScope>
    </main>
    <!-- On a phone: Home, the Inbox, Content, Search and the menu, under the thumb. -->
    <AdminBottomBar @search="searchOpen = true" @menu="open = true" />
  </UDashboardGroup>
</template>
