/**
 * A core feature's place in the admin's sidebar (review API 6), declared in its `admin/nav.ts` the way a plugin declares
 * its sidebar entries (`admin.sidebar`): the layout gathers every feature's (modules/shade-features.ts) and shows those
 * the signed-in editor may use.
 */
export interface AdminNavEntry {
  /**
   * Where it is (navigation rework N1): `work`, the main sidebar, what editors use every day; `settings`, the settings
   * area, running the instance, with a menu of its own.
   */
  area: 'work' | 'settings'
  /**
   * Its group in that area. Work: `inbox` (what waits, with counts) or `content` (after the collections). Settings:
   * `site`, `people`, `connections`, `plugins` or `records` (`SETTINGS_GROUPS`).
   */
  group: WorkGroup | SettingsGroup
  /** Its place in its group, lowest first. */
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
   * The core feature it belongs to (the folder it is declared in; set by modules/shade-features.ts): hidden while an admin
   * has that feature switched off (decision 0003 point 20.5).
   */
  feature?: string
}

export type WorkGroup = 'inbox' | 'content'
/** The settings area's groups, in the order its menu shows them. */
export const SETTINGS_GROUPS = ['site', 'team', 'accounts', 'connections', 'plugins', 'records'] as const
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

/** A feature's sidebar entries, typed. */
export const defineAdminNav = (entries: AdminNavEntry[]): AdminNavEntry[] => entries
