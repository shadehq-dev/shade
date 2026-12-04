import { assignAccountRole, inScope, parseInput, toIso, type ModuleAccount, type ServiceContext } from '@shadestack/module-sdk/server'
import { asc } from 'drizzle-orm'
import * as z from 'zod'
import { accountProbeTasks } from './places.sql.ts'

/*
 * Tasks per place, behind the probe's account roles (decision 0009): core lets only an account whose role gives `tasks.read`
 * reach the list, and `inScope` narrows it to the places where they have it. A keeper gives and takes the helper role
 * in their own places, through `assignAccountRole`, the only way a module gives roles.
 */

export interface Task {
  id: string
  placeId: string
  text: string
  createdAt: string
}

export async function listTasks(ctx: ServiceContext, account: ModuleAccount | undefined): Promise<Task[]> {
  const rows = await ctx.db.select().from(accountProbeTasks).where(inScope(accountProbeTasks.placeId, account, 'tasks.read')).orderBy(asc(accountProbeTasks.text))
  return rows.map(row => ({ id: row.id, placeId: row.placeId, text: row.text, createdAt: toIso(row.createdAt) }))
}

export const RoleChangeInput = z.object({
  email: z.string().max(320),
  role: z.string().max(100).default('helper'),
  place: z.string().max(100).nullable().default(null),
  take: z.boolean().optional()
}).strict()

/** A keeper gives (or takes) a role: `helper` is theirs to give; anything else is for the tests' refusals. */
export async function changeRole(ctx: ServiceContext, account: ModuleAccount | undefined, input: unknown): Promise<{ changed: boolean }> {
  const change = parseInput(RoleChangeInput, input)
  return assignAccountRole(ctx, account, { account: { email: change.email }, role: change.role, scope: change.place, ...(change.take ? { take: true } : {}) })
}
