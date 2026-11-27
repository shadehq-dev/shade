import type { NavSection } from '@shadestack/core/collections'

/**
 * A core feature's place in the admin's sidebar (review API 6), declared in its `admin/nav.ts` the way a plugin declares
 * its sidebar entries (`admin.sidebar`): the layout gathers every feature's (modules/shade-features.ts) and shows those
 * the signed-in editor may use.
 */
interface AdminNavPlace {
  /** Its place in its section or group, lowest first. */
  order: number
  /** A translation key. */
  label: string
  icon: string
  to: string
  /** Hidden unless the signed-in editor may perform this action. */
  requires?: string
  /**
   * Shown too to an editor whose role manages others (plugin roles: a plugin role with `manages`), without `requires`:
   * the Team screen, which shows them only the members they manage.
   */
  orManagesTeam?: true
  /** The API path of a count of new items, shown next to the entry: `{ count }`. */
  badge?: string
  /** A keyboard shortcut to the screen, `g` then a letter: `g-m`. */
  shortcut?: string
  /** `false`: reached another way (a tab of another screen), only in search. */
  inSidebar?: boolean
  /**
   * More words search (Ctrl+K) finds the screen by, not shown: translation keys, each text one word or several
   * separated by commas ("customer, client").
   */
  keywords?: string[]
  /**
   * The core feature it belongs to (the folder it is declared in; set by modules/shade-features.ts): hidden while an admin
   * has that feature switched off (decision 0003 point 20.5).
   */
  feature?: string
}

/**
 * Where an entry is: a `section` of the main sidebar, what the team works on every day (core's `NAV_SECTIONS`, or
 * `foot`, pinned under them), or a `settings` group, running the instance, in the settings area's menu
 * (`SETTINGS_GROUPS`).
 */
export type AdminNavEntry = AdminNavPlace & ({ section: Exclude<NavSection, 'inbox'> | 'foot', settings?: never } | { settings: SettingsGroup, section?: never })

/** The settings area's groups, in the order its menu shows them. */
export const SETTINGS_GROUPS = ['business', 'team', 'connections', 'plugins', 'records'] as const
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

/** A feature's sidebar entries, typed. */
export const defineAdminNav = (entries: AdminNavEntry[]): AdminNavEntry[] => entries

/**
 * A core feature's source of the Inbox (decision 0012 point 12), declared in its `admin/inbox.ts` the way a plugin
 * declares one (`admin.inbox`): what waits for the team member there, counted in the sidebar's Inbox row and listed on
 * the Inbox screen. The layout gathers every feature's (modules/shade-features.ts).
 */
export interface AdminInboxSource {
  id: string
  /** A translation key. */
  label: string
  icon: string
  /** Hidden unless the signed-in team member may perform this action. */
  requires?: string
  /** The API path of its count: `{ count }`. */
  count: string
  /** The API path of its items: `{ items: [{ id, title, detail?, at, to }] }`, newest first. */
  items: string
  /** The screen with all of it ("See all"). */
  to: string
  /** The core feature it belongs to (set by modules/shade-features.ts): hidden while that feature is switched off. */
  feature?: string
}

/** A feature's inbox sources, typed. */
export const defineAdminInbox = (sources: AdminInboxSource[]): AdminInboxSource[] => sources
