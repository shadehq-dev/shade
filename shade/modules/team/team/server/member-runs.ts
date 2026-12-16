import { and, eq } from 'drizzle-orm'
import { actingAs, requestMemberOf, requireModuleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { forbidden } from '../../../../kernel/errors.ts'
import { isUntrustedModule } from '../../../../kernel/modules/loader.ts'
import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { actorOf } from './actor.ts'
import { teamMembersOf } from './directory.ts'
import { teamMemberRuns } from './member-runs.sql.ts'
import { db, own } from './data.ts'

/*
 * Work a team member starts in a trusted module and the module finishes later as them (decision 0010 point 11), such as
 * an import whose rows a job saves in batches. A job runs as the module, so without this it could only save as the
 * module's own actor, with the module's grants instead of the member's. Narrow on purpose:
 * - Started only in that module's session route, for the member signed in there with the cookie (`requestMemberOf`):
 *   never from a token, a job, a schedule or an id the module merely knows.
 * - Trusted modules only; an untrusted module is refused.
 * - Each `actAsTeamMember` reads the member as they are at that moment: their role now, and refused once they are no
 *   longer active. A module calls it again for each piece of work (each row), so a role changed meanwhile counts.
 */

/** The module `ctx` was made for, which must be a trusted one. */
function trustedModule(ctx: ServiceContext, use: string): string {
  const plugin = requireModuleOfContext(ctx, use)
  if (isUntrustedModule(plugin)) throw forbidden({ key: 'team.errors.memberRunUntrusted' }, 'Only trusted plugins act for a team member')
  return plugin
}

/**
 * Starts a run for the team member signed in on this session request of the module (`ctx` as its session route got
 * it), and answers its id for the module to keep. FORBIDDEN on any other context: a token's call, a job, a schedule, a
 * public or team member route, or an untrusted module.
 */
export async function startMemberRun(ctx: ServiceContext): Promise<string> {
  const plugin = trustedModule(ctx, 'startMemberRun')
  const member = requestMemberOf(ctx)
  if (!member) throw forbidden({ key: 'team.errors.memberRunSessionOnly' }, 'Only a team member signed in on this request starts work for later')
  const [run] = await db(ctx).insert(teamMemberRuns).values({ module: plugin, memberId: member }).returning({ id: teamMemberRuns.id })
  return run!.id
}

/**
 * `ctx` acting as the team member who started run `runId` (`startMemberRun`), with their role as it is now, through
 * the admin: what they may no longer do is refused as it would be for them. FORBIDDEN for a run this module did not
 * start, one that ended, a member no longer active, or an untrusted module.
 */
export async function actAsTeamMember<C extends ServiceContext>(ctx: C, runId: string): Promise<C> {
  const plugin = trustedModule(ctx, 'actAsTeamMember')
  const id = normalizeUuid(runId)
  const [run] = id ? await db(ctx).select().from(teamMemberRuns).where(and(eq(teamMemberRuns.id, id), eq(teamMemberRuns.module, plugin))) : []
  if (!run) throw forbidden({ key: 'team.errors.memberRunNotFound' }, 'No team member started this work in this plugin')
  const member = (await teamMembersOf(ctx, [run.memberId])).get(run.memberId)
  if (!member?.active) throw forbidden({ key: 'team.errors.memberRunInactive' }, 'The team member who started this work is no longer active')
  return actingAs(ctx, actorOf(member), 'admin')
}

/** Ends run `runId` of the module (its work is done or stopped): `actAsTeamMember` refuses it from then on. */
export async function endMemberRun(ctx: ServiceContext, runId: string): Promise<void> {
  const plugin = trustedModule(ctx, 'endMemberRun')
  const id = normalizeUuid(runId)
  if (id) await db(ctx).delete(teamMemberRuns).where(and(eq(teamMemberRuns.id, id), eq(teamMemberRuns.module, plugin)))
}

// A module's runs go when it is uninstalled: whatever work they were for is gone with its tables.
registerModuleOwnedData({
  key: 'member-runs',
  forget: own(async (tx, plugin) => ({ memberRuns: (await tx.delete(teamMemberRuns).where(eq(teamMemberRuns.module, plugin)).returning({ id: teamMemberRuns.id })).length }))
})
