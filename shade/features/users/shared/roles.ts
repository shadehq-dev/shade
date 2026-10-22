import * as z from 'zod'

/*
 * User roles as the admin sees them (decision 0011): the roles plugins declare, and a user's memberships. Plugins
 * declare roles in their manifests (`users.roles`); admins give and take them on the user's screen.
 */

/** A plugin's role an admin can give, with what it gives and the rows it can be given for. */
export interface UserRoleOption {
  /** As stored: `<plugin>:<role>`. */
  role: string
  plugin: string
  name: string
  /** Every ability it gives, those of the roles it includes too: `<plugin>.<ability>`. */
  abilities: string[]
  includes: string[]
  /** The roles its members may give and take themselves. */
  canGive: string[]
  /** Its scope table's name (`locations`), or null for a role given as it is. */
  scope: string | null
  /** The rows of its scope table (by their name or title), at most 200. */
  scopes: { id: string, label: string }[]
}

/** One of a user's roles. */
export interface UserMembership {
  id: string
  role: string
  /** False for a role of a plugin that is not loaded: it gives nothing, and can be taken. */
  known: boolean
  /**
   * True when its role's scope changed since it was given (a scope added, removed or on another table): it gives
   * nothing, and can be taken.
   */
  outdated: boolean
  scope: string | null
  scopeLabel: string | null
  /** An admin, or a user whose role can give it; null when that account is gone. */
  givenBy: { kind: 'admin' | 'user', name: string | null } | null
  createdAt: string
}

/** What an admin gives: a role, for one of its scope's rows when it has a scope. */
export const GiveUserRoleInput = z.strictObject({
  role: z.string().min(3).max(200),
  scope: z.string().trim().min(1).max(200).nullable().optional()
})
export type GiveUserRoleInput = z.infer<typeof GiveUserRoleInput>
