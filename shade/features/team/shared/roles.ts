import * as z from 'zod'
import { RoleKey } from './auth.ts'

/* Custom roles (decision 0006): a named set of actions, for editors. */

/** Actions that stay with admins: they are never part of a custom role. */
const ADMIN_ONLY = ['team.', 'tokens.', 'audit.', 'errors.', 'plugins.', 'features.', 'maintenance.', 'services.', 'roles.']
const ADMIN_ONLY_ACTIONS = new Set(['settings.update', 'private.read', 'users.roles', 'backups.download', 'instance.export'])

/** Whether an action may be part of a custom role. */
export function isAssignable(action: string): boolean {
  return !ADMIN_ONLY_ACTIONS.has(action) && !ADMIN_ONLY.some(prefix => action.startsWith(prefix))
}

export interface CustomRole {
  key: string
  name: string
  description: string
  actions: string[]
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

export const UpdateCustomRoleInput = CreateCustomRoleInput.omit({ key: true })
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleInput>
