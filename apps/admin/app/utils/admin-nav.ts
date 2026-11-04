/**
 * A core feature's place in the admin's sidebar (review API 6), declared in its `admin/nav.ts` the way a plugin declares
 * its sidebar entries (`admin.sidebar`): the layout gathers every feature's (modules/shade-features.ts) and shows those
 * the signed-in editor may use.
 */
export interface AdminNavEntry {
  /** `content` is what editors use every day; `admin` is running the instance, in the Admin group. */
  section: 'content' | 'admin'
  /** Its place in its section, lowest first. In `content`, the collections come at 50: below that before them, above after. */
  order: number
  /** A translation key. */
  label: string
  icon: string
  to: string
  /** Hidden unless the signed-in editor may perform this action. */
  requires?: string
  /** The API path of a count of new items, shown next to the entry: `{ count }`. */
  badge?: string
  /** A keyboard shortcut to the screen, `g` then a letter: `g-m`. */
  shortcut?: string
}

/** A feature's sidebar entries, typed. */
export const defineAdminNav = (entries: AdminNavEntry[]): AdminNavEntry[] => entries
