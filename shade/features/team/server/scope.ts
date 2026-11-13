import { permissionRefused } from '../../../kernel/errors.ts'
import { assertCan, can, customRoleOf } from '../../../kernel/permissions.ts'
import type { Actor } from '../shared/auth.ts'

/*
 * Who a caller may manage on the Team screen (plugin roles). An admin (`team.manage`) manages everyone. An editor whose
 * role is a plugin's role with `manages` manages only the members whose role is one of those, and may give them only
 * those: the member's current role and the role given must both be in `manages` of the caller's role. `manages` is
 * the plugin's declaration, kept by core (`custom_roles.manages`, in memory with the roles as `can()` reads them):
 * never a grant the plugin's code can use.
 */

/** Everyone, for an admin; or a plugin role's members, for a holder of a role that manages them. */
export type TeamScope = { all: true } | { all: false, plugin: string, manages: readonly string[] }

/**
 * The caller's scope, decided before anything is read. An admin's when it may perform `action` (`team.manage`, or
 * `team.read` to list); else the plugin role's it holds when that role manages others (the roles as the permission
 * check keeps them, `customRoleOf`); else FORBIDDEN as for `action`. Only a team member in person: a token (read, data
 * or automation) never manages through a plugin role.
 */
export function teamScopeOf(actor: Actor | null | undefined, action: 'team.manage' | 'team.read' = 'team.manage'): TeamScope {
  if (actor && can(actor, action)) return { all: true }
  if (actor?.role === 'editor' && actor.customRole && !actor.readOnly && !actor.grants && !actor.automation && !actor.build) {
    const role = customRoleOf(actor.customRole)
    if (role?.plugin && role.manages?.length) return { all: false, plugin: role.plugin, manages: role.manages }
  }
  assertCan(actor, action)
  // Not reached: `assertCan` throws for an actor without the action.
  throw permissionRefused(action, `Your role may not perform "${action}"`)
}

const outside = () => permissionRefused('team.manage', 'Your role manages only the team members of its plugin\'s roles')

/** FORBIDDEN unless the scope may manage a member with this role (and custom role); an unknown member is outside too. */
export function assertManages(scope: TeamScope, member: { role: string, customRole: string | null } | undefined): void {
  if (scope.all) return
  if (!member || member.role !== 'editor' || !member.customRole || !scope.manages.includes(member.customRole)) throw outside()
}

/** FORBIDDEN unless the scope may give this role: an admin anything (checked elsewhere), a plugin role's holder only what it manages. */
export function assertGives(scope: TeamScope, role: string | undefined, customRole: string | null | undefined): void {
  if (scope.all) return
  if ((role !== undefined && role !== 'editor') || !customRole || !scope.manages.includes(customRole)) throw outside()
}

/** The plugin a scoped change is made under, for the audit entry's meta; nothing for an admin. */
export const scopeMeta = (scope: TeamScope): { plugin?: string } => (scope.all ? {} : { plugin: scope.plugin })
