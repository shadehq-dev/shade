import { and, asc, count, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import { rootContext, type ServiceContext, inTransaction } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { advisoryLock, type Database, type DbOrTx } from '../../../../kernel/db/index.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan, builtInGrantsOf, decide, listActions, setCustomRoles, type Grant } from '../../../../kernel/permissions.ts'
import { declaredActionsOf, type ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { declaredTeamRoles, teamRoleKey } from '../../../../kernel/modules/team-roles.ts'
import { entryLimitProblem, fieldRuleProblem, type EntryLimits, type FieldRules } from '../../../../features/entries/shared/index.ts'
import { CreateCustomRoleInput, isAssignable, roleGrants, roleView, UpdateCustomRoleInput, WhyQuery, type BuiltInRole, type CustomRole, type WhyAnswer } from '../shared/roles.ts'
import { teamRoles, teamMembers } from './identity.sql.ts'
import { endTeamSessions } from './auth-store.ts'
import { teamScopeOf } from './scope.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Custom roles (decision 0010): named sets of grants for editors (decision 0010 points 2 and 3), kept in `team_roles`.
 * The permission check reads them from memory (`setCustomRoles`): loaded at start and after each change here; every
 * other container re-reads them when a change is announced (the `roles` message) and every 60 seconds (decision 0007
 * point 3). The Roles screen edits a role's grants, with a collection's field rules and entry limits on its grants.
 */

/** Loads the roles in this process, and tells the other containers to (after the change committed). */
export async function customRolesChanged(ctx: Pick<ServiceContext, 'db' | 'messages'>): Promise<void> {
  await loadCustomRoles(ctx)
  announce(ctx, 'roles', 'changed')
}

/** Loads every custom role into the permission check. */
export async function loadCustomRoles(ctx: DataContext): Promise<void> {
  const rows = await db(ctx).select().from(teamRoles)
  setCustomRoles(rows.map(row => ({ key: row.key, name: row.name, grants: row.grants, plugin: row.module })))
}

/** The actions a custom role may hold now: every registered action except the admins' own. */
function assignable(): string[] {
  return listActions().filter(isAssignable)
}

function checkActions(actions: readonly string[], role?: Pick<CustomRoleRow, 'module' | 'required'>): string[] {
  const chosen = sorted(actions)
  // A module's role holds only the module's own actions, and always its required ones (module roles).
  const plugin = role?.module ?? null
  const allowed = new Set(plugin ? moduleActions(plugin) : assignable())
  const refused = chosen.filter(action => !allowed.has(action))
  if (refused.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: plugin ? `Not one of the ${plugin} plugin's actions: ${refused.join(', ')}` : `Not allowed in a custom role: ${refused.join(', ')}` }])
  const missing = (role?.required ?? []).filter(action => !chosen.includes(action))
  if (missing.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: `The ${plugin ?? ''} plugin's role always holds these: ${missing.join(', ')}`, key: 'team.errors.requiredActions', params: { actions: missing.join(', ') } }])
  return chosen
}

type CustomRoleRow = typeof teamRoles.$inferSelect

/**
 * A role's field rules as stored (decision 0010 point 18). VALIDATION for a collection or a top-level field that does
 * not exist, and for any rule on a module's role, which holds no collection's actions.
 */
function checkFieldRules(rules: FieldRules, role?: Pick<CustomRoleRow, 'module'>): void {
  const problem = role?.module && Object.keys(rules).length
    ? `The ${role.module} plugin's role holds no collection's actions, so it has no field rules`
    : fieldRuleProblem(rules)
  if (problem) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: problem }])
}

/**
 * A role's entry limits as stored (decision 0010 point 19). VALIDATION for a collection that does not exist or holds a
 * single entry, and for any limit on a module's role, which holds no collection's actions.
 */
function checkEntryLimits(limits: EntryLimits, role?: Pick<CustomRoleRow, 'module'>): void {
  const problem = role?.module && Object.keys(limits).length
    ? `The ${role.module} plugin's role holds no collection's actions, so it has no entry limits`
    : entryLimitProblem(limits)
  if (problem) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: problem }])
}

/** A grant as text that is the same whatever the order of its keys and fields. */
const grantText = (grant: Grant): string => JSON.stringify([grant.action, Object.entries(grant.fields ?? {}).sort(), grant.entries ?? null, [...grant.roles ?? []].sort()])
const sameGrants = (a: readonly Grant[], b: readonly Grant[]): boolean =>
  JSON.stringify(a.map(grantText).sort()) === JSON.stringify(b.map(grantText).sort())

/**
 * A role's grants as stored (decision 0010 point 2), from what the Roles screen sent: its actions checked
 * (`checkActions`), a collection's field rules and entry limit checked, and the grants made from them as the kernel
 * keeps them (`roleGrants`), with a module role's `team.roles.give` as the module declared it (`gives`). VALIDATION
 * when the conditions sent differ from those: a collection's field rules on only some of its grants, an entry limit
 * on reading or creating, or a condition on an action that is no collection's.
 */
function checkGrants(input: readonly Grant[], role?: Pick<CustomRoleRow, 'module' | 'required'>, gives: readonly string[] = []): Grant[] {
  const actions = checkActions(input.map(grant => grant.action), role)
  const view = roleView(input)
  checkFieldRules(view.fieldRules, role)
  checkEntryLimits(view.entryLimits, role)
  const made = roleGrants({ actions, fieldRules: view.fieldRules, entryLimits: view.entryLimits })
  if (!sameGrants(made, input)) {
    throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'grants', message: 'Field rules and entry limits are a collection\'s: the same on each of its grants, entry limits only on editing, deleting and publishing', key: 'team.errors.grantConditions' }])
  }
  return roleGrants({ actions, fieldRules: view.fieldRules, entryLimits: view.entryLimits, gives })
}

/** A role's grants that carry a condition: what its audit entry records when they change. */
const conditional = (grants: readonly Grant[]): Grant[] => grants.filter(grant => grant.fields || grant.entries)

/** The actions a module's role may hold: the module's own, as registered now. */
function moduleActions(plugin: string): string[] {
  return listActions().filter(action => action.startsWith(`${plugin}.`) && isAssignable(action))
}

const sorted = (list: readonly string[]): string[] => [...new Set(list)].sort()
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index])
const actionsOf = (grants: readonly Grant[]): string[] => roleView(grants).actions

/** The actions an admin can choose from on the Roles screen. Permission: `team.manage`. */
export async function listAssignableActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'team.manage')
  return assignable()
}

/** Every custom role with how many team members have it. Permission: `team.manage`. */
export async function listCustomRoles(ctx: ServiceContext): Promise<CustomRole[]> {
  assertCan(ctx.actor, 'team.manage')
  const rows = await db(ctx).select().from(teamRoles).orderBy(asc(teamRoles.name))
  const counts = await db(ctx).select({ key: teamMembers.customRole, teamMembers: count() }).from(teamMembers).groupBy(teamMembers.customRole)
  const usersOf = new Map(counts.map(row => [row.key, row.teamMembers]))
  return rows.map(row => toCustomRole(row, usersOf.get(row.key) ?? 0))
}

function toCustomRole(row: CustomRoleRow, teamMembers: number): CustomRole {
  return { key: row.key, name: row.name, description: row.description, origin: row.module ? `package:${row.module}` : 'admin', plugin: row.module, required: row.required, grants: row.grants, teamMembers, updatedAt: row.updatedAt.toISOString() }
}

/**
 * The built-in roles (decision 0010 point 3: origin `core`) with the actions each holds now, for the Roles screen,
 * which shows them beside the others and never changes them. Permission: `team.manage`.
 */
export async function listBuiltInRoles(ctx: ServiceContext): Promise<BuiltInRole[]> {
  assertCan(ctx.actor, 'team.manage')
  return (['admin', 'editor', 'ai'] as const).map(key => ({ key, origin: 'core', grants: builtInGrantsOf(key).map(action => ({ action })) }))
}

/**
 * "Why can't they?" (decision 0010 point 7): whether a team member may perform an action now, and if not, `decide`'s
 * reason (switched off, a ceiling with its class, no grant of it). As the member signs in, never as a token of theirs.
 * Permission: `team.manage`. NOT_FOUND for a member that does not exist.
 */
export async function explainPermission(ctx: ServiceContext, input: unknown): Promise<WhyAnswer> {
  assertCan(ctx.actor, 'team.manage')
  const { member, action } = parseInput(WhyQuery, input)
  const [row] = await db(ctx).select({ id: teamMembers.id, role: teamMembers.role, name: teamMembers.name, customRole: teamMembers.customRole }).from(teamMembers).where(eq(teamMembers.id, member))
  if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  const decision = decide({ id: row.id, role: row.role, customRole: row.customRole }, action)
  const role = row.role === 'editor' && row.customRole ? row.customRole : row.role
  return decision.allowed ? { allowed: true, role } : { allowed: false, reason: decision.reason, ...(decision.class ? { class: decision.class } : {}), role }
}

/**
 * Creates a custom role from its grants, with their field rules (decision 0010 point 18) and entry limits (point 17).
 * Permission: `team.manage`. VALIDATION for actions that are unknown or stay with admins, for field rules naming a
 * collection or field that does not exist, and for conditions that are not a collection's (`checkGrants`); CONFLICT for
 * a key that is taken. Audit `roles.create` with its grants.
 */
export async function createCustomRole(ctx: ServiceContext, input: z.input<typeof CreateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { key, name, description, grants: chosen } = parseInput(CreateCustomRoleInput, input)
  const grants = checkGrants(chosen)
  const created = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // The key's index decides: a create of the same key at the same moment waits for this one, then finds it taken.
    const [row] = await tx.insert(teamRoles).values({ key, name, description, grants }).onConflictDoNothing({ target: teamRoles.key }).returning()
    if (!row) throw conflict({ key: 'team.errors.roleTaken', params: { key } }, `A role "${key}" already exists`)
    await recordAudit(inTx, ctx, { action: 'roles.create', targetType: 'role', targetId: key, summary: `Created the role ${name}`, meta: { grants } })
    return row
  })
  await customRolesChanged(ctx)
  return toCustomRole(created, 0)
}

/**
 * Changes a custom role's name, description and grants; its team members get them on their next request. Permission:
 * `team.manage`. NOT_FOUND; VALIDATION as for creating, and for a module's role an action that is not the module's
 * own or a required action left out (its `team.roles.give` stays as the module declared it). With `baseUpdatedAt` (the role as
 * the form read it), CONFLICT `common.errors.changedMeanwhile` when someone else saved it since, so a stale form never puts back an action
 * another admin took off (concurrency pass CP1). Audit `roles.update` with the actions added and removed, and the
 * grants with conditions when those changed.
 */
export async function updateCustomRole(ctx: ServiceContext, key: string, input: z.input<typeof UpdateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { name, description, grants: chosen, baseUpdatedAt } = parseInput(UpdateCustomRoleInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [before] = await tx.select().from(teamRoles).where(eq(teamRoles.key, key)).for('update')
    if (!before) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    assertUnchangedSince(baseUpdatedAt, before.updatedAt)
    // A module role's `team.roles.give` stays as the module declared it.
    const grants = checkGrants(chosen, before, roleView(before.grants).gives)
    const was = actionsOf(before.grants)
    const actions = actionsOf(grants)
    // Always later than the version read, even within its millisecond: a form read before this save must not match it.
    const updatedAt = new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1))
    await tx.update(teamRoles).set({ name, description, grants, updatedAt }).where(eq(teamRoles.key, key))
    await recordAudit(inTx, ctx, {
      action: 'roles.update',
      targetType: 'role',
      targetId: key,
      summary: `Changed the role ${name}`,
      meta: { added: actions.filter(action => !was.includes(action)), removed: was.filter(action => !actions.includes(action)), ...(sameGrants(conditional(grants), conditional(before.grants)) ? {} : { grants: conditional(grants) }), ...(before.module ? { plugin: before.module } : {}) }
    })
  })
  await customRolesChanged(ctx)
  return (await listCustomRoles(ctx)).find(role => role.key === key)!
}

/**
 * Deletes a custom role. Permission: `team.manage`. NOT_FOUND; CONFLICT while team members have it, and for a module's role
 * while the module is installed. Audit `roles.delete`.
 */
export async function deleteCustomRole(ctx: ServiceContext, key: string): Promise<void> {
  assertCan(ctx.actor, 'team.manage')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [role] = await tx.select().from(teamRoles).where(eq(teamRoles.key, key)).for('update')
    if (!role) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    if (role.module && installedModules().some(plugin => plugin.name === role.module)) {
      throw conflict({ key: 'team.errors.moduleRoleInstalled', params: { plugin: role.module } }, `This role belongs to the ${role.module} plugin: it goes when the plugin is removed`)
    }
    const [used] = await tx.select({ teamMembers: count() }).from(teamMembers).where(eq(teamMembers.customRole, key))
    if (used!.teamMembers > 0) throw conflict({ key: 'team.errors.roleInUse', params: { count: used!.teamMembers } }, `${used!.teamMembers} team member(s) have this role: give them another role first`)
    await tx.delete(teamRoles).where(eq(teamRoles.key, key))
    await recordAudit(inTx, ctx, { action: 'roles.delete', targetType: 'role', targetId: key, summary: `Deleted the role ${role.name}` })
  })
  await customRolesChanged(ctx)
}

/**
 * Keeps the roles the loaded modules declare (`permissions.roles`, module roles) as their custom roles, at start, once
 * the modules registered their actions:
 * - a new role is added with its label as name, its required and default actions, and the roles it gives
 *   (`team.roles.give`);
 * - a role kept from before takes the module's required actions and the roles it gives as declared now, and the
 *   default actions it newly declares; what an admin chose stays (an action the module no longer has goes);
 * - a role the module no longer declares goes, as on removal (`removeModuleRoles`).
 * Only the modules given: a module that did not load keeps its roles. Audit `roles.create`, `roles.update` and
 * `roles.delete` by `system: module roles` when something changed.
 */
export async function syncModuleRoles(ctx: { db: Database }, plugins: readonly Pick<ShadeModule, 'name' | 'permissions'>[]): Promise<void> {
  // The audit log shows the upkeep as `system: module roles`.
  const upkeep = rootContext(db(ctx), 'plugin roles')
  await inTransaction(upkeep, async (inTx) => {
    const tx = db(inTx)
    // One container at a time.
    await advisoryLock(tx, 'plugin-roles')
    for (const plugin of plugins) {
      const own = new Set<string>(declaredActionsOf(plugin.permissions))
      const rows = await tx.select().from(teamRoles).where(eq(teamRoles.module, plugin.name)).for('update')
      const keys = new Set<string>()
      for (const [name, role] of declaredTeamRoles(plugin.permissions)) {
        const key = teamRoleKey(plugin.name, name)
        keys.add(key)
        const required = sorted(role.required)
        const defaults = sorted(role.actions)
        const gives = sorted(role.gives.map(other => teamRoleKey(plugin.name, other)))
        const before = rows.find(row => row.key === key)
        if (!before) {
          const actions = sorted([...required, ...defaults])
          await tx.insert(teamRoles).values({ key, name: role.label, description: role.description ?? '', grants: roleGrants({ actions, gives }), module: plugin.name, required, declared: defaults })
          await recordAudit({ db: tx }, upkeep, { action: 'roles.create', targetType: 'role', targetId: key, summary: `Added the ${plugin.name} plugin's role ${name}`, meta: { plugin: plugin.name, grants: roleGrants({ actions, gives }), required } })
          continue
        }
        // Newly declared defaults join; an admin's choices stay, within the module's actions.
        const was = roleView(before.grants)
        const added = defaults.filter(action => !before.declared.includes(action))
        const actions = sorted([...was.actions.filter(action => own.has(action)), ...required, ...added])
        if (sameList(actions, was.actions) && sameList(required, before.required) && sameList(gives, sorted(was.gives)) && sameList(defaults, before.declared)) continue
        await tx.update(teamRoles).set({ grants: roleGrants({ actions, gives }), required, declared: defaults, updatedAt: new Date() }).where(eq(teamRoles.key, key))
        await recordAudit({ db: tx }, upkeep, {
          action: 'roles.update',
          targetType: 'role',
          targetId: key,
          summary: `Updated the ${plugin.name} plugin's role ${before.name}`,
          meta: { plugin: plugin.name, added: actions.filter(action => !was.actions.includes(action)), removed: was.actions.filter(action => !actions.includes(action)), required, gives }
        })
      }
      for (const row of rows) if (!keys.has(row.key)) await dropModuleRole(tx, upkeep, row)
    }
  })
}

/**
 * Removes a module's roles, when the module is removed (in the caller's transaction; call `customRolesChanged` after it
 * committed). Their members are deactivated, lose the role and are marked `needsRole`: they are kept, with their audit
 * history, and can't sign in until an admin gives them another role in the request that reactivates them. Audit `roles.delete` per role and `team.manage`
 * per member, with the module's name.
 */
export async function removeModuleRoles(ctx: DataContext, by: Pick<ServiceContext, 'actor' | 'via'>, plugin: string): Promise<{ roles: number, deactivated: number }> {
  const tx = db(ctx)
  const rows = await tx.select().from(teamRoles).where(eq(teamRoles.module, plugin)).for('update')
  let deactivated = 0
  for (const row of rows) deactivated += await dropModuleRole(tx, by, row)
  return { roles: rows.length, deactivated }
}

/** Deletes one module role, deactivating its members first; how many members it had. */
async function dropModuleRole(tx: DbOrTx, ctx: Pick<ServiceContext, 'actor' | 'via'>, role: CustomRoleRow): Promise<number> {
  const members = await tx.select({ id: teamMembers.id, email: teamMembers.email, active: teamMembers.active }).from(teamMembers).where(eq(teamMembers.customRole, role.key)).for('update')
  if (members.length) {
    const ids = members.map(member => member.id)
    await tx.update(teamMembers).set({ active: false, customRole: null, needsRole: true }).where(and(inArray(teamMembers.id, ids), eq(teamMembers.customRole, role.key)))
    await endTeamSessions(tx, ids)
    for (const member of members) {
      await recordAudit({ db: tx }, ctx, {
        action: 'team.manage',
        targetType: 'team-member',
        targetId: member.id,
        summary: `Deactivated ${member.email}: the ${role.module ?? ''} plugin's role ${role.name} is gone`,
        meta: { plugin: role.module, changes: { active: { from: member.active, to: false }, customRole: { from: role.key, to: null } } }
      })
    }
  }
  await tx.delete(teamRoles).where(eq(teamRoles.key, role.key))
  await recordAudit({ db: tx }, ctx, { action: 'roles.delete', targetType: 'role', targetId: role.key, summary: `Removed the ${role.module ?? ''} plugin's role ${role.name}`, meta: { plugin: role.module, members: members.length } })
  return members.length
}

/**
 * The custom roles the caller may give on the Team screen: every one for an admin (`team.manage`); for a module role
 * that manages others (module roles), only the roles it manages; without their counts of members. FORBIDDEN otherwise.
 */
export async function listGivableRoles(ctx: ServiceContext): Promise<CustomRole[]> {
  const scope = teamScopeOf(ctx.actor)
  const rows = await db(ctx).select().from(teamRoles).where(scope.all ? undefined : inArray(teamRoles.key, [...scope.gives])).orderBy(asc(teamRoles.name))
  return rows.map(row => toCustomRole(row, 0))
}
