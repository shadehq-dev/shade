<script setup lang="ts">
import type { CommandPaletteGroup, NavigationMenuItem } from '@nuxt/ui'
import type { Action, PluginInfo, UntrustedPluginPageLink } from '@shadestack/core/schema'
import { nav } from '#build/shade-feature-nav.mjs'
import { SETTINGS_GROUPS, type AdminNavEntry } from '~/utils/admin-nav'
import type { ClientPluginSidebarEntry } from '~~/modules/shade-plugins'

const open = ref(false)
const can = useCan()
const { t, te, locale } = useI18n()
// Which plugins are on decides which plugin entries and collections appear.
await usePluginSwitch().load().catch(() => null)

const route = useRoute()
/** The plugin whose page this is (`meta.plugin`, set for every plugin page), or null on the admin's own screens. */
const pagePlugin = computed(() => typeof route.meta.plugin === 'string' ? route.meta.plugin : null)

interface SidebarLink extends NavigationMenuItem {
  /** Hidden unless the signed-in team member may perform this action. */
  requires?: Action
  /** Shown too to an editor whose role manages others (plugin roles). */
  orManagesTeam?: true
}
const managesTeam = useManagesTeam()

/*
 * Two places (navigation rework N1): work, the main sidebar with what editors use every day (the inbox, the content,
 * each plugin's work pages under its own title), and settings, running the instance, with a menu of its own in
 * five groups and "Back to work" at its top. A Settings link at the foot of the main sidebar opens it.
 */
// The entries of a feature an admin switched off are gone (decision 0003 point 20.5).
const coreNav = computed(() => [...nav].filter(entry => !entry.feature || !usePluginSwitch().offFeatures.value.includes(entry.feature)).sort((a, b) => a.order - b.order))
const coreLink = (entry: AdminNavEntry): SidebarLink => ({
  label: t(entry.label),
  icon: entry.icon,
  to: entry.to,
  requires: entry.requires as Action | undefined,
  ...(entry.orManagesTeam ? { orManagesTeam: true as const } : {}),
  ...(badges.value[entry.to] ? { badge: String(badges.value[entry.to]) } : {})
})
const entriesOf = (area: AdminNavEntry['area'], group: AdminNavEntry['group']) => coreNav.value.filter(entry => entry.area === area && entry.group === group)
const sidebarEntriesOf = (area: AdminNavEntry['area'], group: AdminNavEntry['group']) => entriesOf(area, group).filter(entry => entry.inSidebar !== false).map(coreLink)
const dashboard = (): SidebarLink => ({ label: t('app.nav.dashboard'), icon: 'i-lucide-house', to: '/', exact: true })
const label = (text: string): NavigationMenuItem => ({ label: text, type: 'label' })

// Keyboard shortcuts: `g` then a letter jumps to a screen (the dashboard, and the entries that name one).
const router = useRouter()
defineShortcuts(Object.fromEntries([
  ['g-h', () => router.push('/')],
  ...coreNav.value.filter(entry => entry.shortcut).map(entry => [entry.shortcut!, () => router.push(entry.to)])
]))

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

function visible(items: SidebarLink[]): NavigationMenuItem[] {
  return items
    .filter(item => !item.requires || can(item.requires) || (item.orManagesTeam && managesTeam.value))
    .map(({ requires: _requires, orManagesTeam: _manages, ...item }) => ({
      ...item,
      onSelect: () => {
        open.value = false
      }
    }))
}

// Plugin entries, declared in each plugin's manifest. Their labels are translation keys (plain text also works);
// entries of plugins that are off disappear because their `requires` action is refused.
// Server packages' and development plugins' (usePluginContributions).
const { sidebar: pluginSidebar } = usePluginContributions()
const { settings: settingsSections } = usePluginParts()
/** Counts of new items next to core's entries (what waits for you) and the plugins' own. */
const badges = ref<Record<string, number>>({})
async function loadBadges() {
  const entries = [...coreNav.value, ...pluginSidebar.value].filter(entry => entry.badge && (!entry.requires || can(entry.requires as Action)))
  const counts = await Promise.all(entries.map(entry => $fetch<{ count: number }>(entry.badge!, { headers: BACKGROUND_REQUEST }).then(body => body.count, () => 0)))
  badges.value = Object.fromEntries(entries.map((entry, index) => [entry.to, counts[index]!]))
}
onMounted(() => void loadBadges())
// Read again when they can have changed (review API 7): on entering or leaving a counted screen (reading there lowers
// its count), when the window gets focus, and every minute for what arrives meanwhile; not on every navigation.
const counted = (path: string | undefined) => !!path && [...coreNav.value, ...pluginSidebar.value].some(entry => entry.badge && path.startsWith(entry.to))
watch(() => route.path, (to, from) => {
  if (counted(to) || counted(from)) void loadBadges()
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

const textOf = (text: string) => (te(text) ? t(text) : text)
const linkOf = (entry: ClientPluginSidebarEntry): SidebarLink => ({
  label: textOf(entry.label),
  icon: entry.icon,
  to: entry.to,
  requires: entry.requires as Action,
  ...(badges.value[entry.to] ? { badge: String(badges.value[entry.to]) } : {})
})
/** A plugin's own title (`<camelName>.plugin.title` in its admin texts), else its name. */
const titleOf = (plugin: string) => {
  const key = `${plugin.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
  return te(key) ? t(key) : plugin
}

// Collections from the content model and modules, grouped by `admin.group` (phase 09).
// Computed so the label of the ungrouped collections follows the admin language.
const collectionLinks = computed<SidebarLink[]>(() => useCollections().groups.map(group => ({
  label: group.label,
  icon: 'i-lucide-database',
  value: `collections:${group.label}`,
  children: group.collections
    .filter(collection => can(`collections.${collection.slug}.read` as Action))
    .map(collection => ({
      label: collection.labels.plural,
      icon: collection.admin?.icon,
      to: `/collections/${collection.slug}`
    }))
})).filter(group => group.children.length > 0))

/** Each plugin's work pages under its own title (or the group it names, decision 0012), after the content. */
const pluginGroups = computed<NavigationMenuItem[]>(() => {
  const work = pluginSidebar.value.filter(entry => (entry.area ?? 'work') === 'work')
  return [...new Set(work.map(entry => entry.plugin))].flatMap((plugin) => {
    const entries = work.filter(entry => entry.plugin === plugin)
    const group = entries.find(entry => entry.group)?.group
    const links = visible(entries.map(linkOf))
    return links.length ? [{ label: group ? textOf(group.label) : titleOf(plugin), icon: group?.icon ?? 'i-lucide-blocks', value: `plugin:${plugin}`, children: links }] : []
  })
})

/** One group per name, and a group of one entry as that entry (arrangeSidebarGroups). */
const arranged = computed(() => arrangeSidebarGroups(visible(collectionLinks.value), pluginGroups.value, () => {
  open.value = false
}))

const inbox = computed(() => visible(sidebarEntriesOf('work', 'inbox')))
const workLinks = computed<NavigationMenuItem[]>(() => {
  const content = [...arranged.value.content, ...visible(sidebarEntriesOf('work', 'content'))]
  return [
    ...visible([dashboard()]),
    ...(inbox.value.length ? [label(t('app.nav.inbox')), ...inbox.value] : []),
    ...(content.length ? [label(t('app.nav.content')), ...content] : []),
    ...arranged.value.plugins
  ]
})

/** The settings area's groups, each with its entries; Plugins also lists each plugin's settings and pages. */
const settingsGroups = computed(() => SETTINGS_GROUPS.map((group) => {
  const own = sidebarEntriesOf('settings', group)
  const extra: SidebarLink[] = group !== 'plugins'
    ? []
    : [
        ...configurable.value
          .filter(plugin => plugin.settings || settingsSections.value.some(section => section.plugin === plugin.name))
          .map(plugin => ({ label: titleOf(plugin.name), icon: 'i-lucide-sliders-horizontal', to: `/plugin-settings/${plugin.name}`, requires: 'plugins.manage' as Action })),
        ...pluginPages.value.map(page => ({
          label: (locale.value === 'nl' ? page.title.nl : undefined) ?? page.title.en,
          icon: page.icon,
          to: `/plugin-pages/${page.plugin}/${page.slug}`,
          requires: 'plugins.manage' as Action
        })),
        ...pluginSidebar.value.filter(entry => entry.area === 'settings').map(linkOf)
      ]
  return { group, links: visible([...own, ...extra]) }
}).filter(group => group.links.length))
const settingsLinks = computed<NavigationMenuItem[]>(() => [
  { label: t('app.nav.backToWork'), icon: 'i-lucide-arrow-left', to: '/', onSelect: () => { open.value = false } },
  ...settingsGroups.value.flatMap(group => [label(t(`app.nav.groups.${group.group}`)), ...group.links])
])
/** The first settings page this team member may open: where the Settings link leads. */
const settingsHome = computed(() => settingsGroups.value[0]?.links[0]?.to as string | undefined)

/** Whether this screen is in the settings area: one of its entries' screens (or under one), else work. */
const inSettings = computed(() => {
  const path = route.path
  const under = (to: string) => path === to || (to !== '/plugins' && path.startsWith(`${to}/`))
  return settingsGroups.value.some(group => group.links.some(link => typeof link.to === 'string' && under(link.to)))
    || path.startsWith('/plugin-settings/') || path.startsWith('/plugin-pages/')
})

/**
 * Which collection and plugin groups are open (frontend plan step 6): remembered per browser once someone opens or
 * closes one; until then all are open. The group of the current screen opens too, without that being remembered.
 */
const storedGroups = useLocalStorage<string[] | null>('shade:sidebar-open', null)
/** Groups holding the current screen, opened for it; closing one by hand takes it out. */
const currentGroups = ref<string[]>([])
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

/**
 * The site's settings cards on General (navigation rework N2), each found by name in search and opened at its place:
 * the cards of the site, its languages and SEO, other frontends, data retention and the security alerts.
 */
const settingsCards = computed<NavigationMenuItem[]>(() => (can('settings.read')
  ? [
      { label: t('settings.settings.site.title'), icon: 'i-lucide-globe', to: '/settings#site' },
      { label: t('settings.settings.languages.title'), icon: 'i-lucide-languages', to: '/settings#languages' },
      { label: t('settings.settings.seo.title'), icon: 'i-lucide-search', to: '/settings#seo' },
      { label: t('contentDelivery.frontends.title'), icon: 'i-lucide-monitor-smartphone', to: '/settings#frontends' },
      { label: t('retention.title'), icon: 'i-lucide-calendar-clock', to: '/settings#retention' },
      ...(can('errors.read') ? [{ label: t('errors.alerts.settings.title'), icon: 'i-lucide-bell', to: '/settings#security-alerts' }] : []),
      ...(can('features.manage') ? [{ label: t('settings.features.title'), icon: 'i-lucide-toggle-right', to: '/settings#features' }] : []),
      ...(can('maintenance.manage') ? [{ label: t('settings.maintenance.title'), icon: 'i-lucide-construction', to: '/settings#maintenance' }] : []),
      { label: t('limits.title'), icon: 'i-lucide-gauge', to: '/settings#usage' }
    ]
  : []))

// Search (Ctrl+K) finds every screen of both places by name, the screens that are not in the sidebar and the settings' cards too.
const flat = (items: NavigationMenuItem[]): NavigationMenuItem[] => items.flatMap(item => item.children?.length ? flat(item.children) : item.type === 'label' || !item.to ? [] : [item])
const groups = computed<CommandPaletteGroup[]>(() => [
  { id: 'work', label: t('app.nav.content'), items: [...flat(workLinks.value), ...visible(entriesOf('work', 'inbox').filter(entry => entry.inSidebar === false).map(coreLink))].map(({ label, icon, to }) => ({ label, icon, to })) },
  ...settingsGroups.value.map(group => ({
    id: `settings-${group.group}`,
    label: `${t('app.nav.settingsArea')}: ${t(`app.nav.groups.${group.group}`)}`,
    items: [...group.links, ...(group.group === 'site' ? settingsCards.value : [])].map(({ label, icon, to }) => ({ label, icon, to }))
  }))
].filter(group => group.items.length > 0))
</script>

<template>
  <UDashboardGroup unit="rem">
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
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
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
        <UDashboardSearchButton :collapsed="collapsed" class="bg-transparent ring-default" />

        <nav v-if="inSettings" :aria-label="t('app.nav.settingsArea')" data-testid="settings-nav">
          <UNavigationMenu
            :collapsed="collapsed"
            :items="settingsLinks"
            orientation="vertical"
            tooltip
          />
        </nav>
        <template v-else>
          <UNavigationMenu
            v-model="openGroups"
            :collapsed="collapsed"
            :items="workLinks"
            orientation="vertical"
            tooltip
            popover
            data-testid="work-nav"
          />
          <div v-if="settingsHome" class="mt-auto flex flex-col gap-1">
            <USeparator v-if="collapsed" />
            <UNavigationMenu
              :collapsed="collapsed"
              :items="[{ label: t('app.nav.settingsArea'), icon: 'i-lucide-settings', to: settingsHome, onSelect: () => { open = false } }]"
              orientation="vertical"
              tooltip
              data-testid="settings-link"
            />
          </div>
        </template>
      </template>

      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-1">
          <TeamMemberMenu :collapsed="collapsed" />
        </div>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch :groups="groups" />

    <!-- No worker container answers (decision 0004 point 3): said on every screen. -->
    <BackgroundWorkAlert />
    <!-- Maintenance mode is on (decision 0004 point 14): said to admins on every screen, with the switch. -->
    <MaintenanceBanner />
    <!-- The session ended while a screen was open (review P3): said with the draft kept. -->
    <SessionEndedBanner />
    <!-- A usage limit at 80% or 100% (decision 0004 point 15): said to those who may read the settings. -->
    <LimitsBanner />

    <!-- The screen's content: the page's main landmark, where the skip link goes. -->
    <main
      id="main"
      ref="main"
      tabindex="-1"
      class="flex min-w-0 flex-1 focus:outline-none"
    >
      <!-- A plugin's page is the plugin's own markup (decision 0012): its package's stylesheet applies there only. -->
      <PluginScope :plugin="pagePlugin">
        <slot />
      </PluginScope>
    </main>
  </UDashboardGroup>
</template>
