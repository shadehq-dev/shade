import * as z from 'zod'
import { BaseUpdatedAt, Id } from '../../../../kernel/common.ts'
import { mayHold, setCustomRoles as keepCustomRoles, TEAM_ROLES_GIVE, type Grant } from '../../../../kernel/permissions.ts'
import { collectionActionOf, LIMITED_VERBS, type EntryLimits, type FieldRules } from '../../../../features/entries/shared/index.ts'
import { RoleKey } from './auth.ts'

/* Roles (decision 0010, decision 0010 point 3): named sets of grants; built-in, an admin's own, or a module's. */

/**
 * Whether an action may be part of a custom role: every action under the team roles' ceiling (`CEILINGS.member`), but
 * `team.roles.give`, which only a module's team role holds, as its manifest declares it.
 */
export function isAssignable(action: string): boolean {
  return mayHold('member', action) && action !== TEAM_ROLES_GIVE
}

/**
 * A role as the Roles screen shows and edits it (until it edits grants itself): the actions it holds, the field rules
 * and entry limits on its collections' grants, and the roles its `team.roles.give` names.
 */
export interface RoleView {
  actions: string[]
  fieldRules: FieldRules
  entryLimits: EntryLimits
  gives: string[]
}

/** A role's grants as the Roles screen shows them (`RoleView`); `team.roles.give` is not among its actions. */
export function roleView(grants: readonly Grant[]): RoleView {
  const view: RoleView = { actions: [], fieldRules: {}, entryLimits: {}, gives: [] }
  for (const grant of grants) {
    if (grant.action === TEAM_ROLES_GIVE) {
      view.gives = [...grant.roles ?? []]
      continue
    }
    view.actions.push(grant.action)
    const collection = collectionActionOf(grant.action)?.slug
    if (!collection) continue
    if (grant.fields && Object.keys(grant.fields).length) view.fieldRules[collection] = { ...grant.fields }
    if (grant.entries) view.entryLimits[collection] = grant.entries
  }
  view.actions.sort()
  return view
}

/**
 * A role's grants from what the Roles screen sets (decision 0010 point 2): one grant per action; a collection's field
 * rules on each of its grants, its entry limit on its update, delete and publish grants; the roles it gives as one
 * `team.roles.give` grant. Rules and limits of a collection the role holds no action of are left out: they narrowed
 * nothing.
 */
export function roleGrants(view: { actions: readonly string[], fieldRules?: FieldRules | null, entryLimits?: EntryLimits | null, gives?: readonly string[] }): Grant[] {
  const grants: Grant[] = [...new Set(view.actions)].sort().map((action) => {
    const match = collectionActionOf(action)
    if (!match) return { action }
    const fields = view.fieldRules?.[match.slug]
    const entries = LIMITED_VERBS.has(match.verb) ? view.entryLimits?.[match.slug] : undefined
    return { action, ...(fields && Object.keys(fields).length ? { fields: { ...fields } } : {}), ...(entries ? { entries } : {}) }
  })
  if (view.gives?.length) grants.push({ action: TEAM_ROLES_GIVE, roles: [...new Set(view.gives)] })
  return grants.sort((a, b) => (a.action < b.action ? -1 : a.action > b.action ? 1 : 0))
}

/**
 * A custom role to keep (`setCustomRoles`): its grants, as stored; or, as a test or the SDK's testing entry describes
 * one, its actions with field rules and entry limits, made into grants as the Roles screen's are (`roleGrants`).
 */
export type CustomRoleToKeep = { key: string, name?: string, plugin?: string | null } & (
  | { grants: readonly Grant[] }
  | { actions: readonly string[], fieldRules?: FieldRules | null, entryLimits?: EntryLimits | null, gives?: readonly string[] }
)

/**
 * Replaces the custom roles the permission check keeps (the kernel's `setCustomRoles`), each by its grants or by what
 * the Roles screen sets (`roleGrants`): what tests and the SDK's testing entry describe roles with.
 */
export function setCustomRoles(roles: readonly CustomRoleToKeep[]): void {
  keepCustomRoles(roles.map(role => ({ key: role.key, name: role.name, plugin: role.plugin, grants: 'grants' in role ? role.grants : roleGrants(role) })))
}

/**
 * One grant of a custom role as the Roles screen sends it (decision 0010 point 2): an action, with a collection's
 * field rules (`fields`, per top-level field `read` or `hidden`) and, on its update, delete and publish, its entry
 * limit (`entries`). A collection's grants carry the same conditions; the role service refuses them otherwise.
 * `team.roles.give` is never sent: only a module's manifest gives it.
 */
export const GrantInput = z.object({
  action: z.string().max(200),
  fields: z.record(z.string().max(100), z.enum(['read', 'hidden'])).optional(),
  entries: z.enum(['own', 'group']).optional()
}).strict()

/** Where a role comes from (decision 0010 point 3): SHADE itself, an admin, or a module's manifest. */
export type RoleOrigin = 'core' | 'admin' | `package:${string}`

/** A role an admin made, or a module declared (decision 0010, decision 0010 point 3), as the Roles screen shows it. */
export interface CustomRole {
  key: string
  name: string
  description: string
  origin: Exclude<RoleOrigin, 'core'>
  /**
   * Module roles: the module that declares the role in its manifest (its key is then `<module>.<role>`), null for an
   * admin's own. Its actions are only the module's own, and it can't be deleted while the module is installed.
   */
  plugin: string | null
  /** A module role's actions it always holds: they can't be taken off. Empty for an admin's own role. */
  required: string[]
  /**
   * Its grants (decision 0010 point 2), A–Z: each action with its conditions (`fields`, `entries`), and a module role's
   * `team.roles.give` with the roles its holders give (fixed by the module).
   */
  grants: Grant[]
  /** How many team members have it. */
  teamMembers: number
  updatedAt: string
}

/** A built-in role (decision 0010 point 3: origin `core`): shown on the Roles screen, never changed there. */
export interface BuiltInRole {
  key: 'admin' | 'editor' | 'ai'
  origin: 'core'
  /** The actions it holds now, A–Z: core's defaults with what collections and modules grant it. */
  grants: Grant[]
}

export const CreateCustomRoleInput = z.object({
  key: RoleKey,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  grants: z.array(GrantInput).max(1000)
})
export type CreateCustomRoleInput = z.infer<typeof CreateCustomRoleInput>

export const UpdateCustomRoleInput = CreateCustomRoleInput.omit({ key: true }).extend({
  /** The role's `updatedAt` as the form read it: CONFLICT when someone else saved it since (concurrency pass CP1). */
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleInput>

/** "Why can't they?" on the Roles screen: a team member and an action. */
export const WhyQuery = z.object({ member: Id, action: z.string().min(1).max(200) })
export type WhyQuery = z.infer<typeof WhyQuery>

/**
 * `decide`'s answer for a member and an action (decision 0010 point 7): allowed, or why not: the module or feature is
 * off, a ceiling keeps it from them (with the class), their role holds no grant of it, or (for one entry) a condition.
 */
export interface WhyAnswer {
  allowed: boolean
  reason?: 'switched-off' | 'ceiling' | 'not-granted' | 'condition'
  class?: string
  /** The member's role as the answer read it: a built-in role's key, or their custom role's. */
  role: string
}
