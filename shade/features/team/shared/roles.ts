import * as z from 'zod'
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
