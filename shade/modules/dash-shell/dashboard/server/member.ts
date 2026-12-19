import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { forbidden } from '../../../../kernel/errors.ts'
import { assertInPerson } from '../../../../kernel/permissions.ts'

/** The team member behind the call. FORBIDDEN for tokens, modules, services and the system: a layout is a person's. */
export function memberOf(ctx: ServiceContext): string {
  assertInPerson(ctx.actor)
  const id = teamMemberIdOf(ctx)
  if (!id || ctx.actor.token) {
    throw forbidden({ key: 'dashboard.errors.membersOnly' }, 'Only a signed-in team member has a dashboard')
  }
  return id
}
