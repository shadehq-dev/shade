import { assignUserRole, inScope, parseInput, toIso, type PluginUser, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { asc } from 'drizzle-orm'
import * as z from 'zod'
import { userProbeTasks } from './places.sql.ts'

/*
 * Tasks per place, behind the probe's user roles (decision 0011): core lets only a user whose role gives `tasks.read`
 * reach the list, and `inScope` narrows it to the places where they have it. A keeper gives and takes the helper role
 * in their own places, through `assignUserRole`, the only way a plugin gives roles.
 */

export interface Task {
  id: string
  placeId: string
  text: string
  createdAt: string
}

export async function listTasks(ctx: ServiceContext, user: PluginUser | undefined): Promise<Task[]> {
  const rows = await ctx.db.select().from(userProbeTasks).where(inScope(userProbeTasks.placeId, user, 'tasks.read')).orderBy(asc(userProbeTasks.text))
  return rows.map(row => ({ id: row.id, placeId: row.placeId, text: row.text, createdAt: toIso(row.createdAt) }))
}

export const RoleChangeInput = z.object({
  email: z.string().max(320),
  role: z.string().max(100).default('helper'),
  place: z.string().max(100).nullable().default(null),
  take: z.boolean().optional()
}).strict()

/** A keeper gives (or takes) a role: `helper` is theirs to give; anything else is for the tests' refusals. */
export async function changeRole(ctx: ServiceContext, user: PluginUser | undefined, input: unknown): Promise<{ changed: boolean }> {
  const change = parseInput(RoleChangeInput, input)
  return assignUserRole(ctx, user, { user: { email: change.email }, role: change.role, scope: change.place, ...(change.take ? { take: true } : {}) })
}
