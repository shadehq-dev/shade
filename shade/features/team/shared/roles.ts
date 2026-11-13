import * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'
import { isAdminOnly } from '../../../kernel/permissions.ts'
import { RoleKey } from './auth.ts'

/* Custom roles (decision 0006): a named set of actions, for editors. */

/** Whether an action may be part of a custom role: every action except those that stay with admins (the kernel's list). */
export function isAssignable(action: string): boolean {
  return !isAdminOnly(action)
}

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
  /** How many users have it. */
  users: number
  updatedAt: string
}

export const CreateCustomRoleInput = z.object({
  key: RoleKey,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  actions: z.array(z.string().max(200)).max(1000)
})
export type CreateCustomRoleInput = z.infer<typeof CreateCustomRoleInput>

export const UpdateCustomRoleInput = CreateCustomRoleInput.omit({ key: true }).extend({
  /** The role's `updatedAt` as the form read it: CONFLICT when someone else saved it since (concurrency pass CP1). */
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleInput>
