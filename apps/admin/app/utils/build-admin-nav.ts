import type { CommandPaletteGroup, NavigationMenuItem } from '@nuxt/ui'
import type { ComputedRef, InjectionKey } from 'vue'
import type { Action, InstalledModuleInfo, UntrustedModulePageLink } from '@shadestack/core/schema'
import type { ClientModuleSidebarEntry } from '~~/modules/shade-installed-modules'
import { NAV_SECTIONS, type NavSection } from '@shadestack/core/collections'
import { SETTINGS_GROUPS, type AdminNavEntry, type SettingsGroup } from './admin-nav.ts'
import { arrangeSidebarGroups } from './sidebar-groups.ts'

/** A collection as the sidebar needs it. */
export interface NavCollection {
  slug: string
  labels: { plural: string, singular?: string }
  /** One entry, edited at its own form: the link goes there, with no list above it. */
  singleton?: boolean
  admin?: { icon?: string, section?: NavSection }
}

/** Everything the admin's navigation is built from: what is installed, what is on, and what the team member may do. */
export interface AdminNavInput {
  /** Core features' entries (`admin/nav.ts`, gathered by modules/shade-modules.ts). */
  core: readonly AdminNavEntry[]
  /** Core features an admin switched off: their entries are gone (decision 0003 point 20.5). */
  offModules: readonly string[]
  /** Collections grouped by their `admin.group`, the ungrouped ones under one name (useCollections). */
  collectionGroups: readonly { label: string, collections: readonly NavCollection[] }[]
  /** Modules' sidebar entries (useModuleContributions). */
  moduleSidebar: readonly ClientModuleSidebarEntry[]
  /** The module catalog, for the settings area's Modules group; empty for whoever may not manage modules. */
  catalog: readonly Pick<InstalledModuleInfo, 'name' | 'enabled' | 'settings'>[]
  /** Modules with settings sections of their own (useModuleParts). */
  settingsSectionModules: readonly string[]
  /** Untrusted modules' admin pages; empty for whoever may not manage modules. */
  modulePages: readonly UntrustedModulePageLink[]
  /** Counts of new items, by the entry's `to`. */
  badges: Readonly<Record<string, number>>
  /** The Inbox's sources, core's and the modules' (useInboxSources). */
  inboxSources: readonly InboxSource[]
  /** What waits in each source, by its `key`. */
  inboxCounts: Readonly<Record<string, number>>
  /** The pages the team member pinned (admin paths), in order: the ones that no longer lead to a page they may open are left out. */
  pinned?: readonly string[]
  can: (action: Action) => boolean
  /** The team member's role manages others (module roles): they see the Team screen too. */
  managesTeam: boolean
  /** The admin's texts: `has` for a key that may be plain text instead (modules' labels). */
  texts: { t: (key: string, values?: Record<string, string>) => string, has: (key: string) => boolean }
  locale: string
  /** A module's title in the admin's language (useModuleTitle). */
  moduleTitle: (name: string) => string
  /** What choosing a link does besides going there: the phone's menu closes. */
  onSelect: () => void
}

/** Whether a link inside these rows, at any depth, has a count above nought. */
const hasWaiting = (items: readonly NavigationMenuItem[]): boolean => items.some(item => (item.children?.length ? hasWaiting(item.children) : Number(item.badge) > 0))

/**
 * Marks each group row (a section, a collection group, a module's group) with `waiting` when a link inside it has a count
 * above nought, so the row shows a dot and no number. The Inbox row keeps its own total.
 */
function markWaiting(items: NavigationMenuItem[]): NavigationMenuItem[] {
  return items.map(item => (item.children?.length ? { ...item, children: markWaiting(item.children), ...(hasWaiting(item.children) ? { waiting: true } : {}) } : item))
}

/** The settings area's groups, each with the links this team member may open, in the menu's order. */
export interface SettingsNavGroup {
  group: SettingsGroup
  /** The settings menu's links. */
  links: NavigationMenuItem[]
  /** The settings home's cards and search's items: the links, and in Your business also General's own sections. */
  cards: NavigationMenuItem[]
}

/** Keywords of General's own sections (the settings home's cards), by their place: translation keys. */
const SETTINGS_CARD_KEYWORDS: readonly (readonly [string, string])[] = [
  ['/settings#site', 'app.search.keywords.site'],
  ['/settings#languages', 'app.search.keywords.languages'],
  ['/settings#seo', 'app.search.keywords.seo'],
  ['/settings#retention', 'app.search.keywords.retention'],
  ['/settings#maintenance', 'app.search.keywords.maintenance']
]

/**
 * The sections, each one row with a chevron that opens a view of its own (its Back row, then the section's links): by
 * key, with the row's icon. A section holding nothing this team member may open has no row.
 */
export const VIEW_SECTIONS: Record<Exclude<NavSection, 'inbox'>, string> = {
  content: 'i-lucide-files',
  customers: 'i-lucide-users',
  sales: 'i-lucide-shopping-bag',
  bookings: 'i-lucide-calendar-days',
  website: 'i-lucide-globe',
  insights: 'i-lucide-chart-no-axes-column'
}

/** The row that holds the work pages of modules naming no section: a view with a group per module under its title. */
export const MORE_SECTION = 'section:more'

/** The settings home: every settings screen as a card, in the menu's groups, with a filter. */
export const SETTINGS_HOME = '/settings-home'

/** The navigation the layout builds, for the pages that show part of it (the settings home). */
export const ADMIN_NAV: InjectionKey<ComputedRef<AdminNav>> = Symbol('admin-nav')

export interface AdminNav {
  /** The main sidebar: Home, the Inbox, one row per section that holds something, then More (modules' pages with no section). */
  work: NavigationMenuItem[]
  /** What the Content section holds (its collection groups, then its screens): the phone's Content tab. */
  content: NavigationMenuItem[]
  /** Pinned under the main sidebar, never scrolled away: the Trash, then the Settings link when there is a settings page. */
  foot: NavigationMenuItem[]
  /** The settings area's groups, empty ones left out. */
  settingsGroups: SettingsNavGroup[]
  /** The settings area's menu: "Back to work", "All settings" (the settings home), then each group under its name. */
  settingsMenu: NavigationMenuItem[]
  /** Where the Settings link leads, the settings home, or undefined when there is no settings page for this team member. */
  settingsHome: string | undefined
  /**
   * Search (Ctrl+K): every screen of both places, screens reached another way, and the site's settings cards, each
   * found by its name and its keywords; then Create, the screens that make something new.
   */
  search: CommandPaletteGroup[]
  /** The pages that can be pinned (links of the sections and of More, not the Inbox), by path with the page's name. */
  pinnable: { to: string, label: string }[]
  /** Core's entries that are on, in order: their keyboard shortcuts and badges. */
  core: AdminNavEntry[]
  /** The Inbox's sources this team member may see, with their names in the admin's language and their counts. */
  inbox: InboxSourceView[]
  /** What waits: the sources with a count above nought (the top bar's bell), each opening the Inbox at it. */
  waiting: WaitingItem[]
}

/**
 * A source of the Inbox (decision 0012 point 12): core's (`admin/inbox.ts`) or a module's (`admin.inbox`), with the
 * API addresses of its count and items.
 */
export interface InboxSource {
  /** Unique among all sources: `core:<id>` or `<module>:<id>`. */
  key: string
  /** The module it is of, or null for core's: its items may only open that module's pages. */
  plugin: string | null
  /** A translation key, or a module's plain text. */
  label: string
  icon: string
  requires?: string
  count: string
  items: string
  /** The screen with all of it. */
  to: string
  /** Core's: the feature it belongs to, hidden while that feature is switched off. */
  feature?: string
}

/** A source as the Inbox screen and the bell show it. */
export interface InboxSourceView extends InboxSource {
  /** Its name in the admin's language. */
  name: string
  waiting: number
}

/** A source of the Inbox with what waits there. */
export interface WaitingItem {
  label: string
  icon: string | undefined
  to: string
  count: number
}

/** The Inbox screen. */
export const INBOX_SCREEN = '/inbox'

/** Where a screen is in the navigation: the section or group's name, and the screen's own link (the top bar's breadcrumbs). */
export interface AdminPlace {
  place?: string
  screen?: { label: string, to: string }
}

interface SidebarLink extends NavigationMenuItem {
  /** Hidden unless the signed-in team member may perform this action. */
  requires?: Action
  /** Shown too to a team member whose role manages others (module roles). */
  orManagesTeam?: true
}

/**
 * The admin's navigation: two places, work (the main sidebar with what editors use every day)
 * and settings (running the instance, with a menu of its own), and search over both. Pure: the layout gathers the
 * input and renders the result.
 */
export function buildAdminNav(input: AdminNavInput): AdminNav {
  const { t, has } = input.texts
  const textOf = (text: string) => (has(text) ? t(text) : text)
  const badge = (to: string) => (input.badges[to] ? { badge: String(input.badges[to]) } : {})
  const label = (text: string): NavigationMenuItem => ({ label: text, type: 'label' })

  const core = input.core.filter(entry => !entry.feature || !input.offModules.includes(entry.feature)).sort((a, b) => a.order - b.order)
  const coreLink = (entry: AdminNavEntry): SidebarLink => ({
    label: t(entry.label),
    icon: entry.icon,
    to: entry.to,
    requires: entry.requires as Action | undefined,
    ...(entry.orManagesTeam ? { orManagesTeam: true as const } : {}),
    ...badge(entry.to)
  })
  const inSection = (section: NavSection | 'foot') => core.filter(entry => entry.section === section)
  const inGroup = (group: SettingsGroup) => core.filter(entry => entry.settings === group)
  const inSidebar = (entries: AdminNavEntry[]) => entries.filter(entry => entry.inSidebar !== false).map(coreLink)
  const moduleLink = (entry: ClientModuleSidebarEntry): SidebarLink => ({ label: textOf(entry.label), icon: entry.icon, to: entry.to, requires: entry.requires as Action, ...badge(entry.to) })
  /** Each screen's keywords in the admin's language, by its `to`: one text may hold several, separated by commas. */
  const keywordsOf = (keys: readonly string[] | undefined) => (keys ?? []).flatMap(key => textOf(key).split(',')).map(word => word.trim()).filter(Boolean)
  const keywords = new Map<string, string[]>([
    ...core.map(entry => [entry.to, keywordsOf(entry.keywords)] as const),
    ...input.moduleSidebar.map(entry => [entry.to, keywordsOf(entry.keywords)] as const),
    ...SETTINGS_CARD_KEYWORDS.map(([to, key]) => [to, keywordsOf([key])] as const)
  ].filter(([, words]) => words.length))

  /** The links this team member may open, each closing the phone's menu when chosen. */
  const visible = (items: SidebarLink[]): NavigationMenuItem[] => items
    .filter(item => !item.requires || input.can(item.requires) || (item.orManagesTeam && input.managesTeam))
    .map(({ requires: _requires, orManagesTeam: _manages, ...item }) => ({ ...item, onSelect: input.onSelect }))

  // Collections: one in a section is a link there; the others are in Content, grouped by `admin.group`, a group with
  // nothing to read left out.
  const readable = (collection: NavCollection) => input.can(`collections.${collection.slug}.read` as Action)
  const collectionLink = (collection: NavCollection): NavigationMenuItem => ({ label: collection.labels.plural, icon: collection.admin?.icon, to: `/collections/${collection.slug}${collection.singleton ? '/singleton' : ''}` })
  const collectionLinks: SidebarLink[] = input.collectionGroups.map(group => ({
    label: group.label,
    icon: 'i-lucide-database',
    value: `collections:${group.label}`,
    children: group.collections.filter(collection => !collection.admin?.section && readable(collection)).map(collectionLink)
  })).filter(group => group.children.length > 0)
  const collectionsIn = (section: NavSection) => input.collectionGroups
    .flatMap(group => group.collections.filter(collection => collection.admin?.section === section && readable(collection)))
    .map(collection => ({ ...collectionLink(collection), onSelect: input.onSelect }))

  // Modules' work pages: one in a section is a link in that section's view; the others are a group each, under the
  // module's own title or the group it names (decision 0012), in the More view.
  const workEntries = input.moduleSidebar.filter(entry => (entry.area ?? 'work') === 'work' && !entry.section)
  const moduleEntriesIn = (section: NavSection) => visible(input.moduleSidebar.filter(entry => (entry.area ?? 'work') === 'work' && entry.section === section).map(moduleLink))
  const moduleGroups: NavigationMenuItem[] = [...new Set(workEntries.map(entry => entry.plugin))].flatMap((plugin) => {
    const entries = workEntries.filter(entry => entry.plugin === plugin)
    const group = entries.find(entry => entry.group)?.group
    const links = visible(entries.map(moduleLink))
    return links.length ? [{ label: group ? textOf(group.label) : input.moduleTitle(plugin), icon: group?.icon ?? 'i-lucide-blocks', children: links }] : []
  })
  const arranged = arrangeSidebarGroups(visible(collectionLinks), moduleGroups, input.onSelect)

  // Home, then each section as a row that opens its view, left out while it holds nothing this team member may open: the
  // collections in it (Content also has those without a section, in their groups), core's screens, then the modules'.
  // The modules' groups with no section are the More view, after the sections.
  const linksIn = (section: NavSection) => [...(section === 'content' ? arranged.content : []), ...collectionsIn(section), ...visible(inSidebar(inSection(section))), ...moduleEntriesIn(section)]
  // The Inbox is one row of its own, like Home (its name is the section's), with the total of what waits in every source this team member may see.
  const inbox: InboxSourceView[] = input.inboxSources
    .filter(source => (!source.requires || input.can(source.requires as Action)) && !(source.feature && input.offModules.includes(source.feature)))
    .map(source => ({ ...source, name: textOf(source.label), waiting: input.inboxCounts[source.key] ?? 0 }))
  const total = inbox.reduce((sum, source) => sum + source.waiting, 0)
  const inboxRow: NavigationMenuItem[] = inbox.length
    ? [{ label: t('app.nav.sections.inbox'), icon: 'i-lucide-inbox', to: INBOX_SCREEN, ...(total ? { badge: String(total) } : {}), onSelect: input.onSelect }]
    : []
  const content = linksIn('content')
  const flat = (items: NavigationMenuItem[]): NavigationMenuItem[] => items.flatMap(item => item.children?.length ? flat(item.children) : item.type === 'label' || !item.to ? [] : [item])
  const sections = NAV_SECTIONS.flatMap((section) => {
    if (section === 'inbox') return inboxRow
    const links = section === 'content' ? content : linksIn(section)
    if (!links.length) return []
    return [{ label: t(`app.nav.sections.${section}`), icon: VIEW_SECTIONS[section], value: `section:${section}`, children: links }]
  })
  // Modules' pages that name no section share one row after the sections: a group per module under its title, even for one.
  const more: NavigationMenuItem[] = arranged.plugins.length ? [{ label: t('app.nav.more'), icon: 'i-lucide-ellipsis', value: MORE_SECTION, children: arranged.plugins }] : []
  const waiting: WaitingItem[] = inbox
    .filter(source => source.waiting > 0)
    .map(source => ({ label: source.name, icon: source.icon, to: `${INBOX_SCREEN}?source=${encodeURIComponent(source.key)}`, count: source.waiting }))
  const home = visible([{ label: t('app.nav.home'), icon: 'i-lucide-house', to: '/', exact: true }])
  const base = [...sections, ...more]
  // Pinned pages: flat rows under the Inbox (right after Home when there is none), each the page's own link; a pin that
  // leads to no page this team member may open (a role changed, a module is off) is left out here, not an error.
  const baseLinks = flat(base)
  const pinnable = [...new Map(baseLinks
    .flatMap(({ to, label }) => typeof to === 'string' && !/[#?]/.test(to) && to !== INBOX_SCREEN ? [[to, { to, label: String(label) }] as const] : [])).values()]
  const pinnedRows = (input.pinned ?? []).flatMap((to) => {
    const link = baseLinks.find(item => item.to === to)
    return link && pinnable.some(page => page.to === to) ? [{ ...link, pinned: true }] : []
  })
  const afterInbox = base.findIndex(row => row.to === INBOX_SCREEN) + 1
  const work = markWaiting([...home, ...base.slice(0, afterInbox), ...pinnedRows, ...base.slice(afterInbox)])
  // Search lists each page once: the pinned rows are copies.
  const worked = markWaiting([...home, ...base])

  // The settings area: core's entries per group; Modules also lists the settings of each module that is on, untrusted
  // modules' pages and modules' settings entries.
  const modulePlaces: SidebarLink[] = [
    ...input.catalog
      .filter(plugin => plugin.enabled && (plugin.settings || input.settingsSectionModules.includes(plugin.name)))
      .map(plugin => ({ label: input.moduleTitle(plugin.name), icon: 'i-lucide-sliders-horizontal', to: `/plugin-settings/${plugin.name}`, requires: 'packages.manage' as Action })),
    ...input.modulePages.map(page => ({
      label: (input.locale === 'nl' ? page.title.nl : undefined) ?? page.title.en,
      icon: page.icon,
      to: `/plugin-pages/${page.plugin}/${page.slug}`,
      requires: 'packages.manage' as Action
    })),
    ...input.moduleSidebar.filter(entry => entry.area === 'settings').map(moduleLink)
  ]
  // General's own sections (Site, Languages, SEO…), each a card of Your business on the settings home and found by name
  // in search, opened at its place.
  const settingsCards: NavigationMenuItem[] = input.can('settings.read')
    ? [
        { label: t('settings.settings.site.title'), icon: 'i-lucide-globe', to: '/settings#site' },
        { label: t('settings.settings.languages.title'), icon: 'i-lucide-languages', to: '/settings#languages' },
        { label: t('settings.settings.seo.title'), icon: 'i-lucide-search', to: '/settings#seo' },
        { label: t('contentDelivery.frontends.title'), icon: 'i-lucide-monitor-smartphone', to: '/settings#frontends' },
        { label: t('retention.title'), icon: 'i-lucide-calendar-clock', to: '/settings#retention' },
        ...(input.can('errors.read') ? [{ label: t('errors.alerts.settings.title'), icon: 'i-lucide-bell', to: '/settings#security-alerts' }] : []),
        ...(input.can('modules.manage') ? [{ label: t('settings.modules.title'), icon: 'i-lucide-toggle-right', to: '/settings#modules' }] : []),
        ...(input.can('maintenance.manage') ? [{ label: t('settings.maintenance.title'), icon: 'i-lucide-construction', to: '/settings#maintenance' }] : []),
        { label: t('limits.title'), icon: 'i-lucide-gauge', to: '/settings#usage' }
      ]
    : []
  const settingsGroups = SETTINGS_GROUPS
    .map((group) => {
      const links = visible([...inSidebar(inGroup(group)), ...(group === 'plugins' ? modulePlaces : [])])
      return { group, links, cards: [...links, ...(group === 'business' ? settingsCards : [])] }
    })
    .filter(group => group.links.length > 0)
  const settingsHome = settingsGroups.length ? SETTINGS_HOME : undefined
  const trash = visible(inSidebar(inSection('foot')))
  const foot = [
    ...trash,
    ...(settingsHome ? [{ label: t('app.nav.settingsArea'), icon: 'i-lucide-settings', to: settingsHome, onSelect: input.onSelect }] : [])
  ]
  const settingsMenu: NavigationMenuItem[] = [
    { label: t('app.nav.backToWork'), icon: 'i-lucide-arrow-left', to: '/', onSelect: input.onSelect },
    ...(settingsHome ? [{ label: t('app.nav.allSettings'), icon: 'i-lucide-layout-grid', to: settingsHome, exact: true, onSelect: input.onSelect }] : []),
    ...settingsGroups.flatMap(group => [label(t(`app.nav.groups.${group.group}`)), ...group.links])
  ]

  const searchItems = (items: NavigationMenuItem[]) => items.map(({ label, icon, to }) => ({
    label,
    icon: typeof icon === 'string' ? icon : undefined,
    to: typeof to === 'string' ? to : undefined,
    ...(typeof to === 'string' && keywords.has(to) ? { keywords: keywords.get(to) } : {})
  }))
  // Create: each collection the team member may add to (a singleton has its one entry already), then core's own. Each
  // opens the screen that does it; nothing is made from the palette.
  const creatable = input.collectionGroups.flatMap(group => group.collections)
    .filter(collection => !collection.singleton && input.can(`collections.${collection.slug}.create` as Action))
  const create = [
    ...creatable.map(collection => ({ label: t('app.search.newEntry', { name: collection.labels.singular ?? collection.labels.plural }), icon: collection.admin?.icon ?? 'i-lucide-plus', to: `/collections/${collection.slug}/new` })),
    ...(input.can('team.manage') ? [{ label: t('app.search.newTeamMember'), icon: 'i-lucide-user-plus', to: '/team?new=1' }] : []),
    ...(input.can('media.upload') && !input.offModules.includes('media') ? [{ label: t('app.search.uploadMedia'), icon: 'i-lucide-upload', to: '/media' }] : [])
  ]
  const search: CommandPaletteGroup[] = [
    { id: 'work', label: t('app.nav.content'), items: searchItems([...flat(worked), ...trash, ...visible(core.filter(entry => entry.section && entry.inSidebar === false).map(coreLink))]) },
    ...settingsGroups.map(group => ({
      id: `settings-${group.group}`,
      label: `${t('app.nav.settingsArea')}: ${t(`app.nav.groups.${group.group}`)}`,
      items: searchItems(group.cards)
    })),
    { id: 'create', label: t('app.search.create'), items: create }
  ].filter(group => group.items.length > 0)

  return { work, content, foot, settingsGroups, settingsMenu, settingsHome, search, pinnable, core, inbox, waiting }
}

/** Whether a path is in the settings area: its home, one of its entries' screens or under one, a module's settings or page. */
export function inSettingsArea(path: string, settingsGroups: readonly SettingsNavGroup[]): boolean {
  const under = (to: string) => path === to || (to !== '/plugins' && path.startsWith(`${to}/`))
  return path === SETTINGS_HOME || settingsGroups.some(group => group.links.some(link => typeof link.to === 'string' && under(link.to)))
    || path.startsWith('/plugin-settings/') || path.startsWith('/plugin-pages/')
}

const PLUGINS_SCREEN = '/plugins'

/**
 * The place of a path in the navigation: the link that leads to it or to the screen it is under (the longest that
 * fits), with the name of the section, group or settings group that link is in. Home has none.
 */
export function placeOf(path: string, nav: Pick<AdminNav, 'work' | 'settingsMenu'>): AdminPlace {
  let found: AdminPlace = {}
  let length = 0
  const walk = (items: readonly NavigationMenuItem[], place: string | undefined) => {
    let current = place
    for (const item of items) {
      if (item.type === 'label') current = String(item.label)
      else if (item.children?.length) walk(item.children, String(item.label))
      // A pinned row is a copy of a page that has its place in a section.
      else if (!('pinned' in item)) {
        const to = typeof item.to === 'string' ? item.to.split('#')[0]! : ''
        // A module's own pages (/plugins/<name>/…) are not items of core's Modules screen (/plugins).
        const above = path.startsWith(`${to}/`) && to !== PLUGINS_SCREEN
        if (to && to !== '/' && to.length > length && (path === to || above)) {
          length = to.length
          found = { ...(current ? { place: current } : {}), screen: { label: String(item.label), to } }
        }
      }
    }
  }
  walk(nav.work, undefined)
  walk(nav.settingsMenu, undefined)
  return found
}

/** A tab of the phone's bottom bar that stands for a place: Search and Menu open something instead. */
export type BottomTab = 'home' | 'inbox' | 'content'

/**
 * The bottom bar's tab for a path: Home, the Inbox, or Content when the screen the path is at or under (the same
 * longest match as its place, `placeOf`) is one of Content's links, at any depth; else none.
 */
export function bottomTabOf(path: string, nav: Pick<AdminNav, 'work' | 'settingsMenu' | 'content'>): BottomTab | undefined {
  if (path === '/') return 'home'
  if (path === INBOX_SCREEN || path.startsWith(`${INBOX_SCREEN}/`)) return 'inbox'
  const screen = placeOf(path, nav).screen
  const linksOf = (items: readonly NavigationMenuItem[]): string[] => items.flatMap(item => item.children?.length
    ? linksOf(item.children)
    : typeof item.to === 'string' ? [item.to.split('#')[0]!] : [])
  return screen && linksOf(nav.content).includes(screen.to) ? 'content' : undefined
}

/** A screen to go back to, by its label and address. */
export type AdminScreen = NonNullable<AdminPlace['screen']>

/**
 * What a screen's top bar shows: its place, and the screen above it to go back to. A screen may name that screen
 * itself (`declared`), when its address doesn't say it (an import of a collection, a tab's item), or `null` for none
 * (a tab beside its siblings); its place is then the place of the screen it names.
 */
export function topBarOf(path: string, nav: Pick<AdminNav, 'work' | 'settingsMenu'>, declared?: AdminScreen | null): { place?: string, parent?: AdminScreen } {
  const found = placeOf(declared ? declared.to : path, nav)
  const parent = declared === undefined ? (found.screen && found.screen.to !== path ? found.screen : undefined) : declared ?? undefined
  return { ...(found.place ? { place: found.place } : {}), ...(parent ? { parent } : {}) }
}

/** The site's address as a link, only over http or https. */
export function siteLink(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}
