import { asc, count, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, listActions, setCustomRoles } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { CreateCustomRoleInput, isAssignable, UpdateCustomRoleInput, type CustomRole } from '../shared/roles.ts'
import { customRoles, teamMembers } from '../../../kernel/identity/identity.sql.ts'

/*
 * Custom roles (decision 0006): named sets of actions for editors, kept in `custom_roles`. The permission check reads
 * them from memory (`setCustomRoles`): loaded at start and after each change here; every other container re-reads them
 * when a change is announced (the `roles` message) and every 60 seconds (decision 0003 point 3).
 */

/** Loads the roles in this process, and tells the other containers to (after the change committed). */
async function rolesChanged(ctx: ServiceContext): Promise<void> {
  await loadCustomRoles(ctx.db)
  announce(ctx, 'roles', 'changed')
}

/** Loads every custom role into the permission check. */
export async function loadCustomRoles(db: DbOrTx): Promise<void> {
  const rows = await db.select().from(customRoles)
  setCustomRoles(rows.map(row => ({ key: row.key, name: row.name, actions: row.actions })))
}

/** The actions a custom role may hold now: every registered action except the admins' own. */
function assignable(): string[] {
  return listActions().filter(isAssignable)
}

function checkActions(actions: readonly string[]): string[] {
  const allowed = new Set(assignable())
  const refused = [...new Set(actions)].filter(action => !allowed.has(action))
  if (refused.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'actions', message: `Not allowed in a custom role: ${refused.join(', ')}` }])
  return [...new Set(actions)].sort()
}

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
  return rows.map(row => ({ key: row.key, name: row.name, description: row.description, actions: row.actions, users: usersOf.get(row.key) ?? 0, updatedAt: row.updatedAt.toISOString() }))
}

/**
 * Creates a custom role. Permission: `team.manage`. VALIDATION for actions that are unknown or stay with admins;
 * CONFLICT for a key that is taken. Audit `roles.create`.
 */
export async function createCustomRole(ctx: ServiceContext, input: z.input<typeof CreateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { key, name, description, actions: chosen } = parseInput(CreateCustomRoleInput, input)
  const actions = checkActions(chosen)
  const created = await ctx.db.transaction(async (tx) => {
    const [taken] = await tx.select({ key: customRoles.key }).from(customRoles).where(eq(customRoles.key, key))
    if (taken) throw conflict({ key: 'team.errors.roleTaken', params: { key } }, `A role "${key}" already exists`)
    const [row] = await tx.insert(customRoles).values({ key, name, description, actions }).returning()
    await recordAudit(tx, ctx, { action: 'roles.create', targetType: 'role', targetId: key, summary: `Created the role ${name}`, meta: { actions } })
    return row!
  })
  await rolesChanged(ctx)
  return { key, name, description, actions, users: 0, updatedAt: created.updatedAt.toISOString() }
}

/**
 * Changes a custom role's name, description and actions; its users get them on their next request. Permission:
 * `team.manage`. NOT_FOUND; VALIDATION as for creating. Audit `roles.update` with the actions added and removed.
 */
export async function updateCustomRole(ctx: ServiceContext, key: string, input: z.input<typeof UpdateCustomRoleInput>): Promise<CustomRole> {
  assertCan(ctx.actor, 'team.manage')
  const { name, description, actions: chosen } = parseInput(UpdateCustomRoleInput, input)
  const actions = checkActions(chosen)
  await ctx.db.transaction(async (tx) => {
    const [before] = await tx.select().from(customRoles).where(eq(customRoles.key, key)).for('update')
    if (!before) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    await tx.update(customRoles).set({ name, description, actions, updatedAt: new Date() }).where(eq(customRoles.key, key))
    await recordAudit(tx, ctx, {
      action: 'roles.update',
      targetType: 'role',
      targetId: key,
      summary: `Changed the role ${name}`,
      meta: { added: actions.filter(action => !before.actions.includes(action)), removed: before.actions.filter(action => !actions.includes(action)) }
    })
  })
  await rolesChanged(ctx)
  return (await listCustomRoles(ctx)).find(role => role.key === key)!
}

/** Deletes a custom role. Permission: `team.manage`. NOT_FOUND; CONFLICT while users have it. Audit `roles.delete`. */
export async function deleteCustomRole(ctx: ServiceContext, key: string): Promise<void> {
  assertCan(ctx.actor, 'team.manage')
  await ctx.db.transaction(async (tx) => {
    const [role] = await tx.select().from(customRoles).where(eq(customRoles.key, key)).for('update')
    if (!role) throw notFound({ key: 'team.errors.roleNotFound' }, 'Role not found')
    const [used] = await tx.select({ users: count() }).from(teamMembers).where(eq(teamMembers.customRole, key))
    if (used!.users > 0) throw conflict({ key: 'team.errors.roleInUse', params: { count: used!.users } }, `${used!.users} team member(s) have this role: give them another role first`)
    await tx.delete(customRoles).where(eq(customRoles.key, key))
    await recordAudit(tx, ctx, { action: 'roles.delete', targetType: 'role', targetId: key, summary: `Deleted the role ${role.name}` })
  })
  await rolesChanged(ctx)
}
