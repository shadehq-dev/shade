import * as z from 'zod'

/*
 * Visitor groups as the admin sees them (decision 0070): the groups plugins declare, and a visitor's memberships.
 * Plugins declare groups in their manifests (`visitorGroups`); admins give and take them on the visitor's screen.
 */

/** A plugin's group an admin can give, with what it gives and the rows it can be given for. */
export interface VisitorGroupOption {
  /** As stored: `<plugin>:<group>`. */
  group: string
  plugin: string
  name: string
  /** Every ability it gives, those of the groups it includes too: `<plugin>.<ability>`. */
  abilities: string[]
  includes: string[]
  /** The groups its members may give and take themselves. */
  assigns: string[]
  /** Its scope table's name (`locations`), or null for a group given as it is. */
  scope: string | null
  /** The rows of its scope table (by their name or title), at most 200. */
  scopes: { id: string, label: string }[]
}

/** One of a visitor's groups. */
export interface VisitorMembership {
  id: string
  group: string
  /** False for a group of a plugin that is not loaded: it gives nothing, and can be taken. */
  known: boolean
  /**
   * True when its group's scope changed since it was given (a scope added, removed or on another table): it gives
   * nothing, and can be taken.
   */
  outdated: boolean
  scope: string | null
  scopeLabel: string | null
  /** An admin or a visitor whose group assigns it; null when that account is gone. */
  givenBy: { kind: 'admin' | 'visitor', name: string | null } | null
  createdAt: string
}

/** What an admin gives: a group, for one of its scope's rows when it has a scope. */
export const GiveVisitorGroupInput = z.strictObject({
  group: z.string().min(3).max(200),
  scope: z.string().trim().min(1).max(200).nullable().optional()
})
export type GiveVisitorGroupInput = z.infer<typeof GiveVisitorGroupInput>
