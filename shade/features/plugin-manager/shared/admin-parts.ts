import * as z from 'zod'
import type { Action } from '../../../platform/actions'
import type { PluginAction } from '../../../platform/plugins/define'

/*
 * Where a plugin appears in the admin (decision 0056): its pages and sidebar entries (decision 0044), a sidebar group of
 * its own, cards on the dashboard (`widgets`), panels beside the entry editor (`panels`) and sections of the Settings
 * screen (`settings`). The manifest's `admin` part, declared on `ShadePlugin` by the plugin manager's slot
 * (server/plugin-slot.ts), which checks it with `PluginAdminPart` below. Every screen part is a Vue file compiled like a
 * page (`shade-plugin build`) and shown only while the plugin is on; widgets and panels only to editors who may perform
 * their `requires`, settings sections only to admins. Browser-safe: the admin's screens use the types and views.
 */

/** A page of the plugin's own, at `path` (under `/plugins/<name>/`). `file` is a .vue file relative to the plugin's folder. */
export interface PluginAdminPage {
  path: string
  file: string
  name?: string
}

export interface PluginSidebarEntry<N extends string = string> {
  /** Translation key from the plugin's admin texts (`appointments.sidebar`); plain text also works. */
  label: string
  /** Iconify name, e.g. `i-lucide-inbox`. */
  icon: string
  /** Admin route, under `/plugins/<name>/`. */
  to: string
  /** Hidden unless the user can perform this action. */
  requires: PluginAction<N> | Action
  /** Badge endpoint (plugin route path) returning `{ count }`, e.g. unread submissions. */
  badge?: string
}

/** The plugin's own sidebar group (decision 0056), placed after core's groups, instead of "Extensions". */
export interface PluginSidebarGroup {
  /** Translation key from the plugin's admin texts, or plain text. */
  label: string
  /** Iconify name; `i-lucide-blocks` when left out. */
  icon?: string
}

/** How wide a dashboard card is: a third, two thirds or the whole width of the dashboard (on wide screens). */
export const WIDGET_SIZES = ['small', 'medium', 'large'] as const
export type PluginWidgetSize = (typeof WIDGET_SIZES)[number]

/** A card on the dashboard (decision 0056). Shown to editors who may perform `requires`, while the plugin is on. */
export interface PluginWidget<N extends string = string> {
  /** kebab-case, unique among the plugin's widgets. */
  id: string
  /** The card's heading: a translation key from the plugin's admin texts, or plain text. */
  label: string
  /** The card's .vue file, relative to the plugin's folder. It gets no props. */
  file: string
  requires: PluginAction<N> | Action
  /** `small` (the default), `medium` or `large`. */
  size?: PluginWidgetSize
}

/**
 * A panel beside the entry editor of the named collections (decision 0056): core's collections (not the pages, which
 * have the visual editor) or the plugin's own. It gets the entry to read (`PluginPanelProps`); whatever it changes goes
 * through the API, with the editor's own rights.
 */
export interface PluginPanel<N extends string = string> {
  id: string
  label: string
  file: string
  requires: PluginAction<N> | Action
  collections: readonly string[]
}

/**
 * A section of the Settings screen, as a tab of its own (decision 0056). Plugin configuration: shown to admins only,
 * whatever the plugin's own actions (Dimitri's rule: only admins do anything plugin-related), so it has no `requires`.
 */
export interface PluginSettingsSection {
  id: string
  label: string
  file: string
}

/** The manifest's `admin` part. */
export interface PluginAdmin<N extends string = string> {
  /** Admin pages, mounted at `path` (must start with `/plugins/<name>/`). */
  pages?: PluginAdminPage[]
  /**
   * Folder with the plugin's admin texts, one `<language>.json` per admin language (`en.json`, `nl.json`),
   * relative to the plugin's folder, e.g. `src/admin/locales`. Keys start with the plugin name.
   */
  locales?: string
  /** Sidebar entries, in "Extensions"; or in a group of the plugin's own: `{ group, entries }`. */
  sidebar?: PluginSidebarEntry<N>[] | { group: PluginSidebarGroup, entries: PluginSidebarEntry<N>[] }
  widgets?: PluginWidget<N>[]
  panels?: PluginPanel<N>[]
  settings?: PluginSettingsSection[]
}

/** What a panel gets: the entry it is shown beside, read-only, and its collection. */
export interface PluginPanelProps {
  collection: string
  /** The entry as last loaded or saved (its `id`, `data` and `meta`); read-only. Changes go through the API. */
  entry: { readonly id: string, readonly data: Readonly<Record<string, unknown>>, readonly meta: object }
}

/** What a settings section gets: the plugin's name. */
export interface PluginSettingsProps {
  plugin: string
}

const kebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const Id = z.string().max(60).regex(kebab, 'must be kebab-case')
const Label = z.string().trim().min(1).max(200)
const Requires = z.string().min(1).max(200)
/** A .vue file inside the plugin's folder: relative, forward slashes, no `..`. */
const VueFile = z.string().max(300).regex(/^(?:\.\/)?(?!\/)(?:(?!\.\.?\/)[\w.@-]+\/)*[\w.@-]+\.vue$/, 'must be a .vue file inside the plugin\'s folder')
const Icon = z.string().max(100).regex(/^i-[a-z0-9]+(-[a-z0-9]+)*$/, 'must be an Iconify name such as i-lucide-inbox')

const SidebarEntry = z.strictObject({ label: Label, icon: Icon, to: z.string().max(300), requires: Requires, badge: z.string().max(300).regex(/^\//, 'must be a path of one of the plugin\'s routes').optional() })

/**
 * The `admin` part as a manifest written in plain JavaScript must have it. Strict at every level: a key SHADE doesn't
 * know (a typo such as `requries`, or a part of a later SHADE) is refused, never ignored.
 */
export const PluginAdminPart = z.strictObject({
  pages: z.array(z.strictObject({ path: z.string().max(300), file: VueFile, name: z.string().max(100).optional() })).max(50).optional(),
  locales: z.string().max(300).optional(),
  sidebar: z.union([
    z.array(SidebarEntry).max(20),
    z.strictObject({ group: z.strictObject({ label: Label, icon: Icon.optional() }), entries: z.array(SidebarEntry).min(1).max(20) })
  ]).optional(),
  widgets: z.array(z.strictObject({ id: Id, label: Label, file: VueFile, requires: Requires, size: z.enum(WIDGET_SIZES).optional() })).max(20).optional(),
  panels: z.array(z.strictObject({ id: Id, label: Label, file: VueFile, requires: Requires, collections: z.array(z.string().max(100)).min(1).max(50) })).max(20).optional(),
  settings: z.array(z.strictObject({ id: Id, label: Label, file: VueFile })).max(10).optional()
})

/** The sidebar entries of an `admin` part, wherever they are written. */
export function sidebarEntriesOf<N extends string>(admin: PluginAdmin<N> | undefined): PluginSidebarEntry<N>[] {
  const sidebar = admin?.sidebar
  if (!sidebar) return []
  return Array.isArray(sidebar) ? sidebar : sidebar.entries
}

/** The plugin's own sidebar group, or null when its entries go in "Extensions". */
export function sidebarGroupOf(admin: PluginAdmin | undefined): { label: string, icon: string } | null {
  const sidebar = admin?.sidebar
  if (!sidebar || Array.isArray(sidebar)) return null
  return { label: sidebar.group.label, icon: sidebar.group.icon ?? 'i-lucide-blocks' }
}

/** Every .vue file the admin loads of a plugin (pages, widgets, panels, settings sections), once each: what is compiled. */
export function adminFilesOf(admin: PluginAdmin | undefined): string[] {
  return [...new Set([
    ...(admin?.pages ?? []).map(page => page.file),
    ...(admin?.widgets ?? []).map(widget => widget.file),
    ...(admin?.panels ?? []).map(panel => panel.file),
    ...(admin?.settings ?? []).map(section => section.file)
  ])]
}

/** A widget as the admin gets it: where its compiled module is. */
export interface PluginWidgetView {
  id: string
  label: string
  requires: string
  size: PluginWidgetSize
  module: string
}

export interface PluginPanelView {
  id: string
  label: string
  requires: string
  collections: string[]
  module: string
}

export interface PluginSettingsView {
  id: string
  label: string
  module: string
}

/** What the admin gets of a plugin's places (decision 0056), next to its pages and sidebar entries. */
export interface PluginAdminPartsView {
  sidebarGroup: { label: string, icon: string } | null
  widgets: PluginWidgetView[]
  panels: PluginPanelView[]
  /** Admins only (`plugins.manage`): empty for everyone else. */
  settings: PluginSettingsView[]
}

/**
 * The places of an `admin` part for the admin, with each file's module from `moduleOf` (an installed package's URL).
 * Settings sections only when `admin` is true: plugin configuration is for admins only.
 */
export function adminPartsView(part: PluginAdmin | undefined, moduleOf: (file: string) => string, admin: boolean): PluginAdminPartsView {
  return {
    sidebarGroup: sidebarGroupOf(part),
    widgets: (part?.widgets ?? []).map(widget => ({ id: widget.id, label: widget.label, requires: widget.requires, size: widget.size ?? 'small', module: moduleOf(widget.file) })),
    panels: (part?.panels ?? []).map(panel => ({ id: panel.id, label: panel.label, requires: panel.requires, collections: [...panel.collections], module: moduleOf(panel.file) })),
    settings: admin ? (part?.settings ?? []).map(section => ({ id: section.id, label: section.label, module: moduleOf(section.file) })) : []
  }
}
