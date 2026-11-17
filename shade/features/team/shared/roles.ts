import * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'
import { mayHold, TEAM_ROLES_GIVE, type EntryLimits, type FieldRules } from '../../../kernel/permissions.ts'
import { RoleKey } from './auth.ts'

/* Custom roles (decision 0006): a named set of actions, for editors. */

/**
 * Whether an action may be part of a custom role: every action under the team roles' ceiling (`CEILINGS.member`), but
 * `team.roles.give`, which only a plugin's team role holds, as its manifest declares it.
 */
export function isAssignable(action: string): boolean {
  return mayHold('member', action) && action !== TEAM_ROLES_GIVE
}

/** A role's field rules as a form sends them: `edit` is accepted and dropped. */
export const FieldRulesInput = z.record(z.string().max(100), z.record(z.string().max(100), z.enum(['edit', 'read', 'hidden'])))

/** A role's entry limits as a form sends them: `all` is accepted and dropped. */
export const EntryLimitsInput = z.record(z.string().max(100), z.enum(['all', 'group', 'own']))

export interface CustomRole {
  key: string
  name: string
  description: string
  actions: string[]
  /**
   * Plugin roles: the plugin that declares the role in its manifest (its key is then `<plugin>.<role>`), null for an
   * admin's own. Its actions are only the plugin's own, and it can't be deleted while the plugin is installed.
   */
  plugin: string | null
  /** A plugin role's actions it always holds: they can't be taken off. Empty for an admin's own role. */
  required: string[]
  /** A plugin role's roles whose members a holder may manage on the Team screen, fixed by the plugin. */
  manages: string[]
  /**
   * Its field rules (decision 0006 point 16): per collection slug, the top-level fields its members may only read
   * (`read`) or may not see (`hidden`); a field not listed follows the collection's own permission. Always empty for a
   * plugin's role, which holds no collection's actions.
   */
  fieldRules: FieldRules
  /**
   * Its entry limits (decision 0006 point 17): per collection slug, whether its members edit, delete and publish only
   * the entries of their groups and their own (`group`) or only their own (`own`); a collection not listed is
   * unlimited. Always empty for a plugin's role.
   */
  entryLimits: EntryLimits
  /** How many users have it. */
  users: number
  updatedAt: string
}

export const CreateCustomRoleInput = z.object({
  key: RoleKey,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  actions: z.array(z.string().max(200)).max(1000),
  /**
   * Field rules (decision 0006 point 16): per collection slug, per top-level field, `edit` (the collection's own
   * permission, never stored), `read` or `hidden`. Left out on an update: the rules stay as they are.
   */
  fieldRules: FieldRulesInput.optional(),
  /**
   * Entry limits (decision 0006 point 17): per collection slug, `all` (never stored), `group` or `own`. Left out on an
   * update: the limits stay as they are.
   */
  entryLimits: EntryLimitsInput.optional()
})
export type CreateCustomRoleInput = z.infer<typeof CreateCustomRoleInput>

export const UpdateCustomRoleInput = CreateCustomRoleInput.omit({ key: true }).extend({
  /** The role's `updatedAt` as the form read it: CONFLICT when someone else saved it since (concurrency pass CP1). */
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleInput>
