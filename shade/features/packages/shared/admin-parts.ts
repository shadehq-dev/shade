import * as z from 'zod'
import type { FieldDescriptor } from '../../../modules/content/fields/index.ts'
import type { Action } from '../../../kernel/actions.ts'
import { NAV_SECTIONS, type NavSection } from '../../../modules/content/entries/shared/index.ts'
import type { InstalledModuleAction } from '../../../kernel/modules/define.ts'

/*
 * Where a module appears in the admin (decision 0012): its pages and sidebar entries (decision 0011), a sidebar group of
 * its own, cards on the dashboard (`widgets`), panels beside the entry editor (`panels`), panels on a contact of the
 * People screen (`contactPanels`, decision 0002 point 24.5), sections of the Settings
 * screen (`settings`), and the entry editor's and list's slots (`entryActions`, `entryChips`, `entryColumns`; E4). The manifest's `admin` part, declared on `ShadeModule` by the module manager's feature part
 * (server/manifest.ts), which checks it with `ModuleAdminPart` below. Every screen part is a Vue file compiled like a
 * page (`shade-module build`) and shown only while the module is on; widgets and panels only to editors who may perform
 * their `requires`, settings sections only to admins. Browser-safe: the admin's screens use the types and views.
 */

/**
 * A page of the module's own, at `path` (under `/modules/<name>/`). `file` is a .vue file relative to the module's
 * folder. A `fullScreen` page gets the whole window, without the admin's sidebar: it brings its own header, with a way
 * back (the website editor).
 */
export interface ModuleAdminPage {
  path: string
  file: string
  name?: string
  fullScreen?: boolean
}

export interface ModuleSidebarEntry<N extends string = string> {
  /** Translation key from the module's admin texts (`appointments.sidebar`); plain text also works. */
  label: string
  /** Iconify name, e.g. `i-lucide-inbox`. */
  icon: string
  /** Admin route, under `/modules/<name>/`. */
  to: string
  /** Hidden unless the user can perform this action. */
  requires: InstalledModuleAction<N> | Action
  /** Badge endpoint (module route path) returning `{ count }`, e.g. unread submissions. */
  badge?: string
  /**
   * Where the entry shows: `work` (the default), the main sidebar; `settings`, the settings area's Modules group, for
   * configuring the module.
   */
  area?: 'work' | 'settings'
  /**
   * The main sidebar's section it is listed in (decision 0012 point 12), or its group's; without one, it is under the
   * module's own title (or its group) after the sections. Not `inbox`: the Inbox is one row, fed by `admin.inbox`.
   */
  section?: ModuleNavSection
  /**
   * More words the admin's search (Ctrl+K) finds the entry by, not shown: translation keys from the module's admin texts,
   * or plain text, each one word or several separated by commas (`commerce.sidebar.ordersKeywords`: "invoice, sale").
   */
  keywords?: string[]
}

/** The title of the module's group in the main sidebar (decision 0012); without one, the module's own title. */
export interface ModuleSidebarGroup {
  /** Translation key from the module's admin texts, or plain text. */
  label: string
  /** Iconify name; `i-lucide-blocks` when left out. */
  icon?: string
  /** The section its entries are listed in, unless one names its own: the group's name gives way to the section's. */
  section?: ModuleNavSection
}

/** The main sidebar's sections a module's entries may be listed in: all but the Inbox, which is one row of its own. */
export type ModuleNavSection = Exclude<NavSection, 'inbox'>

/**
 * A source of the Inbox (decision 0012 point 12): what waits for the editor in the module, such as unread
 * submissions. The sidebar's Inbox row shows the total of every source's `count`, and the Inbox screen lists every
 * source's `items` by time, with a filter per source and a link to `to`, the module's own screen for all of it. Both
 * routes check the editor's rights themselves; the source shows only to editors who may perform `requires`.
 */
export interface ModuleInboxSource<N extends string = string> {
  id: string
  /** Its name on the Inbox screen and in the top bar's list: a translation key from the module's admin texts, or plain text. */
  label: string
  /** Iconify name, e.g. `i-lucide-inbox`. */
  icon: string
  requires: InstalledModuleAction<N> | Action
  /** One of the module's routes (`/unread-count`), under `/api/packages/<name>`, answering `{ count }`. */
  count: string
  /** One of the module's routes (`/inbox`), under `/api/packages/<name>`, answering `ModuleInboxItems`. */
  items: string
  /** Admin route under `/modules/<name>/`: the module's screen with all of it ("See all"). */
  to: string
}

/** One thing that waits, as an inbox source's `items` route answers it. */
export interface ModuleInboxItem {
  /** Unique within the source. */
  id: string
  /** What it is, in the editor's words: the sender's name, an order's number, an entry's title. */
  title: string
  /** A line under the title: the form's name, the amount. */
  detail?: string
  /** When it arrived (ISO 8601): the Inbox lists every source's items newest first. */
  at: string
  /** Admin route under `/modules/<name>/` that opens it; another is left out. */
  to: string
}

/** What an inbox source's `items` route answers: what waits, newest first, at most 20 (the rest under `to`). */
export interface ModuleInboxItems {
  items: ModuleInboxItem[]
}

/**
 * A source of the admin's search (decision 0012 point 12): what the module finds for what the team member types in the
 * search palette (Ctrl+K), such as orders by number or name. Its results are a group of their own; a source that
 * answers late (`SEARCH_SOURCE_TIMEOUT_MS`) or wrongly is left out. The route checks the team member's rights itself;
 * the source is asked only for team members who may perform `requires`.
 */
export interface ModuleSearchSource<N extends string = string> {
  id: string
  /** The group's name in the palette: a translation key from the module's admin texts, or plain text. */
  label: string
  /** Iconify name, e.g. `i-lucide-package`. */
  icon: string
  requires: InstalledModuleAction<N> | Action
  /** One of the module's routes (`/search`), under `/api/packages/<name>`, asked with `?q=` and answering `ModuleSearchItems`. */
  route: string
}

/** One thing found, as a search source's route answers it. */
export interface ModuleSearchItem {
  /** Unique within the source. */
  id: string
  /** What it is, in the team member's words: an order's number, a name. */
  title: string
  /** A line beside the title: the customer's name, the status. */
  detail?: string
  /** Admin route under `/modules/<name>/` that opens it; another is left out. */
  to: string
}

/** What a search source's route answers: the best matches first, at most `SEARCH_SOURCE_LIMIT`. */
export interface ModuleSearchItems {
  items: ModuleSearchItem[]
}

/** The most results the palette shows of one source. */
export const SEARCH_SOURCE_LIMIT = 5

/** How long the palette waits for one source before it leaves it out. */
export const SEARCH_SOURCE_TIMEOUT_MS = 1500

/**
 * How wide a dashboard card is on a 12-column grid (decision 0012 point 22): `small` 4 columns, `medium` 6, `wide` 12; on
 * narrow screens every card takes the full width.
 */
export const WIDGET_SIZES = ['small', 'medium', 'wide'] as const
export type ModuleWidgetSize = (typeof WIDGET_SIZES)[number]

/**
 * A dashboard card (decision 0012 point 22; decision 0012's widget). Shown to editors who may perform `requires`, while the
 * module is on, where their dashboard's layout places it.
 */
export interface ModuleWidget<N extends string = string> {
  /** kebab-case, unique among the module's widgets; the card's id is `<module>:<id>`. */
  id: string
  /** The card's heading: a translation key from the module's admin texts, or plain text. */
  label: string
  /** What it shows, for the list it is added from (Customize): a translation key or plain text. */
  description?: string
  /** The card's .vue file, relative to the module's folder. It gets its settings as the prop `settings`. */
  file: string
  requires: InstalledModuleAction<N> | Action
  /** Its default size: `small` (the default), `medium` or `wide`. */
  size?: ModuleWidgetSize
  /** The sizes it may take; all three when left out. */
  sizes?: ModuleWidgetSize[]
  /** Whether it is in the built-in default layout; default true. */
  inDefault?: boolean
  /** Its own settings (which form, which period), filled in on the dashboard and kept with the layout. */
  settings?: FieldDescriptor[]
}

/**
 * A panel beside the entry editor of the named collections (decision 0012): core's collections (not the pages, which
 * have the visual editor) or the module's own, or every collection when `collections` is left out (batch E4: the
 * editorial module's translations and comments). It gets the entry to read (`ModulePanelProps`); whatever it changes
 * goes through the API, with the editor's own rights.
 */
export interface ModulePanel<N extends string = string> {
  id: string
  label: string
  file: string
  requires: InstalledModuleAction<N> | Action
  collections?: readonly string[]
}

/**
 * A panel on a contact of the People screen (decision 0002 point 24.5): what the module keeps about that person (their
 * orders, their bookings). It gets the contact to read (`ModuleContactPanelProps`) and reads its own data through the
 * module's own routes, with the team member's rights; shown only to whom may perform `requires`, the module's read
 * action. Experimental.
 */
export interface ModuleContactPanel<N extends string = string> {
  id: string
  label: string
  file: string
  requires: InstalledModuleAction<N> | Action
}

/**
 * A panel on an organisation of the Organisations screen (decision 0009 point 28): what the module keeps for that
 * organisation (its orders, its addresses). It gets the organisation to read (`ModuleOrganisationPanelProps`) and reads
 * its own data through the module's own routes, with the team member's rights; shown only to whom may perform
 * `requires`, the module's read action. Experimental.
 */
export interface ModuleOrganisationPanel<N extends string = string> {
  id: string
  label: string
  file: string
  requires: InstalledModuleAction<N> | Action
}

/**
 * A section of the Settings screen, as a tab of its own (decision 0012). Module configuration: shown to admins only,
 * whatever the module's own actions (only admins do anything module-related), so it has no `requires`.
 */
export interface ModuleSettingsSection {
  id: string
  label: string
  file: string
}

/**
 * A button on every collection's list (experimental; the import module's Import and export, batch E5): a link to one of
 * the module's own pages, opened with `?collection=<slug>`. Shown to whoever sees the list (they may read the
 * collection); the page and its routes check the rest, with the editor's own rights. It runs nothing on the list.
 */
export interface ModuleListAction {
  label: string
  icon: string
  /** One of the module's pages (`/modules/<name>/…`). */
  to: string
}

/**
 * A component in core's entry editor (E4 point 3; experimental): `entryActions` sit next to Publish, `entryChips` in the
 * editor's status row. It gets `ModuleEntrySlotProps` and emits `changed` when it changed the entry (the editor loads
 * it again); whatever it changes goes through the API, with the editor's own rights. Shown on the named collections
 * (core's or the module's own), or on every collection with drafts when `collections` is left out, to editors who may
 * perform `requires`. The website editor mounts the same `entryActions` in its header.
 */
export interface ModuleEntrySlot<N extends string = string> {
  id: string
  file: string
  requires: InstalledModuleAction<N> | Action
  collections?: readonly string[]
}

/**
 * A column in core's entry list (E4 point 3; experimental). Core asks the module route
 * `GET <route>?collection=<slug>&ids=<a,b>` once per page, which answers `ModuleEntryColumnValues`, and shows each value
 * as a badge. With `filter`, the list offers its options; one chosen, core asks `GET <route>?collection=<slug>&filter=<value>`,
 * which answers `{ ids: string[] }` (at most 1000), and lists only those. The route checks the editor's rights itself.
 * Shown on the named collections, or on every collection with drafts, to editors who may perform `requires`.
 */
export interface ModuleEntryColumn<N extends string = string> {
  id: string
  /** The column's heading: a translation key from the module's admin texts, or plain text. */
  label: string
  /** One of the module's routes (`/translations/column`), under `/api/packages/<name>`. */
  route: string
  requires: InstalledModuleAction<N> | Action
  collections?: readonly string[]
  filter?: { label: string, options: readonly { value: string, label: string }[] }
}

/** The colours an entry column's badge may take (Nuxt UI's). */
export const ENTRY_COLUMN_COLORS = ['neutral', 'primary', 'success', 'warning', 'error', 'info'] as const

/** What an entry column's route answers for a page of ids: each id's badge (an id left out shows none). */
export interface ModuleEntryColumnValues {
  values: Record<string, { text: string, color?: (typeof ENTRY_COLUMN_COLORS)[number] }>
}

/** The manifest's `admin` part. */
export interface ModuleAdmin<N extends string = string> {
  /** Admin pages, mounted at `path` (must start with `/modules/<name>/`). */
  pages?: ModuleAdminPage[]
  /**
   * Folder with the module's admin texts, one `<language>.json` per admin language (`en.json`, `nl.json`),
   * relative to the module's folder, e.g. `src/admin/locales`. Keys start with the module name.
   */
  locales?: string
  /** Sidebar entries, under the module's title; or in a group named and iconed its own way: `{ group, entries }`. */
  sidebar?: ModuleSidebarEntry<N>[] | { group: ModuleSidebarGroup, entries: ModuleSidebarEntry<N>[] }
  widgets?: ModuleWidget<N>[]
  panels?: ModulePanel<N>[]
  contactPanels?: ModuleContactPanel<N>[]
  organisationPanels?: ModuleOrganisationPanel<N>[]
  settings?: ModuleSettingsSection[]
  listActions?: ModuleListAction[]
  /** Components next to Publish in the entry editor (experimental). */
  entryActions?: ModuleEntrySlot<N>[]
  /** Components in the entry editor's status row (experimental). */
  entryChips?: ModuleEntrySlot<N>[]
  /** Columns in core's entry list (experimental). */
  entryColumns?: ModuleEntryColumn<N>[]
  /** What waits for the editor, in the Inbox. */
  inbox?: ModuleInboxSource<N>[]
  /** What the admin's search finds in the module. */
  search?: ModuleSearchSource<N>[]
}

/** What a panel gets: the entry it is shown beside, read-only, and its collection. */
export interface ModulePanelProps {
  collection: string
  /** The entry as last loaded or saved (its `id`, `data` and `meta`); read-only. Changes go through the API. */
  entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }
}

/**
 * What an entry action or chip gets (E4 point 3; experimental): the editor's entry, read-only, its collection, whether
 * the editor may publish it and whether it has unsaved changes. It emits `changed` when it changed the entry.
 */
export interface ModuleEntrySlotProps extends ModulePanelProps {
  canPublish: boolean
  dirty: boolean
}

/** What a contact panel gets: the contact it is shown on, read-only (decision 0002 point 24). */
export interface ModuleContactPanelProps {
  contact: {
    readonly id: string
    readonly email: string
    /** When the person proved the address; null until then. */
    readonly confirmedAt: string | null
    readonly language: string | null
    readonly accountId: string | null
  }
}

/** What an organisation panel gets: the organisation it is shown on, read-only (decision 0009 point 28). */
export interface ModuleOrganisationPanelProps {
  organisation: {
    readonly id: string
    readonly name: string
  }
}

/** What a settings section gets: the module's name. */
export interface ModuleSettingsProps {
  plugin: string
}

const kebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const Id = z.string().max(60).regex(kebab, 'must be kebab-case')
const Label = z.string().trim().min(1).max(200)
const Requires = z.string().min(1).max(200)
/** A .vue file inside the module's folder: relative, forward slashes, no `..`. */
const VueFile = z.string().max(300).regex(/^(?:\.\/)?(?!\/)(?:(?!\.\.?\/)[\w.@-]+\/)*[\w.@-]+\.vue$/, 'must be a .vue file inside the plugin\'s folder')
const Icon = z.string().max(100).regex(/^i-[a-z0-9]+(-[a-z0-9]+)*$/, 'must be an Iconify name such as i-lucide-inbox')
/** A folder inside the module's folder (its admin texts): relative, forward slashes, no `.` or `..` segment. */
const Folder = z.string().max(300).regex(/^(?:\.\/)?(?:(?!\.{1,2}(?:\/|$))[\w.@-]+\/)*(?!\.{1,2}\/?$)[\w.@-]+\/?$/, 'must be a folder inside the plugin\'s folder')

// Their paths are checked with the module's name (`adminPathProblem`, server/manifest.ts).
const Section = z.enum(NAV_SECTIONS)
const SidebarEntry = z.strictObject({ label: Label, icon: Icon, to: z.string().max(300), requires: Requires, badge: z.string().max(300).optional(), area: z.enum(['work', 'settings']).optional(), section: Section.optional(), keywords: z.array(z.string().trim().min(1).max(200)).max(10).optional() })

const SlotCollections = z.array(z.string().max(100)).min(1).max(50)
const EntrySlot = z.strictObject({ id: Id, file: VueFile, requires: Requires, collections: SlotCollections.optional() })

/**
 * The `admin` part as a manifest written in plain JavaScript must have it. Strict at every level: a key SHADE doesn't
 * know (a typo such as `requries`, or a part of a later SHADE) is refused, never ignored.
 */
export const ModuleAdminPart = z.strictObject({
  pages: z.array(z.strictObject({ path: z.string().max(300), file: VueFile, name: z.string().max(100).optional(), fullScreen: z.boolean().optional() })).max(50).optional(),
  locales: Folder.optional(),
  sidebar: z.union([
    z.array(SidebarEntry).max(20),
    z.strictObject({ group: z.strictObject({ label: Label, icon: Icon.optional(), section: Section.optional() }), entries: z.array(SidebarEntry).min(1).max(20) })
  ]).optional(),
  widgets: z.array(z.strictObject({
    id: Id,
    label: Label,
    description: Label.optional(),
    file: VueFile,
    requires: Requires,
    size: z.enum(WIDGET_SIZES).optional(),
    sizes: z.array(z.enum(WIDGET_SIZES)).min(1).max(3).optional(),
    inDefault: z.boolean().optional(),
    // Field descriptors, typed by the SDK; checked again where the settings are saved (dashboard.ts).
    settings: z.array(z.looseObject({ kind: z.string().max(40), name: z.string().max(40) })).max(20).optional()
  })).max(20).optional(),
  panels: z.array(z.strictObject({ id: Id, label: Label, file: VueFile, requires: Requires, collections: z.array(z.string().max(100)).min(1).max(50).optional() })).max(20).optional(),
  contactPanels: z.array(z.strictObject({ id: Id, label: Label, file: VueFile, requires: Requires })).max(10).optional(),
  organisationPanels: z.array(z.strictObject({ id: Id, label: Label, file: VueFile, requires: Requires })).max(10).optional(),
  settings: z.array(z.strictObject({ id: Id, label: Label, file: VueFile })).max(10).optional(),
  // Their paths are checked with the module's name, as sidebar entries' are.
  listActions: z.array(z.strictObject({ label: Label, icon: Icon, to: z.string().max(300) })).max(5).optional(),
  entryActions: z.array(EntrySlot).max(10).optional(),
  entryChips: z.array(EntrySlot).max(10).optional(),
  // Their routes are checked with the module's name, as a badge's is.
  entryColumns: z.array(z.strictObject({
    id: Id,
    label: Label,
    route: z.string().max(300),
    requires: Requires,
    collections: SlotCollections.optional(),
    filter: z.strictObject({ label: Label, options: z.array(z.strictObject({ value: z.string().min(1).max(100), label: Label })).min(1).max(20) }).optional()
  })).max(5).optional(),
  // Their routes and links are checked with the module's name, as a badge's and a sidebar entry's are.
  inbox: z.array(z.strictObject({ id: Id, label: Label, icon: Icon, requires: Requires, count: z.string().max(300), items: z.string().max(300), to: z.string().max(300) })).max(5).optional(),
  search: z.array(z.strictObject({ id: Id, label: Label, icon: Icon, requires: Requires, route: z.string().max(300) })).max(5).optional()
})

const SearchItem = z.object({
  id: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  detail: z.string().max(300).optional(),
  to: z.string().max(300)
})
const InboxItem = SearchItem.extend({ at: z.iso.datetime({ offset: true }) })

/**
 * The first `max` items of a source's answer that have the right shape and a `to` that opens a page of its own
 * (`opens`): one left out makes room for the next, and reading stops once `max` are kept.
 */
function itemsOf<T extends { detail?: string | undefined, to: string }>(body: unknown, schema: z.ZodType<T>, opens: (to: string) => boolean, max: number) {
  const items = (body as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return []
  const kept: (Omit<T, 'detail'> & { detail?: string })[] = []
  for (const item of items) {
    if (kept.length === max) break
    const parsed = schema.safeParse(item)
    if (!parsed.success || !opens(parsed.data.to)) continue
    const { detail, ...rest } = parsed.data
    kept.push({ ...rest, ...(detail ? { detail } : {}) })
  }
  return kept
}

/** An admin route of core's own: one path from the admin's root, without `//`, `\`, `%` or `..`. */
const coreAdminPath = (path: string) => /^\/(?!\/)[^\s\\%]*$/.test(path) && !path.split(/[?#]/)[0]!.split('/').some(segment => segment === '.' || segment === '..')

/**
 * What waits of one inbox source, from its `items` route's answer: the items of the right shape whose `to` is one of
 * the module's admin pages (`adminPathProblem`), or for core's own (`plugin` null) an admin route, at most 20.
 * Anything else is left out, never shown.
 */
export function inboxItemsOf(body: unknown, plugin: string | null): ModuleInboxItem[] {
  return itemsOf(body, InboxItem, opensFor(plugin), 20)
}

/**
 * What one search source found, from its route's answer: the items of the right shape whose `to` is one of the
 * module's admin pages, or for core's own (`plugin` null) an admin route, at most `SEARCH_SOURCE_LIMIT`. Anything else
 * is left out, never shown.
 */
export function searchItemsOf(body: unknown, plugin: string | null): ModuleSearchItem[] {
  return itemsOf(body, SearchItem, opensFor(plugin), SEARCH_SOURCE_LIMIT)
}

/** Whether an item's `to` opens one of the module's admin pages, or for core's own (null) an admin route. */
const opensFor = (plugin: string | null) => (to: string) => plugin === null ? coreAdminPath(to) : !adminPathProblem('item', to, 'link', plugin)

/**
 * What is wrong with a path of the module's admin part, or null: `where` names it. Pages and sidebar links stay under
 * `/modules/<name>/`, and a badge is one of the module's routes; none has a `.` or `..` segment, an empty one (`//`),
 * a backslash or an escape (`%2e`), which a browser would resolve to another place (`/modules/x/../../accounts`). A link
 * may end in a query or a fragment; a page path may use the router's syntax for parameters (`:id`, `:id?`).
 */
export function adminPathProblem(where: string, path: string, kind: 'page' | 'link' | 'badge', plugin: string): string | null {
  const base = kind === 'badge' ? '/' : `/modules/${plugin}/`
  const what = kind === 'page' ? 'be under' : kind === 'link' ? 'link under' : 'be a path of one of the plugin\'s routes, under'
  const route = kind === 'page' ? path : path.split(/[?#]/)[0]!
  const rest = route.startsWith(base) ? route.slice(base.length) : null
  const segments = rest?.split('/') ?? []
  const allowed = kind === 'page' ? /^[\w~:()*+?.-]+$/ : /^[\w~:.-]+$/
  const bad = rest === null || !rest || /[\s\\%]/.test(path)
    || segments.some((segment, index) => segment === '.' || segment === '..' || (!segment && index < segments.length - 1) || (segment && !allowed.test(segment)))
  return bad ? `${where} must ${what} ${base} without "." or ".." segments, "//", "\\" or "%"` : null
}

/** The sidebar entries of an `admin` part, wherever they are written; an entry of the main sidebar takes its group's section. */
export function sidebarEntriesOf<N extends string>(admin: ModuleAdmin<N> | undefined): ModuleSidebarEntry<N>[] {
  const sidebar = admin?.sidebar
  if (!sidebar) return []
  if (Array.isArray(sidebar)) return sidebar
  const section = sidebar.group.section
  return section ? sidebar.entries.map(entry => (entry.section || entry.area === 'settings' ? entry : { ...entry, section })) : sidebar.entries
}

/** The module's own sidebar group, or null when its entries go under the module's title. */
export function sidebarGroupOf(admin: ModuleAdmin | undefined): { label: string, icon: string } | null {
  const sidebar = admin?.sidebar
  if (!sidebar || Array.isArray(sidebar)) return null
  return { label: sidebar.group.label, icon: sidebar.group.icon ?? 'i-lucide-blocks' }
}

/** Every .vue file the admin loads of a module (pages, widgets, panels, contact and organisation panels, settings sections, entry actions and chips), once each: what is compiled. */
export function adminFilesOf(admin: ModuleAdmin | undefined): string[] {
  return [...new Set([
    ...(admin?.pages ?? []).map(page => page.file),
    ...(admin?.widgets ?? []).map(widget => widget.file),
    ...(admin?.panels ?? []).map(panel => panel.file),
    ...(admin?.contactPanels ?? []).map(panel => panel.file),
    ...(admin?.organisationPanels ?? []).map(panel => panel.file),
    ...(admin?.settings ?? []).map(section => section.file),
    ...(admin?.entryActions ?? []).map(slot => slot.file),
    ...(admin?.entryChips ?? []).map(slot => slot.file)
  ])]
}

/** A widget as the admin gets it: where its compiled module is. */
export interface ModuleWidgetView {
  id: string
  label: string
  description?: string
  requires: string
  /** Its default size. */
  size: ModuleWidgetSize
  sizes: ModuleWidgetSize[]
  inDefault: boolean
  settings: FieldDescriptor[]
  module: string
}

export interface ModulePanelView {
  id: string
  label: string
  requires: string
  collections: string[]
  module: string
}

export interface ModuleContactPanelView {
  id: string
  label: string
  requires: string
  module: string
}

export interface ModuleOrganisationPanelView {
  id: string
  label: string
  requires: string
  module: string
}

/** An entry action or chip as the admin gets it. `collections` empty: every collection with drafts. */
export interface ModuleEntrySlotView {
  id: string
  requires: string
  collections: string[]
  module: string
}

/** An entry column as the admin gets it. `collections` empty: every collection with drafts. `route` is the module's own path. */
export interface ModuleEntryColumnView {
  id: string
  label: string
  route: string
  requires: string
  collections: string[]
  filter: { label: string, options: { value: string, label: string }[] } | null
}

/** A search source as the admin gets it. `route` is the module's own path. */
export interface ModuleSearchSourceView {
  id: string
  label: string
  icon: string
  requires: string
  route: string
}

/** An inbox source as the admin gets it. `count` and `items` are the module's own paths; `to` an admin route. */
export interface ModuleInboxSourceView {
  id: string
  label: string
  icon: string
  requires: string
  count: string
  items: string
  to: string
}

export interface ModuleSettingsView {
  id: string
  label: string
  module: string
}

/** What the admin gets of a module's places (decision 0012), next to its pages and sidebar entries. */
export interface ModuleAdminPartsView {
  sidebarGroup: { label: string, icon: string } | null
  widgets: ModuleWidgetView[]
  panels: ModulePanelView[]
  contactPanels: ModuleContactPanelView[]
  organisationPanels: ModuleOrganisationPanelView[]
  /** Admins only (`packages.manage`): empty for everyone else. */
  settings: ModuleSettingsView[]
  /** Buttons on every collection's list, each a link to a page of the module. */
  listActions: ModuleListAction[]
  /** The entry editor's and list's slots (E4; experimental). */
  entryActions: ModuleEntrySlotView[]
  entryChips: ModuleEntrySlotView[]
  entryColumns: ModuleEntryColumnView[]
  /** What waits for the editor, in the Inbox. */
  inbox: ModuleInboxSourceView[]
  /** What the admin's search finds in the module. */
  search: ModuleSearchSourceView[]
}

/**
 * The places of an `admin` part for the admin, with each file's module from `moduleOf` (a server package's URL).
 * Settings sections only when `admin` is true: module configuration is for admins only.
 */
export function adminPartsView(part: ModuleAdmin | undefined, moduleOf: (file: string) => string, admin: boolean): ModuleAdminPartsView {
  return {
    sidebarGroup: sidebarGroupOf(part),
    widgets: (part?.widgets ?? []).map(widget => ({
      id: widget.id,
      label: widget.label,
      ...(widget.description ? { description: widget.description } : {}),
      requires: widget.requires,
      size: widget.size ?? 'small',
      sizes: widget.sizes ? [...widget.sizes] : [...WIDGET_SIZES],
      inDefault: widget.inDefault ?? true,
      settings: [...(widget.settings ?? [])],
      module: moduleOf(widget.file)
    })),
    panels: (part?.panels ?? []).map(panel => ({ id: panel.id, label: panel.label, requires: panel.requires, collections: [...panel.collections ?? []], module: moduleOf(panel.file) })),
    contactPanels: (part?.contactPanels ?? []).map(panel => ({ id: panel.id, label: panel.label, requires: panel.requires, module: moduleOf(panel.file) })),
    organisationPanels: (part?.organisationPanels ?? []).map(panel => ({ id: panel.id, label: panel.label, requires: panel.requires, module: moduleOf(panel.file) })),
    settings: admin ? (part?.settings ?? []).map(section => ({ id: section.id, label: section.label, module: moduleOf(section.file) })) : [],
    listActions: (part?.listActions ?? []).map(action => ({ label: action.label, icon: action.icon, to: action.to })),
    entryActions: (part?.entryActions ?? []).map(slot => slotView(slot, moduleOf)),
    entryChips: (part?.entryChips ?? []).map(slot => slotView(slot, moduleOf)),
    entryColumns: (part?.entryColumns ?? []).map(column => ({
      id: column.id,
      label: column.label,
      route: column.route,
      requires: column.requires,
      collections: [...column.collections ?? []],
      filter: column.filter ? { label: column.filter.label, options: column.filter.options.map(option => ({ value: option.value, label: option.label })) } : null
    })),
    inbox: (part?.inbox ?? []).map(source => ({ id: source.id, label: source.label, icon: source.icon, requires: source.requires, count: source.count, items: source.items, to: source.to })),
    search: (part?.search ?? []).map(source => ({ id: source.id, label: source.label, icon: source.icon, requires: source.requires, route: source.route }))
  }
}

const slotView = (slot: ModuleEntrySlot, moduleOf: (file: string) => string): ModuleEntrySlotView =>
  ({ id: slot.id, requires: slot.requires, collections: [...slot.collections ?? []], module: moduleOf(slot.file) })

const PlaceNames = z.array(z.string().min(1).max(100)).max(100)

/**
 * Where a package's code shows in the admin besides its own pages (decision 0012): its dashboard widgets (by id), the
 * collections its entry panels sit beside, its panels on the People screen's contacts and on organisations, its settings sections, and
 * its entry actions, chips and columns (by id). `shade-module build` writes it into the
 * package, where the signature covers it, and the install consent lists it for information: these parts run with the
 * editor's own rights, as the module's pages do, so they reach no new data and nothing is asked again when an update
 * adds one. Unlike its pages they run without being opened: a widget whenever an editor who may see it opens the
 * dashboard. The API leaves out a package whose manifest shows in more places than its list says. Each list sorted,
 * without repeats; empty lists left out.
 */
export const ModuleAdminPlaces = z.strictObject({
  widgets: PlaceNames.optional(),
  panels: PlaceNames.optional(),
  contactPanels: PlaceNames.optional(),
  organisationPanels: PlaceNames.optional(),
  settings: PlaceNames.optional(),
  entryActions: PlaceNames.optional(),
  entryChips: PlaceNames.optional(),
  entryColumns: PlaceNames.optional()
})
export type ModuleAdminPlaces = z.infer<typeof ModuleAdminPlaces>

export const ADMIN_PLACE_KINDS = ['widgets', 'panels', 'contactPanels', 'organisationPanels', 'settings', 'entryActions', 'entryChips', 'entryColumns'] as const
export type AdminPlaceKind = (typeof ADMIN_PLACE_KINDS)[number]

const normalPlaces = (places: Partial<Record<AdminPlaceKind, readonly string[]>>): ModuleAdminPlaces => {
  const normal: ModuleAdminPlaces = {}
  for (const kind of ADMIN_PLACE_KINDS) {
    const names = [...new Set(places[kind] ?? [])].sort()
    if (names.length) normal[kind] = names
  }
  return normal
}

/** The places an `admin` part shows in (`ModuleAdminPlaces`). */
export function adminPlacesOf(admin: ModuleAdmin | undefined): ModuleAdminPlaces {
  return normalPlaces({
    widgets: (admin?.widgets ?? []).map(widget => widget.id),
    // `*`: a panel on every collection.
    panels: (admin?.panels ?? []).flatMap(panel => (panel.collections ? [...panel.collections] : ['*'])),
    contactPanels: (admin?.contactPanels ?? []).map(panel => panel.id),
    organisationPanels: (admin?.organisationPanels ?? []).map(panel => panel.id),
    settings: (admin?.settings ?? []).map(section => section.id),
    entryActions: (admin?.entryActions ?? []).map(slot => slot.id),
    entryChips: (admin?.entryChips ?? []).map(slot => slot.id),
    entryColumns: (admin?.entryColumns ?? []).map(column => column.id)
  })
}

/** What `places` has that `listed` doesn't (nothing when `listed` covers it). No list is an empty one. */
export function adminPlacesBeyond(places: ModuleAdminPlaces, listed: ModuleAdminPlaces | null | undefined): ModuleAdminPlaces {
  return normalPlaces(Object.fromEntries(ADMIN_PLACE_KINDS.map(kind => [kind, (places[kind] ?? []).filter(name => !listed?.[kind]?.includes(name))])))
}

/** True when `places` lists anything. */
export const hasAdminPlaces = (places: ModuleAdminPlaces): boolean => ADMIN_PLACE_KINDS.some(kind => !!places[kind]?.length)
