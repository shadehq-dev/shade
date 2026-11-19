import * as z from 'zod'
import { BaseUpdatedAt, Id } from '../../../kernel/common.ts'
import { mayHold, TEAM_ROLES_GIVE, type Grant } from '../../../kernel/permissions.ts'
import { RoleKey } from './auth.ts'

/* Roles (decision 0006, decision 0050 point 3): named sets of grants; built-in, an admin's own, or a plugin's. */

/**
 * Whether an action may be part of a custom role: every action under the team roles' ceiling (`CEILINGS.member`), but
 * `team.roles.give`, which only a plugin's team role holds, as its manifest declares it.
 */
export function isAssignable(action: string): boolean {
  return mayHold('member', action) && action !== TEAM_ROLES_GIVE
}

/**
 * One grant of a custom role as the Roles screen sends it (decision 0050 point 2): an action, with a collection's
 * field rules (`fields`, per top-level field `read` or `hidden`) and, on its update, delete and publish, its entry
 * limit (`entries`). A collection's grants carry the same conditions; the role service refuses them otherwise.
 * `team.roles.give` is never sent: only a plugin's manifest gives it.
 */
export const GrantInput = z.object({
  action: z.string().max(200),
  fields: z.record(z.string().max(100), z.enum(['read', 'hidden'])).optional(),
  entries: z.enum(['own', 'group']).optional()
}).strict()

/** Where a role comes from (decision 0050 point 3): SHADE itself, an admin, or a plugin's manifest. */
export type RoleOrigin = 'core' | 'admin' | `plugin:${string}`

/** A role an admin made, or a plugin declared (decision 0006, decision 0050 point 3), as the Roles screen shows it. */
export interface CustomRole {
  key: string
  name: string
  description: string
  origin: Exclude<RoleOrigin, 'core'>
  /**
   * Plugin roles: the plugin that declares the role in its manifest (its key is then `<plugin>.<role>`), null for an
   * admin's own. Its actions are only the plugin's own, and it can't be deleted while the plugin is installed.
   */
  plugin: string | null
  /** A plugin role's actions it always holds: they can't be taken off. Empty for an admin's own role. */
  required: string[]
  /**
   * Its grants (decision 0050 point 2), A–Z: each action with its conditions (`fields`, `entries`), and a plugin role's
   * `team.roles.give` with the roles its holders give (fixed by the plugin).
   */
  grants: Grant[]
  /** How many team members have it. */
  teamMembers: number
  updatedAt: string
}

/** A built-in role (decision 0050 point 3: origin `core`): shown on the Roles screen, never changed there. */
export interface BuiltInRole {
  key: 'admin' | 'editor' | 'ai'
  origin: 'core'
  /** The actions it holds now, A–Z: core's defaults with what collections and plugins grant it. */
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
 * `decide`'s answer for a member and an action (decision 0050 point 7): allowed, or why not: the plugin or feature is
 * off, a ceiling keeps it from them (with the class), their role holds no grant of it, or (for one entry) a condition.
 */
export interface WhyAnswer {
  allowed: boolean
  reason?: 'switched-off' | 'ceiling' | 'not-granted' | 'condition'
  class?: string
  /** The member's role as the answer read it: a built-in role's key, or their custom role's. */
  role: string
}
