<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'
import type { Action, InstalledModuleInfo, UntrustedModulePageLink } from '@shadestack/core/schema'
import { nav as coreEntries } from '#build/shade-feature-nav.mjs'
import { inbox as coreInbox } from '#build/shade-feature-inbox.mjs'

const open = ref(false)
const can = useCan()
const { t, te, locale } = useI18n()
// Which modules are on decides which module entries and collections appear.
await useInstalledModuleSwitch().load().catch(() => null)

// The theme (own, else the team's, else the preset) as variables and data attributes on the page: no rebuild.
const appearance = useAppearance()
await appearance.load().catch(() => null)
const pins = usePinnedPages()
await pins.load().catch(() => null)
const themeAttribute = (name: string) => computed(() => appearance.properties.value?.attributes[name])

// The sidebar's state: the member's own choice (kept per browser and member, set only by collapsing or expanding it,
// as the colour mode's is) else the theme's (Rail collapses it). The dashboard group does not keep a copy of its own
// (`persistent` off): a cookie from an earlier theme or another member would otherwise decide the start.
const { teamMember } = useSession()
const sidebarChoiceKey = `shade:sidebar-chosen:${teamMember.value?.id ?? ''}`
const sidebarChoice = (() => {
  try {
    return localStorage.getItem(sidebarChoiceKey)
  } catch {
    return null
  }
})()
const railed = ref(sidebarChoice ? sidebarChoice === 'collapsed' : appearance.properties.value?.attributes['data-sidebar'] === 'rail')
let sidebarAppliedState = railed.value
watch(railed, (collapsed) => {
  // The start state is not a choice; anything after it is the member's doing.
  if (collapsed === sidebarAppliedState) return
  sidebarAppliedState = collapsed
  try {
    localStorage.setItem(sidebarChoiceKey, collapsed ? 'collapsed' : 'expanded')
  } catch {
    // Storage is blocked: the theme's choice applies at the next start.
  }
})
// The width the member dragged the sidebar to, kept like the collapse choice (the group's own copy is off). Read when a
// drag ends: the sidebar draws its width as `--width`, in rem.
const SIDEBAR_SIZE = 15
const sidebarSizeKey = `shade:sidebar-size:${teamMember.value?.id ?? ''}`
const sidebarSize = (() => {
  try {
    const stored = Number.parseFloat(localStorage.getItem(sidebarSizeKey) ?? '')
    return Number.isFinite(stored) ? stored : SIDEBAR_SIZE
  } catch {
    return SIDEBAR_SIZE
  }
})()
let sidebarSizeSaved = sidebarSize
function rememberSidebarSize() {
  const sidebar = document.getElementById('dashboard-sidebar-default')
  if (!sidebar || sidebar.getAttribute('data-collapsed') === 'true') return
  const size = Number.parseFloat(sidebar.style.getPropertyValue('--width'))
  if (!Number.isFinite(size) || size === sidebarSizeSaved) return
  sidebarSizeSaved = size
  try {
    localStorage.setItem(sidebarSizeKey, String(size))
  } catch {
    // Storage is blocked: the default width applies at the next start.
  }
}
useEventListener(window, 'mouseup', rememberSidebarSize)
useEventListener(window, 'touchend', rememberSidebarSize)
useHead({
  htmlAttrs: {
    'data-density': themeAttribute('data-density'),
    'data-labels': themeAttribute('data-labels'),
    'data-sidebar': themeAttribute('data-sidebar'),
    'data-active-section': themeAttribute('data-active-section'),
    'data-cards': themeAttribute('data-cards'),
    'style': computed(() => Object.entries(appearance.properties.value?.variables ?? {}).map(([name, value]) => `${name}:${value}`).join(';') || undefined)
  }
})

const route = useRoute()
/** The module whose page this is (`meta.plugin`, set for every module page), or null on the admin's own screens. */
const pageModule = computed(() => typeof route.meta.plugin === 'string' ? route.meta.plugin : null)
const managesTeam = useManagesTeam()

/** Admin pages of untrusted modules that are on (decision 0011), in the settings area's Modules group; admins only. */
const modulePages = ref<UntrustedModulePageLink[]>([])
/** The modules with settings of their own, each a page in the settings area's Modules group; admins only. */
const configurable = ref<InstalledModuleInfo[]>([])
async function loadModulePlaces() {
  if (!can('packages.manage')) return
  const [pages, catalog] = await Promise.all([
    $fetch<UntrustedModulePageLink[]>('/api/packages/untrusted/pages').catch(() => []),
    $fetch<InstalledModuleInfo[]>('/api/packages/catalog').catch(() => [])
  ])
  modulePages.value = pages
  configurable.value = catalog
}
onMounted(() => void loadModulePlaces())
// Read again when they can have changed (review API 7): a module switched on or off, installed or removed here (the
// switch is read again then), or elsewhere while this window was in the background.
watch(() => useInstalledModuleSwitch().enabled.value?.join(','), () => void loadModulePlaces())
useEventListener(window, 'focus', () => void loadModulePlaces())

// Module entries, declared in each module's manifest (server packages' and development modules', useModuleContributions).
const { sidebar: moduleSidebar } = useModuleContributions()
const { settings: settingsSections } = useModuleParts()
const moduleTitle = useModuleTitle()
/** Counts of new items next to core's entries and the modules' own. */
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
  offModules: useInstalledModuleSwitch().offModules.value,
  collectionGroups: useCollections().groups,
  moduleSidebar: moduleSidebar.value,
  catalog: configurable.value,
  settingsSectionModules: settingsSections.value.map(section => section.plugin),
  modulePages: modulePages.value,
  badges: badges.value,
  inboxSources: inboxSources.value,
  inboxCounts: inboxCounts.value,
  pinned: pins.paths.value,
  can,
  managesTeam: managesTeam.value,
  texts: { t, has: te },
  locale: locale.value,
  moduleTitle,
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
const PILL = 'lg:before:bg-(--shade-pill) lg:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)] lg:hover:before:bg-(--shade-pill)'
const SIDEBAR_ROWS = {
  link: [
    PHONE_ROWS.link,
    'lg:aria-[current=page]:before:bg-(--shade-pill) lg:aria-[current=page]:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)]',
    // The tint stays below the pill, so a row under the pointer differs from the current one. A current group row has
    // aria-current="true", so any aria-current keeps the pill under the pointer.
    'lg:not-[[aria-current]]:hover:before:bg-(--shade-tint)'
  ].join(' ')
}
/** The buttons on the ground (collapse, search): the same tint under the pointer as the rows, as the card colour is the ground's own in dark. */
const SIDEBAR_BUTTON = 'lg:hover:bg-(--shade-tint) lg:active:bg-(--shade-tint)'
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
const counted = () => [...nav.value.core, ...moduleSidebar.value].filter(entry => entry.badge && (!entry.requires || can(entry.requires as Action)))
const countOf = (url: string) => $fetch<{ count: number }>(url, { headers: BACKGROUND_REQUEST }).then(body => body.count, () => 0)
async function loadBadges() {
  const entries = counted()
  const sources = nav.value.inbox
  const [counts, waiting] = await Promise.all([Promise.all(entries.map(entry => countOf(entry.badge!))), Promise.all(sources.map(source => countOf(source.count)))])
  badges.value = Object.fromEntries(entries.map((entry, index) => [entry.to, counts[index]!]))
  inboxCounts.value = Object.fromEntries(sources.map((source, index) => [source.key, waiting[index]!]))
}
onMounted(() => void loadBadges())
// A source that shows only once the modules are read, or a module switched on.
watch(() => nav.value.inbox.map(source => source.key).join(','), () => void loadBadges())
// Read again when they can have changed (review API 7): on entering or leaving a counted screen (reading there lowers
// its count; the Inbox and each source's own screen), when the window gets focus, and every minute for what arrives
// meanwhile; not on every navigation.
const isCounted = (path: string | undefined) => !!path && (path.startsWith(INBOX_SCREEN)
  || [...nav.value.core, ...moduleSidebar.value].some(entry => entry.badge && path.startsWith(entry.to))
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

/** A group of the work menu: a row with links of its own, its `value` naming it. */
const groupValue = (item: { value?: string, children?: unknown[] }) => (item.value && item.children?.length ? String(item.value) : null)
/** The groups holding the current screen, outermost first (a section, then a collection group in it): each row on the way carries the current pill. */
const chain = computed(() => currentChain(workLinks.value, route.path))
const currentRow = { 'active': true, 'aria-current': 'true', 'ui': { link: PILL } } as const

/**
 * Which groups' views the sidebar shows, outermost first, or none for the top level: views nest (a collection group
 * inside Content). Moving to a screen opens the deepest view that holds it, so the sidebar shows where it is; choosing
 * a group's row or Back changes it by hand.
 */
const view = ref<string[]>([])
watch([() => route.path, () => chain.value.join(',')], () => {
  view.value = chain.value
}, { immediate: true })
const viewNodes = computed(() => {
  const nodes: NavigationMenuItem[] = []
  let items: readonly NavigationMenuItem[] = workLinks.value
  for (const value of view.value) {
    const node = items.find(item => groupValue(item) && item.value === value)
    if (!node) break
    nodes.push(node)
    items = node.children ?? []
  }
  return nodes
})
const viewGroup = computed(() => viewNodes.value.at(-1))
/** A level's rows: a group is one row with a chevron that opens its view; in a view the other links close the phone's menu. */
function rowsOf(items: readonly NavigationMenuItem[], inView: boolean): NavigationMenuItem[] {
  return items.flatMap((item) => {
    const value = groupValue(item)
    // A group with no value of its own (a module's in More) is a heading over its links, not a view.
    if (!value && item.children?.length) return [{ label: item.label, type: 'label' as const }, ...rowsOf(item.children, inView)]
    return [rowOf(item, value, inView)]
  })
}
function rowOf(item: NavigationMenuItem, value: string | null, inView: boolean): NavigationMenuItem {
  if (!value) return inView ? { ...item, onSelect: () => void (open.value = false) } : item
  const { children: _children, ...row } = item
  return { ...row, ...waitingDot(item), 'data-group': value, ...(chain.value.includes(value) ? currentRow : {}), 'trailingIcon': 'i-lucide-chevron-right', 'onSelect': (event: Event) => void showView(value, event.target) }
}
const viewLinks = computed(() => rowsOf(viewGroup.value?.children ?? [], true))
const topLinks = computed(() => rowsOf(workLinks.value, false))

/** A group row with something waiting inside it shows a dot (no number), and says so as its description, so its name stays as it is. */
const waitingDot = (item: NavigationMenuItem) => ('waiting' in item && item.waiting ? { 'chip': { color: 'primary' } as const, 'aria-describedby': WAITING_HINT } : {})
const WAITING_HINT = 'sidebar-waiting-hint'

/** What a section's popover slot hands out is typed for the items' own slots only: its item, and the popover's close. */
const asItem = (item: unknown) => item as NavigationMenuItem
const closeOf = (slot: object) => ('close' in slot && typeof slot.close === 'function' ? slot.close as () => void : () => {})

const rootOf = (from: EventTarget | null | undefined) => (from instanceof Element ? from : document.activeElement)?.closest<HTMLElement>('[data-sidebar-views]')
async function showView(value: string, from: EventTarget | null) {
  const root = rootOf(from)
  view.value = [...view.value, value]
  await nextTick()
  root?.querySelector<HTMLElement>('[data-testid="view-back"]')?.focus()
}
/** Back: one level up, with focus on the row that opened the level being left. */
async function leaveView(from: EventTarget | null) {
  const root = rootOf(from)
  const value = view.value.at(-1)
  view.value = view.value.slice(0, -1)
  await nextTick()
  if (value) root?.querySelector<HTMLElement>(`[data-testid="work-nav"] [data-group="${CSS.escape(value)}"]`)?.focus()
}
/** Escape leaves a group's view for the level above, and stops there: on a phone the menu stays open. */
function escapeView(event: KeyboardEvent) {
  if (!view.value.length) return
  event.stopPropagation()
  void leaveView(event.target)
}

/** In the rail a group is one icon: its links open in a popover beside the icon, and the one holding the current screen shows the pill. */
const railPlace = ref<Record<string, 'start' | 'end' | 'shift'>>({})
/**
 * A group's popover is as high as its links, which is known once it is open: if it would run past the bottom of the
 * sidebar from the icon's top, it goes up, its bottom level with the icon's bottom. The last answer is kept as the
 * starting guess for the next time and worked out again on every opening, never reset while the popover fades out.
 */
async function placeRailPopover(value: string, opened: boolean) {
  if (!opened) return
  await nextTick()
  await new Promise(resolve => requestAnimationFrame(resolve))
  const row = document.querySelector<HTMLElement>(`[data-testid="work-nav"] [data-group="${CSS.escape(value)}"]`)
  const controls = row?.getAttribute('aria-controls')
  // The popover's own box (its wrapper), which is a little taller than the content inside it.
  const popover = controls ? document.getElementById(controls)?.closest('[data-reka-popper-content-wrapper]') : null
  const sidebar = document.getElementById('dashboard-sidebar-default')
  if (!row || !popover || !sidebar) return
  railPlace.value = { ...railPlace.value, [value]: railAlign(row.getBoundingClientRect(), popover.getBoundingClientRect().height, sidebar.getBoundingClientRect()) }
}
const railLinks = computed(() => workLinks.value.map((item) => {
  const value = groupValue(item)
  if (!value) return item
  // The top level with the icon's top (Reka would shift it along the edge instead), or the bottom level with the icon's bottom.
  const popover = {
    'mode': 'click',
    'content': { side: 'right', align: railPlace.value[value] === 'end' ? 'end' : 'start', alignOffset: 0, ...(railPlace.value[value] === 'shift' ? { avoidCollisions: true, collisionPadding: 8 } : { avoidCollisions: false }) },
    'onUpdate:open': (opened: boolean) => void placeRailPopover(value, opened)
  } as const
  // A section's popover is its own list (a group inside it is a sub-heading); it scrolls when it is taller than the screen.
  const ui = { ...(chain.value.includes(value) ? currentRow.ui : {}), content: 'max-h-[calc(100dvh-1rem)] overflow-y-auto' }
  return { ...item, ...waitingDot(item), 'data-group': value, ...(value.startsWith('section:') ? { slot: 'section' } : {}), ...(chain.value.includes(value) ? { 'active': true, 'aria-current': 'true' } : {}), ui, popover }
}))
</script>

<template>
  <!-- The window is the ground; the screen's content (the `main` below) is one sheet on it. On a phone there is no ground:
       the sheet fills the screen. -->
  <UDashboardGroup unit="rem" :persistent="false" class="bg-default lg:bg-(--shade-ground)">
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
      v-model:collapsed="railed"
      :default-size="sidebarSize"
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
        <!-- What a dot on a row says; the rows point to it as their description. -->
        <span id="sidebar-waiting-hint" class="sr-only">{{ t('app.nav.waiting') }}</span>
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
        <div v-else data-sidebar-views>
          <!-- A group's view: Back with the group's name, then its links; named for the group so it is announced as that. -->
          <nav
            v-if="viewGroup && !collapsed"
            :aria-label="String(viewGroup.label)"
            data-testid="work-view"
            @keydown.esc="escapeView"
          >
            <UButton
              icon="i-lucide-arrow-left"
              :label="t('app.nav.back')"
              color="neutral"
              variant="ghost"
              block
              class="justify-start max-sm:min-h-11"
              :class="SIDEBAR_BUTTON"
              data-testid="view-back"
              @click="leaveView($event.currentTarget)"
            />
            <p class="px-2.5 pt-2 pb-1 text-xs font-semibold text-highlighted">
              {{ viewGroup.label }}
            </p>
            <UNavigationMenu
              :items="viewLinks"
              orientation="vertical"
              tooltip
              :ui="SIDEBAR_ROWS"
              data-testid="work-nav"
            />
          </nav>
          <UNavigationMenu
            v-else
            :key="collapsed ? route.path : 'open'"
            :collapsed="collapsed"
            :items="collapsed ? railLinks : topLinks"
            orientation="vertical"
            tooltip
            :popover="{ mode: 'click' }"
            :ui="SIDEBAR_ROWS"
            data-testid="work-nav"
          >
            <!-- A section's popover in the rail: its links, and a group inside it as a sub-heading over its own list. -->
            <template #section-content="{ item: slotItem, ui, ...slot }">
              <ul data-slot="childList" :class="ui.childList()">
                <li data-slot="childLabel" :class="ui.childLabel()">
                  {{ asItem(slotItem).label }}
                </li>
                <template v-for="(child, index) in asItem(slotItem).children" :key="index">
                  <li v-if="child.children?.length" data-slot="childItem" :class="ui.childItem()">
                    <p :id="`rail-${asItem(slotItem).value}-${index}`" data-slot="childLabel" :class="ui.childLabel()">
                      {{ child.label }}
                    </p>
                    <ul :aria-labelledby="`rail-${asItem(slotItem).value}-${index}`" :class="ui.childList()">
                      <li
                        v-for="(link, linkIndex) in child.children"
                        :key="linkIndex"
                        data-slot="childItem"
                        :class="ui.childItem()"
                      >
                        <SidebarPopoverLink :item="link" :ui="ui" :close="closeOf(slot)" />
                      </li>
                    </ul>
                  </li>
                  <li v-else data-slot="childItem" :class="ui.childItem()">
                    <SidebarPopoverLink :item="child" :ui="ui" :close="closeOf(slot)" />
                  </li>
                </template>
              </ul>
            </template>
          </UNavigationMenu>
        </div>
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
      <!-- A module's page is the module's own markup (decision 0012): its package's stylesheet applies there only. -->
      <ModuleScope :plugin="pageModule">
        <slot />
      </ModuleScope>
    </main>
    <!-- On a phone: Home, the Inbox, Content, Search and the menu, under the thumb. -->
    <AdminBottomBar @search="searchOpen = true" @menu="open = true" />
  </UDashboardGroup>
</template>
