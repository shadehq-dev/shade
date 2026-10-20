import { assignVisitorGroup, inScope, parseInput, toIso, type PluginVisitor, type ServiceContext } from '@shadestack/plugin-sdk/server'
import { asc } from 'drizzle-orm'
import * as z from 'zod'
import { visitorProbeTasks } from './places.sql'

/*
 * Tasks per place, behind the probe's visitor groups (decision 0011): core lets only a visitor whose group gives
 * `tasks.read` reach the list, and `inScope` narrows it to the places where they have it. A keeper gives and takes
 * the helper group in their own places, through `assignVisitorGroup`, the only way a plugin gives groups.
 */

export interface Task {
  id: string
  placeId: string
  text: string
  createdAt: string
}

export async function listTasks(ctx: ServiceContext, visitor: PluginVisitor | undefined): Promise<Task[]> {
  const rows = await ctx.db.select().from(visitorProbeTasks).where(inScope(visitorProbeTasks.placeId, visitor, 'tasks.read')).orderBy(asc(visitorProbeTasks.text))
  return rows.map(row => ({ id: row.id, placeId: row.placeId, text: row.text, createdAt: toIso(row.createdAt) }))
}

export const GroupChangeInput = z.object({
  email: z.string().max(320),
  group: z.string().max(100).default('helper'),
  place: z.string().max(100).nullable().default(null),
  take: z.boolean().optional()
}).strict()

/** A keeper gives (or takes) a group: `helper` is theirs to give; anything else is for the tests' refusals. */
export async function changeGroup(ctx: ServiceContext, visitor: PluginVisitor | undefined, input: unknown): Promise<{ changed: boolean }> {
  const change = parseInput(GroupChangeInput, input)
  return assignVisitorGroup(ctx, visitor, { visitor: { email: change.email }, group: change.group, scope: change.place, ...(change.take ? { take: true } : {}) })
}
