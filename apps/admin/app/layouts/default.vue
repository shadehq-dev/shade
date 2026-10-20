<script setup lang="ts">
import type { CommandPaletteGroup, NavigationMenuItem } from '@nuxt/ui'
import type { Action, UploadedPluginPageLink } from '@shadestack/core/schema'
import type { ClientPluginSidebarEntry } from '~~/modules/shade-plugins'

const open = ref(false)
const can = useCan()
const { t, te, locale } = useI18n()
// Which plugins are on decides which plugin entries, collections and blocks appear.
await usePluginSwitch().load().catch(() => null)

useDashboard()

const route = useRoute()
/** The plugin whose page this is (`meta.plugin`, set for every plugin page), or null on the admin's own screens. */
const pagePlugin = computed(() => typeof route.meta.plugin === 'string' ? route.meta.plugin : null)

interface SidebarLink extends NavigationMenuItem {
  /** Hidden unless the signed-in user may perform this action. */
  requires?: Action
}

/** Content work: what editors use every day. */
const content = (): SidebarLink[] => [
  { label: t('app.nav.dashboard'), icon: 'i-lucide-house', to: '/', exact: true },
  { label: t('app.nav.pages'), icon: 'i-lucide-file-text', to: '/pages', requires: 'collections.pages.read' },
  { label: t('app.nav.media'), icon: 'i-lucide-image', to: '/media', requires: 'media.read' },
  { label: t('app.nav.redirects'), icon: 'i-lucide-signpost', to: '/redirects', requires: 'redirects.read' },
  { label: t('app.nav.formSubmissions'), icon: 'i-lucide-inbox', to: '/form-submissions', requires: 'collections.forms.read' },
  { label: t('app.nav.reviews'), icon: 'i-lucide-list-checks', to: '/reviews', requires: 'site.read' },
  { label: t('app.nav.releases'), icon: 'i-lucide-package', to: '/releases', requires: 'releases.read' }
]

/**
 * Running the site: only shown to roles that may manage it (admins by default). The theme is a full-page editor of
 * its own (with the site's preview), not part of the page editor.
 */
const admin = (): SidebarLink[] => [
  { label: t('app.nav.theme'), icon: 'i-lucide-palette', to: '/theme', requires: 'theme.update' },
  { label: t('app.nav.users'), icon: 'i-lucide-users', to: '/users', requires: 'users.read' },
  { label: t('app.nav.roles'), icon: 'i-lucide-user-cog', to: '/roles', requires: 'users.manage' },
  { label: t('app.nav.tokens'), icon: 'i-lucide-key-round', to: '/tokens', requires: 'tokens.read' },
  { label: t('app.nav.plugins'), icon: 'i-lucide-puzzle', to: '/plugins', requires: 'plugins.read' },
  { label: t('app.nav.email'), icon: 'i-lucide-mail', to: '/email', requires: 'settings.update' },
  { label: t('app.nav.payments'), icon: 'i-lucide-credit-card', to: '/payments', requires: 'settings.update' },
  { label: t('app.nav.visitors'), icon: 'i-lucide-user-round', to: '/visitors', requires: 'private.read' },
  { label: t('app.nav.privacy'), icon: 'i-lucide-shield-check', to: '/privacy', requires: 'settings.update' },
  { label: t('app.nav.audit'), icon: 'i-lucide-scroll-text', to: '/audit', requires: 'audit.read' },
  { label: t('app.nav.errors'), icon: 'i-lucide-bug', to: '/errors', requires: 'errors.read' },
  { label: t('app.nav.settings'), icon: 'i-lucide-settings', to: '/settings', requires: 'settings.read' }
]

/** Admin pages of uploaded plugins that are on (decision 0040), after the Plugins link; admins only. */
const pluginPages = ref<UploadedPluginPageLink[]>([])
async function loadPluginPages() {
  if (!can('plugins.manage')) return
  pluginPages.value = await $fetch<UploadedPluginPageLink[]>('/api/plugins/uploads/pages').catch(() => [])
}
onMounted(() => void loadPluginPages())
// Switching a plugin on or off shows or hides its pages once the admin moves on.
watch(() => useRoute().path, () => void loadPluginPages())
const pluginPageLinks = (): SidebarLink[] => pluginPages.value.map(page => ({
  label: (locale.value === 'nl' ? page.title.nl : undefined) ?? page.title.en,
  icon: page.icon,
  to: `/plugin-pages/${page.plugin}/${page.slug}`,
  requires: 'plugins.manage'
}))

const aiChanges = (): SidebarLink => ({ label: t('app.nav.aiChanges'), icon: 'i-lucide-sparkles', to: '/ai-changes', requires: 'site.read' })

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
// Installed packages' entries (roadmap 15.3) come from the API, development plugins' from the build; a package that
// replaces a development plugin replaces its entries too.
const packages = usePluginPackages().packages
const pluginSidebar = computed<ClientPluginSidebarEntry[]>(() => {
  const installed = (packages.value ?? []).flatMap(pkg => pkg.sidebar.map(entry => ({ plugin: pkg.name, group: pkg.sidebarGroup, ...entry })))
  const builtIn = (useRuntimeConfig().public.pluginSidebar as ClientPluginSidebarEntry[]).filter(entry => !packages.value?.some(pkg => pkg.name === entry.plugin))
  return [...builtIn, ...installed]
})
const badges = ref<Record<string, number>>({})
/** Core screens with a count of new items (the forms inbox, decision 0025), next to the plugins' own. */
const coreBadges: { to: string, badge: string, requires: Action }[] = [
  { to: '/form-submissions', badge: '/api/forms/submissions/unread-count', requires: 'collections.forms.read' as Action },
  // What waits for the reviewer (decision 0037).
  { to: '/reviews', badge: '/api/reviews/count', requires: 'site.read' as Action }
]
async function loadBadges() {
  const entries = [...coreBadges, ...pluginSidebar.value.filter(entry => entry.badge).map(entry => ({ to: entry.to, badge: entry.badge!, requires: entry.requires as Action }))]
    .filter(entry => can(entry.requires))
  const counts = await Promise.all(entries.map(entry => $fetch<{ count: number }>(entry.badge).then(body => body.count, () => 0)))
  badges.value = Object.fromEntries(entries.map((entry, index) => [entry.to, counts[index]!]))
}
onMounted(() => void loadBadges())
// Counts follow the editor around the admin (reading messages lowers them).
watch(() => useRoute().fullPath, () => void loadBadges())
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
 * then a group for each plugin that names one (`admin.sidebar.group`, decision 0056), after core's groups.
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
  ...visible([
    ...content().map(link => (badges.value[String(link.to)] ? { ...link, badge: String(badges.value[String(link.to)]) } : link)),
    ...collectionLinks.value,
    aiChanges()
  ]),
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
            light="/shade-mark-ink.svg"
            dark="/shade-mark-white.svg"
            alt="SHADE"
            class="size-6 shrink-0"
          />
          <UColorModeImage
            v-else
            light="/shade-logo-ink.svg"
            dark="/shade-logo-white.svg"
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
          <DeployStatus :collapsed="collapsed" />
          <UserMenu :collapsed="collapsed" />
        </div>
      </template>
    </UDashboardSidebar>

    <UDashboardSearch :groups="groups" />

    <!-- A plugin's page is the plugin's own markup (decision 0056): its package's stylesheet applies there only. -->
    <PluginScope :plugin="pagePlugin">
      <slot />
    </PluginScope>
  </UDashboardGroup>
</template>
