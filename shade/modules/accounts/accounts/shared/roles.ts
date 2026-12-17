import type { TeamMemberId } from '../../../../kernel/identity/ids.ts'
import * as z from 'zod'
import { ListQuery } from '../../../../kernel/common.ts'

/*
 * Account roles as the admin sees them (decision 0009): the roles modules declare, and an account's memberships. Modules
 * declare roles in their manifests (`accounts.roles`); admins give and take them on the account's screen.
 */

/** A module's role an admin can give, with what it gives and the rows it can be given for. */
export interface AccountRoleOption {
  /** As stored: `<module>:<role>`. */
  role: string
  plugin: string
  name: string
  /** Every ability it gives, those of the roles it includes too: `<module>.<ability>`. */
  abilities: string[]
  includes: string[]
  /** The roles its members may give and take themselves. */
  gives: string[]
  /** Its scope table's name (`locations`), or null for a role given as it is. */
  scope: string | null
  /** The rows of its scope table (by their name or title), at most 200. */
  scopes: { id: string, label: string }[]
}

/** One of an account's roles. */
export interface AccountRoleGrant {
  id: string
  role: string
  /** False for a role of a module that is not loaded: it gives nothing, and can be taken. */
  known: boolean
  /**
   * True when its role's scope changed since it was given (a scope added, removed or on another table): it gives
   * nothing, and can be taken.
   */
  outdated: boolean
  scope: string | null
  scopeLabel: string | null
  /**
   * An admin (by id: the API puts their name in, since the accounts part never reads the team's), or an account whose
   * role can give it; null when that account is gone.
   */
  givenBy: { kind: 'admin', teamMemberId: TeamMemberId, name: string | null } | { kind: 'account', name: string | null } | null
  createdAt: string
}

/** What an admin gives: a role, for one of its scope's rows when it has a scope. */
export const GiveAccountRoleInput = z.strictObject({
  role: z.string().min(3).max(200),
  scope: z.string().trim().min(1).max(200).nullable().optional()
})
export type GiveAccountRoleInput = z.infer<typeof GiveAccountRoleInput>

/** The page of `accountsHoldingRole` (RS5i): `page`/`perPage`, the first 100 holders by default. */
export const AccountRoleHoldersQuery = ListQuery.pick({ page: true, perPage: true }).extend({ perPage: ListQuery.shape.perPage.default(100) })
export type AccountRoleHoldersQuery = z.infer<typeof AccountRoleHoldersQuery>
