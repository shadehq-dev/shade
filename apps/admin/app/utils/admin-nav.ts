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
   * The core feature it belongs to (the folder it is declared in; set by modules/shade-features.ts): hidden while an admin
   * has that feature switched off (decision 0003 point 20.5).
   */
  feature?: string
}

/**
 * Where an entry is: a `section` of the main sidebar, what the team works on every day (`NAV_SECTIONS`, or `foot`, pinned
 * under them), or a `settings` group, running the instance, in the settings area's menu (`SETTINGS_GROUPS`).
 */
export type AdminNavEntry = AdminNavPlace & ({ section: NavSection | 'foot', settings?: never } | { settings: SettingsGroup, section?: never })

/**
 * The main sidebar's sections, in the order it shows them (decision 0012 point 12): named after the business's work, each
 * shown only when it holds something the team member may open. Home is the dashboard's link above them.
 */
export const NAV_SECTIONS = ['inbox', 'content', 'customers', 'sales', 'bookings', 'website', 'insights'] as const
export type NavSection = (typeof NAV_SECTIONS)[number]
/** The settings area's groups, in the order its menu shows them. */
export const SETTINGS_GROUPS = ['site', 'team', 'connections', 'plugins', 'records'] as const
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

/** A feature's sidebar entries, typed. */
export const defineAdminNav = (entries: AdminNavEntry[]): AdminNavEntry[] => entries
