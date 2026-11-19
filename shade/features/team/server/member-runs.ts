import { and, eq } from 'drizzle-orm'
import { pluginOfContext, requestMemberOf, type ServiceContext } from '../../../kernel/context.ts'
import { forbidden } from '../../../kernel/errors.ts'
import { isUntrustedPlugin } from '../../../kernel/plugins/loader.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { actorOf } from './actor.ts'
import { teamMembersOf } from './directory.ts'
import { teamMemberRuns } from './member-runs.sql.ts'

/*
 * Work a team member starts in a trusted plugin and the plugin finishes later as them (decision 0050 point 11), such as
 * an import whose rows a job saves in batches. A job runs as the plugin, so without this it could only save as the
 * plugin's own actor, with the plugin's grants instead of the member's. Narrow on purpose:
 * - Started only in that plugin's session route, for the member signed in there with the cookie (`requestMemberOf`):
 *   never from a token, a job, a schedule or an id the plugin merely knows.
 * - Trusted plugins only; an untrusted plugin is refused.
 * - Each `actAsTeamMember` reads the member as they are at that moment: their role now, and refused once they are no
 *   longer active. A plugin calls it again for each piece of work (each row), so a role changed meanwhile counts.
 */

/** The plugin `ctx` was made for, which must be a trusted one. */
function trustedPlugin(ctx: ServiceContext, use: string): string {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw new Error(`${use} needs the context SHADE gave the plugin's code`)
  if (isUntrustedPlugin(plugin)) throw forbidden({ key: 'team.errors.memberRunUntrusted' }, 'Only trusted plugins act for a team member')
  return plugin
}

/**
 * Starts a run for the team member signed in on this session request of the plugin (`ctx` as its session route got
 * it), and answers its id for the plugin to keep. FORBIDDEN on any other context: a token's call, a job, a schedule, a
 * public or team member route, or an untrusted plugin.
 */
export async function startMemberRun(ctx: ServiceContext): Promise<string> {
  const plugin = trustedPlugin(ctx, 'startMemberRun')
  const member = requestMemberOf(ctx)
  if (!member) throw forbidden({ key: 'team.errors.memberRunSessionOnly' }, 'Only a team member signed in on this request starts work for later')
  const [run] = await ctx.db.insert(teamMemberRuns).values({ plugin, memberId: member }).returning({ id: teamMemberRuns.id })
  return run!.id
}

/**
 * `ctx` acting as the team member who started run `runId` (`startMemberRun`), with their role as it is now, through
 * the admin: what they may no longer do is refused as it would be for them. FORBIDDEN for a run this plugin did not
 * start, one that ended, a member no longer active, or an untrusted plugin.
 */
export async function actAsTeamMember<C extends ServiceContext>(ctx: C, runId: string): Promise<C> {
  const plugin = trustedPlugin(ctx, 'actAsTeamMember')
  const id = normalizeUuid(runId)
  const [run] = id ? await ctx.db.select().from(teamMemberRuns).where(and(eq(teamMemberRuns.id, id), eq(teamMemberRuns.plugin, plugin))) : []
  if (!run) throw forbidden({ key: 'team.errors.memberRunNotFound' }, 'No team member started this work in this plugin')
  const member = (await teamMembersOf(ctx.db, [run.memberId])).get(run.memberId)
  if (!member?.active) throw forbidden({ key: 'team.errors.memberRunInactive' }, 'The team member who started this work is no longer active')
  return Object.create(ctx, { actor: { value: actorOf(member), enumerable: true }, via: { value: 'admin', enumerable: true } }) as C
}

/** Ends run `runId` of the plugin (its work is done or stopped): `actAsTeamMember` refuses it from then on. */
export async function endMemberRun(ctx: ServiceContext, runId: string): Promise<void> {
  const plugin = trustedPlugin(ctx, 'endMemberRun')
  const id = normalizeUuid(runId)
  if (id) await ctx.db.delete(teamMemberRuns).where(and(eq(teamMemberRuns.id, id), eq(teamMemberRuns.plugin, plugin)))
}

// A plugin's runs go when it is uninstalled: whatever work they were for is gone with its tables.
registerPluginOwnedData({
  key: 'member-runs',
  forget: async (tx, plugin) => ({ memberRuns: (await tx.delete(teamMemberRuns).where(eq(teamMemberRuns.plugin, plugin)).returning({ id: teamMemberRuns.id })).length })
})
