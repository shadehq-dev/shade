import { and, asc, count, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import { systemActor } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import { advisoryLock, type Database, type DbOrTx } from '../../../kernel/db/index.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, entryLimitProblem, fieldRuleProblem, listActions, roleGrants, roleView, setCustomRoles, type EntryLimits, type FieldRules } from '../../../kernel/permissions.ts'
import { declaredActionsOf, type ShadePlugin } from '../../../kernel/plugins/define.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { declaredTeamRoles, teamRoleKey } from '../../../kernel/plugins/team-roles.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { CreateCustomRoleInput, isAssignable, UpdateCustomRoleInput, type CustomRole, type EntryLimitsInput, type FieldRulesInput } from '../shared/roles.ts'
import { customRoles, teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { authSessions } from './team.sql.ts'
import { teamScopeOf } from './scope.ts'

/*
 * Custom roles (decision 0006): named sets of grants for editors (decision 0050 points 2 and 3), kept in `custom_roles`.
 * The permission check reads them from memory (`setCustomRoles`): loaded at start and after each change here; every
 * other container re-reads them when a change is announced (the `roles` message) and every 60 seconds (decision 0003
 * point 3). The Roles screen still edits a role as actions, field rules and entry limits (`roleView`, `roleGrants`).
 */

/** Loads the roles in this process, and tells the other containers to (after the change committed). */
export async function customRolesChanged(ctx: Pick<ServiceContext, 'db' | 'messages'>): Promise<void> {
  await loadCustomRoles(ctx.db)
  announce(ctx, 'roles', 'changed')
}

/** Loads every custom role into the permission check. */
export async function loadCustomRoles(db: DbOrTx): Promise<void> {
  const rows = await db.select().from(customRoles)
  setCustomRoles(rows.map(row => ({ key: row.key, name: row.name, grants: row.grants, plugin: row.plugin })))
}

/** The actions a custom role may hold now: every registered action except the admins' own. */
function assignable(): string[] {
  return listActions().filter(isAssignable)
}

function checkActions(actions: readonly string[], role?: Pick<CustomRoleRow, 'plugin' | 'required'>): string[] {
  const chosen = sorted(actions)
  // A plugin's role holds only the plugin's own actions, and always its required ones (plugin roles).
  const plugin = role?.plugin ?? null
  const allowed = new Set(plugin ? pluginActions(plugin) : assignable())
  const refused = chosen.filter(action => !allowed.has(action))
  if (refused.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: plugin ? `Not one of the ${plugin} plugin's actions: ${refused.join(', ')}` : `Not allowed in a custom role: ${refused.join(', ')}` }])
  const missing = (role?.required ?? []).filter(action => !chosen.includes(action))
  if (missing.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: `The ${plugin ?? ''} plugin's role always holds these: ${missing.join(', ')}`, key: 'team.errors.requiredActions', params: { actions: missing.join(', ') } }])
  return chosen
}

type CustomRoleRow = typeof customRoles.$inferSelect

/**
 * A role's field rules as stored (decision 0006 point 16): `edit` and collections left without rules dropped. VALIDATION for
 * a collection or a top-level field that does not exist, and for any rule on a plugin's role, which holds no
 * collection's actions.
 */
function checkFieldRules(input: z.infer<typeof FieldRulesInput>, role?: Pick<CustomRoleRow, 'plugin'>): FieldRules {
  const rules: FieldRules = {}
  for (const [collection, fields] of Object.entries(input)) {
    const kept = Object.fromEntries(Object.entries(fields).filter(([, access]) => access !== 'edit')) as FieldRules[string]
    if (Object.keys(kept).length) rules[collection] = kept
  }
  const problem = role?.plugin && Object.keys(rules).length
    ? `The ${role.plugin} plugin's role holds no collection's actions, so it has no field rules`
    : fieldRuleProblem(rules)
  if (problem) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'fieldRules', message: problem }])
  return rules
}

/**
 * A role's entry limits as stored (decision 0006 point 17): `all` dropped. VALIDATION for a collection that does not
 * exist or holds a single entry, and for any limit on a plugin's role, which holds no collection's actions.
 */
function checkEntryLimits(input: z.infer<typeof EntryLimitsInput>, role?: Pick<CustomRoleRow, 'plugin'>): EntryLimits {
  const limits: EntryLimits = Object.fromEntries(Object.entries(input).filter(([, limit]) => limit !== 'all')) as EntryLimits
  const problem = role?.plugin && Object.keys(limits).length
    ? `The ${role.plugin} plugin's role holds no collection's actions, so it has no entry limits`
    : entryLimitProblem(limits)
  if (problem) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'entryLimits', message: problem }])
  return limits
}

/** Whether two sets of entry limits are the same, whatever their order. */
const sameLimits = (a: EntryLimits, b: EntryLimits) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())

/** Whether two sets of field rules are the same, whatever their order. */
const sameRules = (a: FieldRules, b: FieldRules) => JSON.stringify(sortedRules(a)) === JSON.stringify(sortedRules(b))
const sortedRules = (rules: FieldRules) => Object.keys(rules).sort().map(collection => [collection, Object.entries(rules[collection]!).sort()])

/** The actions a plugin's role may hold: the plugin's own, as registered now. */
function pluginActions(plugin: string): string[] {
  return listActions().filter(action => action.startsWith(`${plugin}.`) && isAssignable(action))
}

const sorted = (list: readonly string[]): string[] => [...new Set(list)].sort()
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index])

/** The actions an admin can choose from on the Roles screen. Permission: `team.manage`. */
export async function listAssignableActions(ctx: ServiceContext): Promise<string[]> {
  assertCan(ctx.actor, 'team.manage')
  return assignable()
}

/** Every custom role with how many users have it. Permission: `team.manage`. */
export async function listCustomRoles(ctx: ServiceContext): Promise<CustomRole[]> {
  assertCan(ctx.actor, 'team.manage')
  const rows = await ctx.db.select().from(customRoles).orderBy(asc(customRoles.name))
  const counts = await ctx.db.select({ key: teamMembers.customRole, users: count() }).from(teamMembers).groupBy(teamMembers.customRole)
  const usersOf = new Map(counts.map(row => [row.key, row.users]))
  return rows.map(row => toCustomRole(row, usersOf.get(row.key) ?? 0))
}

function toCustomRole(row: CustomRoleRow, users: number): CustomRole {
  const view = roleView(row.grants)
  return { key: row.key, name: row.name, description: row.description, actions: view.actions, plugin: row.plugin, required: row.required, manages: view.gives, fieldRules: view.fieldRules, entryLimits: view.entryLimits, users, updatedAt: row.updatedAt.toISOString() }
}

/**
 * Creates a custom role, with its field rules (decision 0006 point 16) and entry limits (point 17). Permission: `team.manage`. VALIDATION for
 * actions that are unknown or stay with admins, and for field rules naming a collection or field that does not exist;
 * CONFLICT for a key that is taken. Audit `roles.create`.
 */
export async function createCustomRole(ctx: ServiceContext, input: z.input<typeof CreateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { key, name, description, actions: chosen, fieldRules: chosenRules, entryLimits: chosenLimits } = parseInput(CreateCustomRoleInput, input)
  const actions = checkActions(chosen)
  const fieldRules = checkFieldRules(chosenRules ?? {})
  const entryLimits = checkEntryLimits(chosenLimits ?? {})
  const created = await ctx.db.transaction(async (tx) => {
    // The key's index decides: a create of the same key at the same moment waits for this one, then finds it taken.
    const [row] = await tx.insert(customRoles).values({ key, name, description, grants: roleGrants({ actions, fieldRules, entryLimits }) }).onConflictDoNothing({ target: customRoles.key }).returning()
    if (!row) throw conflict({ key: 'team.errors.roleTaken', params: { key } }, `A role "${key}" already exists`)
    await recordAudit(tx, ctx, { action: 'roles.create', targetType: 'role', targetId: key, summary: `Created the role ${name}`, meta: { actions, ...(Object.keys(fieldRules).length ? { fieldRules } : {}), ...(Object.keys(entryLimits).length ? { entryLimits } : {}) } })
    return row
  })
  await customRolesChanged(ctx)
  return toCustomRole(created, 0)
}

/**
 * Changes a custom role's name, description, actions, field rules and entry limits (left out: they stay); its users get them on their
 * next request. Permission:
 * `team.manage`. NOT_FOUND; VALIDATION as for creating, and for a plugin's role an action that is not the plugin's
 * own or a required action left out (its `team.roles.give` stays as the plugin declared it). With `baseUpdatedAt` (the role as
 * the form read it), CONFLICT `common.errors.changedMeanwhile` when someone else saved it since, so a stale form never puts back an action
 * another admin took off (concurrency pass CP1). Audit `roles.update` with the actions added and removed, and the field rules
 * and entry limits when they changed.
 */
export async function updateCustomRole(ctx: ServiceContext, key: string, input: z.input<typeof UpdateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { name, description, actions: chosen, fieldRules: chosenRules, entryLimits: chosenLimits, baseUpdatedAt } = parseInput(UpdateCustomRoleInput, input)
  await ctx.db.transaction(async (tx) => {
    const [before] = await tx.select().from(customRoles).where(eq(customRoles.key, key)).for('update')
    if (!before) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    assertUnchangedSince(baseUpdatedAt, before.updatedAt)
    const was = roleView(before.grants)
    const actions = checkActions(chosen, before)
    const fieldRules = chosenRules === undefined ? was.fieldRules : checkFieldRules(chosenRules, before)
    const entryLimits = chosenLimits === undefined ? was.entryLimits : checkEntryLimits(chosenLimits, before)
    // A plugin role's `team.roles.give` stays as the plugin declared it.
    const grants = roleGrants({ actions, fieldRules, entryLimits, gives: was.gives })
    // Always later than the version read, even within its millisecond: a form read before this save must not match it.
    const updatedAt = new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1))
    await tx.update(customRoles).set({ name, description, grants, updatedAt }).where(eq(customRoles.key, key))
    await recordAudit(tx, ctx, {
      action: 'roles.update',
      targetType: 'role',
      targetId: key,
      summary: `Changed the role ${name}`,
      meta: { added: actions.filter(action => !was.actions.includes(action)), removed: was.actions.filter(action => !actions.includes(action)), ...(sameRules(fieldRules, was.fieldRules) ? {} : { fieldRules }), ...(sameLimits(entryLimits, was.entryLimits) ? {} : { entryLimits }), ...(before.plugin ? { plugin: before.plugin } : {}) }
    })
  })
  await customRolesChanged(ctx)
  return (await listCustomRoles(ctx)).find(role => role.key === key)!
}

/**
 * Deletes a custom role. Permission: `team.manage`. NOT_FOUND; CONFLICT while users have it, and for a plugin's role
 * while the plugin is installed. Audit `roles.delete`.
 */
export async function deleteCustomRole(ctx: ServiceContext, key: string): Promise<void> {
  assertCan(ctx.actor, 'team.manage')
  await ctx.db.transaction(async (tx) => {
    const [role] = await tx.select().from(customRoles).where(eq(customRoles.key, key)).for('update')
    if (!role) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    if (role.plugin && installedPlugins().some(plugin => plugin.name === role.plugin)) {
      throw conflict({ key: 'team.errors.pluginRoleInstalled', params: { plugin: role.plugin } }, `This role belongs to the ${role.plugin} plugin: it goes when the plugin is removed`)
    }
    const [used] = await tx.select({ users: count() }).from(teamMembers).where(eq(teamMembers.customRole, key))
    if (used!.users > 0) throw conflict({ key: 'team.errors.roleInUse', params: { count: used!.users } }, `${used!.users} team member(s) have this role: give them another role first`)
    await tx.delete(customRoles).where(eq(customRoles.key, key))
    await recordAudit(tx, ctx, { action: 'roles.delete', targetType: 'role', targetId: key, summary: `Deleted the role ${role.name}` })
  })
  await customRolesChanged(ctx)
}

/** The actor of the plugin roles' upkeep at start, in the audit log: `system: plugin roles`. */
const upkeep = { actor: systemActor('plugin roles'), via: 'cli' as const }

/**
 * Keeps the roles the loaded plugins declare (`permissions.roles`, plugin roles) as their custom roles, at start, once
 * the plugins registered their actions:
 * - a new role is added with its label as name, its required and default actions, and the roles it gives
 *   (`team.roles.give`, was `manages`);
 * - a role kept from before takes the plugin's required actions and the roles it gives as declared now, and the
 *   default actions it newly declares; what an admin chose stays (an action the plugin no longer has goes);
 * - a role the plugin no longer declares goes, as on removal (`removePluginRoles`).
 * Only the plugins given: a plugin that did not load keeps its roles. Audit `roles.create`, `roles.update` and
 * `roles.delete` by `system: plugin roles` when something changed.
 */
export async function syncPluginRoles(db: Database, plugins: readonly Pick<ShadePlugin, 'name' | 'permissions'>[]): Promise<void> {
  await db.transaction(async (tx) => {
    // One container at a time.
    await advisoryLock(tx, 'plugin-roles')
    for (const plugin of plugins) {
      const own = new Set<string>(declaredActionsOf(plugin.permissions))
      const rows = await tx.select().from(customRoles).where(eq(customRoles.plugin, plugin.name)).for('update')
      const keys = new Set<string>()
      for (const [name, role] of declaredTeamRoles(plugin.permissions)) {
        const key = teamRoleKey(plugin.name, name)
        keys.add(key)
        const required = sorted(role.required)
        const defaults = sorted(role.actions)
        // Kept under the audit meta's name of before (`manages`): stored names don't change (decision 0050 point 10).
        const manages = sorted(role.gives.map(other => teamRoleKey(plugin.name, other)))
        const before = rows.find(row => row.key === key)
        if (!before) {
          const actions = sorted([...required, ...defaults])
          await tx.insert(customRoles).values({ key, name: role.label, description: role.description ?? '', grants: roleGrants({ actions, gives: manages }), plugin: plugin.name, required, declared: defaults })
          await recordAudit(tx, upkeep, { action: 'roles.create', targetType: 'role', targetId: key, summary: `Added the ${plugin.name} plugin's role ${name}`, meta: { plugin: plugin.name, actions, required, manages } })
          continue
        }
        // Newly declared defaults join; an admin's choices stay, within the plugin's actions.
        const was = roleView(before.grants)
        const added = defaults.filter(action => !before.declared.includes(action))
        const actions = sorted([...was.actions.filter(action => own.has(action)), ...required, ...added])
        if (sameList(actions, was.actions) && sameList(required, before.required) && sameList(manages, sorted(was.gives)) && sameList(defaults, before.declared)) continue
        await tx.update(customRoles).set({ grants: roleGrants({ actions, gives: manages }), required, declared: defaults, updatedAt: new Date() }).where(eq(customRoles.key, key))
        await recordAudit(tx, upkeep, {
          action: 'roles.update',
          targetType: 'role',
          targetId: key,
          summary: `Updated the ${plugin.name} plugin's role ${before.name}`,
          meta: { plugin: plugin.name, added: actions.filter(action => !was.actions.includes(action)), removed: was.actions.filter(action => !actions.includes(action)), required, manages }
        })
      }
      for (const row of rows) if (!keys.has(row.key)) await dropPluginRole(tx, upkeep, row)
    }
  })
}

/**
 * Removes a plugin's roles, when the plugin is removed (in the caller's transaction; call `customRolesChanged` after it
 * committed). Their members are deactivated, lose the role and are marked `needsRole`: they are kept, with their audit
 * history, and can't sign in until an admin gives them another role in the request that reactivates them. Audit `roles.delete` per role and `team.manage`
 * per member, with the plugin's name.
 */
export async function removePluginRoles(tx: DbOrTx, ctx: Pick<ServiceContext, 'actor' | 'via'>, plugin: string): Promise<{ roles: number, deactivated: number }> {
  const rows = await tx.select().from(customRoles).where(eq(customRoles.plugin, plugin)).for('update')
  let deactivated = 0
  for (const row of rows) deactivated += await dropPluginRole(tx, ctx, row)
  return { roles: rows.length, deactivated }
}

/** Deletes one plugin role, deactivating its members first; how many members it had. */
async function dropPluginRole(tx: DbOrTx, ctx: Pick<ServiceContext, 'actor' | 'via'>, role: CustomRoleRow): Promise<number> {
  const members = await tx.select({ id: teamMembers.id, email: teamMembers.email, active: teamMembers.active }).from(teamMembers).where(eq(teamMembers.customRole, role.key)).for('update')
  if (members.length) {
    const ids = members.map(member => member.id)
    await tx.update(teamMembers).set({ active: false, customRole: null, needsRole: true }).where(and(inArray(teamMembers.id, ids), eq(teamMembers.customRole, role.key)))
    await tx.delete(authSessions).where(inArray(authSessions.userId, ids))
    for (const member of members) {
      await recordAudit(tx, ctx, {
        action: 'team.manage',
        targetType: 'team-member',
        targetId: member.id,
        summary: `Deactivated ${member.email}: the ${role.plugin ?? ''} plugin's role ${role.name} is gone`,
        meta: { plugin: role.plugin, changes: { active: { from: member.active, to: false }, customRole: { from: role.key, to: null } } }
      })
    }
  }
  await tx.delete(customRoles).where(eq(customRoles.key, role.key))
  await recordAudit(tx, ctx, { action: 'roles.delete', targetType: 'role', targetId: role.key, summary: `Removed the ${role.plugin ?? ''} plugin's role ${role.name}`, meta: { plugin: role.plugin, members: members.length } })
  return members.length
}

/**
 * The custom roles the caller may give on the Team screen: every one for an admin (`team.manage`); for a plugin role
 * that manages others (plugin roles), only the roles it manages; without their counts of members. FORBIDDEN otherwise.
 */
export async function listGivableRoles(ctx: ServiceContext): Promise<CustomRole[]> {
  const scope = teamScopeOf(ctx.actor)
  const rows = await ctx.db.select().from(customRoles).where(scope.all ? undefined : inArray(customRoles.key, [...scope.gives])).orderBy(asc(customRoles.name))
  return rows.map(row => toCustomRole(row, 0))
}
