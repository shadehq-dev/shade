<script setup lang="ts">
import type { CommandPaletteGroup, NavigationMenuItem } from '@nuxt/ui'
import type { Action, UntrustedPluginPageLink } from '@shadestack/core/schema'
import { nav } from '#build/shade-feature-nav.mjs'
import type { AdminNavEntry } from '~/utils/admin-nav'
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
  /** Hidden unless the signed-in user may perform this action. */
  requires?: Action
}

/**
 * Core's screens, from each feature's `admin/nav.ts` (review API 6), in their section's order. Content work is what
 * editors use every day; the admin screens run the instance, shown only to roles that may (admins by default).
 */
const coreNav = [...nav].sort((a, b) => a.order - b.order)
const coreLink = (entry: AdminNavEntry): SidebarLink => ({
  label: t(entry.label),
  icon: entry.icon,
  to: entry.to,
  requires: entry.requires as Action | undefined,
  ...(badges.value[entry.to] ? { badge: String(badges.value[entry.to]) } : {})
})
const dashboard = (): SidebarLink => ({ label: t('app.nav.dashboard'), icon: 'i-lucide-house', to: '/', exact: true })
/** Content entries before the collections (order below 50) or after them. */
const content = (after: boolean): SidebarLink[] => coreNav.filter(entry => entry.section === 'content' && (entry.order > 50) === after).map(coreLink)
const admin = (): SidebarLink[] => coreNav.filter(entry => entry.section === 'admin').map(coreLink)

// Keyboard shortcuts: `g` then a letter jumps to a screen (the dashboard, and the entries that name one).
const router = useRouter()
defineShortcuts(Object.fromEntries([
  ['g-h', () => router.push('/')],
  ...coreNav.filter(entry => entry.shortcut).map(entry => [entry.shortcut!, () => router.push(entry.to)])
]))

/** Admin pages of untrusted plugins that are on (decision 0007), after the Plugins link; admins only. */
const pluginPages = ref<UntrustedPluginPageLink[]>([])
async function loadPluginPages() {
  if (!can('plugins.manage')) return
  pluginPages.value = await $fetch<UntrustedPluginPageLink[]>('/api/plugins/uploads/pages').catch(() => [])
}
onMounted(() => void loadPluginPages())
// Read again when they can have changed (review API 7): a plugin switched on or off, installed or removed here (the
// switch is read again then), or elsewhere while this window was in the background.
watch(() => usePluginSwitch().enabled.value?.join(','), () => void loadPluginPages())
useEventListener(window, 'focus', () => void loadPluginPages())
const pluginPageLinks = (): SidebarLink[] => pluginPages.value.map(page => ({
  label: (locale.value === 'nl' ? page.title.nl : undefined) ?? page.title.en,
  icon: page.icon,
  to: `/plugin-pages/${page.plugin}/${page.slug}`,
  requires: 'plugins.manage'
}))

function visible(items: SidebarLink[]): NavigationMenuItem[] {
  return items
    .filter(item => !item.requires || can(item.requires))
    .map(({ requires: _requires, ...item }) => ({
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
/** Counts of new items next to core's entries (the forms inbox, what waits for the reviewer) and the plugins' own. */
const badges = ref<Record<string, number>>({})
async function loadBadges() {
  const entries = [...coreNav, ...pluginSidebar.value].filter(entry => entry.badge && (!entry.requires || can(entry.requires as Action)))
  const counts = await Promise.all(entries.map(entry => $fetch<{ count: number }>(entry.badge!).then(body => body.count, () => 0)))
  badges.value = Object.fromEntries(entries.map((entry, index) => [entry.to, counts[index]!]))
}
onMounted(() => void loadBadges())
// Read again when they can have changed (review API 7): on entering or leaving a counted screen (reading there lowers
// its count), when the window gets focus, and every minute for what arrives meanwhile; not on every navigation.
const counted = (path: string | undefined) => !!path && [...coreNav, ...pluginSidebar.value].some(entry => entry.badge && path.startsWith(entry.to))
watch(() => route.path, (to, from) => {
  if (counted(to) || counted(from)) void loadBadges()
})
useEventListener(window, 'focus', () => void loadBadges())
useIntervalFn(() => void loadBadges(), 60_000)
const linkOf = (entry: ClientPluginSidebarEntry): SidebarLink => ({
  label: te(entry.label) ? t(entry.label) : entry.label,
  icon: entry.icon,
  to: entry.to,
  requires: entry.requires as Action,
  ...(badges.value[entry.to] ? { badge: String(badges.value[entry.to]) } : {})
})
/** Entries of plugins without a group of their own, in "Extensions". */
const moduleLinks = computed<SidebarLink[]>(() => pluginSidebar.value.filter(entry => !entry.group).map(linkOf))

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

/**
 * The plugins' own screens, in a group of their own instead of among the content (frontend plan step 6): "Extensions",
 * then a group for each plugin that names one (`admin.sidebar.group`, decision 0009), after core's groups.
 */
const pluginGroup = computed<SidebarLink[]>(() => {
  const children = visible(moduleLinks.value)
  const extensions: SidebarLink[] = children.length ? [{ label: t('app.nav.extensions'), icon: 'i-lucide-blocks', value: 'extensions', children }] : []
  const named = [...new Set(pluginSidebar.value.filter(entry => entry.group).map(entry => entry.plugin))].flatMap((plugin) => {
    const entries = pluginSidebar.value.filter(entry => entry.plugin === plugin && entry.group)
    const group = entries[0]!.group!
    const links = visible(entries.map(linkOf))
    return links.length ? [{ label: te(group.label) ? t(group.label) : group.label, icon: group.icon, value: `plugin:${plugin}`, children: links }] : []
  })
  return [...extensions, ...named]
})
const contentLinks = computed(() => [
  ...visible([dashboard(), ...content(false), ...collectionLinks.value, ...content(true)]),
  ...pluginGroup.value
])
const adminLinks = computed(() => {
  const links = admin()
  const at = links.findIndex(link => link.to === '/plugins') + 1
  return visible([...links.slice(0, at), ...pluginPageLinks(), ...links.slice(at)])
})
/** The admin screens as one group that opens and closes, so the sidebar fits a laptop screen. */
const adminGroup = computed<NavigationMenuItem[]>(() => adminLinks.value.length
  ? [{ label: t('app.nav.admin'), icon: 'i-lucide-settings-2', value: 'admin', children: adminLinks.value }]
  : [])

/**
 * Which groups are open (frontend plan step 6): remembered per browser once someone opens or closes one. Until then
 * the content groups are open (editors use them every day) and Admin is closed, so the sidebar fits a laptop screen.
 * The group of the current screen opens too, without that being remembered.
 */
const storedGroups = useLocalStorage<string[] | null>('shade:sidebar-open', null)
/** Groups holding the current screen, opened for it; closing one by hand takes it out. */
const currentGroups = ref<string[]>([])
watch([() => route.path, contentLinks, adminGroup], () => {
  currentGroups.value = [...contentLinks.value, ...adminGroup.value]
    .filter(item => item.value && item.children?.some(child => child.to && route.path.startsWith(String(child.to))))
    .map(item => String(item.value))
}, { immediate: true })
const openGroups = computed<string[]>({
  get: () => [...new Set([...(storedGroups.value ?? contentLinks.value.filter(item => item.value).map(item => String(item.value))), ...currentGroups.value])],
  set: (value) => {
    currentGroups.value = currentGroups.value.filter(group => value.includes(group))
    storedGroups.value = value
  }
})

const flat = (items: NavigationMenuItem[]): NavigationMenuItem[] => items.flatMap(item => item.children?.length ? flat(item.children) : [item])
const groups = computed<CommandPaletteGroup[]>(() => [
  { id: 'content', label: t('app.nav.content'), items: flat(contentLinks.value).map(({ label, icon, to }) => ({ label, icon, to })) },
  { id: 'admin', label: t('app.nav.admin'), items: adminLinks.value.map(({ label, icon, to }) => ({ label, icon, to })) }
].filter(group => group.items.length > 0))
</script>

<template>
  <UDashboardGroup unit="rem">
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

        <UNavigationMenu
          v-model="openGroups"
          :collapsed="collapsed"
          :items="contentLinks"
          orientation="vertical"
          tooltip
          popover
        />

        <div v-if="adminGroup.length" class="mt-auto flex flex-col gap-1">
          <USeparator v-if="collapsed" />
          <UNavigationMenu
            v-model="openGroups"
            :collapsed="collapsed"
            :items="adminGroup"
            orientation="vertical"
            tooltip
            popover
          />
        </div>
      </template>

      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-1">
          <UserMenu :collapsed="collapsed" />
        </div>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch :groups="groups" />

    <!-- No worker container answers (decision 0002 point 3): said on every screen. -->
    <BackgroundWorkAlert />

    <!-- A plugin's page is the plugin's own markup (decision 0009): its package's stylesheet applies there only. -->
    <PluginScope :plugin="pagePlugin">
      <slot />
    </PluginScope>
  </UDashboardGroup>
</template>
