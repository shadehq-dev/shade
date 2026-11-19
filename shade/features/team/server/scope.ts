import { permissionRefused } from '../../../kernel/errors.ts'
import { assertCan, can, customRoleOf, givableRolesOf } from '../../../kernel/permissions.ts'
import type { Actor } from '../shared/auth.ts'

/*
 * Who a caller may manage on the Team screen (plugin roles). An admin (`team.manage`) manages everyone. An editor whose
 * plugin role holds `team.roles.give` (decision 0050 point 3) manages only the members whose role its
 * grant names, and may give them only those: the member's current role and the role given must both be among them.
 * The grant is the plugin's declaration, kept by core with the role (`custom_roles.grants`): never a grant the
 * plugin's own actor can hold.
 */

/** Everyone, for an admin; or a plugin role's members, for a holder of a role that gives them. */
export type TeamScope = { all: true } | { all: false, plugin: string, gives: readonly string[] }

/**
 * The caller's scope, decided before anything is read. An admin's when it may perform `action` (`team.manage`, or
 * `team.read` to list); else the plugin role's it holds when its `team.roles.give` names roles (`givableRolesOf`);
 * else FORBIDDEN as for `action`. Only a team member in person: `team.roles.give` is `in-person`, so a token (read,
 * data or automation) never manages through a plugin role.
 */
export function teamScopeOf(actor: Actor | null | undefined, action: 'team.manage' | 'team.read' = 'team.manage'): TeamScope {
  if (actor && can(actor, action)) return { all: true }
  const gives = givableRolesOf(actor)
  const plugin = actor?.customRole ? customRoleOf(actor.customRole)?.plugin : undefined
  if (plugin && gives.length) return { all: false, plugin, gives }
  assertCan(actor, action)
  // Not reached: `assertCan` throws for an actor without the action.
  throw permissionRefused(action, `Your role may not perform "${action}"`)
}

const outside = () => permissionRefused('team.manage', 'Your role manages only the team members of its plugin\'s roles', { reason: 'condition' })

/** FORBIDDEN unless the scope may manage a member with this role (and custom role); an unknown member is outside too. */
export function assertManages(scope: TeamScope, member: { role: string, customRole: string | null } | undefined): void {
  if (scope.all) return
  if (!member || member.role !== 'editor' || !member.customRole || !scope.gives.includes(member.customRole)) throw outside()
}

/** FORBIDDEN unless the scope may give this role: an admin anything (checked elsewhere), a plugin role's holder only what it gives. */
export function assertGives(scope: TeamScope, role: string | undefined, customRole: string | null | undefined): void {
  if (scope.all) return
  if ((role !== undefined && role !== 'editor') || !customRole || !scope.gives.includes(customRole)) throw outside()
}

/** The plugin a scoped change is made under, for the audit entry's meta; nothing for an admin. */
export const scopeMeta = (scope: TeamScope): { plugin?: string } => (scope.all ? {} : { plugin: scope.plugin })
