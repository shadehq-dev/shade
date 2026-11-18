import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { and, asc, eq, getTableColumns, getTableName, inArray, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { SYSTEM_ACTOR_ID } from '../../../kernel/actor.ts'
import { requestUserOf, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { forbidden, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { requiredPlugins } from '../../../kernel/plugins/requires.ts'
import { snakeName } from '../../../kernel/plugins/names.ts'
import type { PluginUserRole } from '../../../kernel/plugins/define.ts'
import { includedUserRoles, sharedUserRolesOf, storedUserRole, userRoleAbilities, userRolesOf } from '../../../kernel/plugins/user-roles.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { GiveUserRoleInput, type UserRoleOption, type UserMembership } from '../shared/roles.ts'
import { userMemberships, users } from './users.sql.ts'
// What this part keeps about people (the memberships are personal data, decision 0011).
import './kept-data.ts'

/*
 * User roles (decision 0011): plugins declare them (the users feature part registers them here), core keeps who has
 * which (`user_memberships`) and checks them before a plugin's code runs. Roles are given and taken in two ways only,
 * both audited: by admins on the user's screen (`users.roles`), and by users whose role can give lower ones
 * (`users.roles.give`, decision 0050 point 9), through the SDK's `assignUserRole`, in their own scopes and the plugin's own roles only.
 */

/** A role of a loaded plugin, as the feature part registered it. */
interface RegisteredRole {
  plugin: string
  /** Its short name (`staff`). */
  name: string
  /** As stored: `<plugin>:<role>`. */
  stored: string
  /** Every ability it gives, those of the roles it includes too, by short name. */
  abilities: string[]
  /** Every role it includes, directly or through others, by short name. */
  includes: string[]
  /** The roles its members give and take (`users.roles.give`). */
  gives: string[]
  /** Its scope table, when it has one. */
  scope: { name: string, table: PgTable, id: PgColumn, label: PgColumn | null } | null
  /** Every account with a confirmed address has it, without a membership (`default: true`). */
  isDefault: boolean
}

/** Every loaded plugin's roles, by stored name, and what each plugin requires and shares. */
const roles = new Map<string, RegisteredRole>()
const plugins = new Map<string, { requires: string[], shares: string[] }>()

/** Forgets every plugin's roles (the feature part, before the plugins load again). */
export function resetUserRoles(): void {
  roles.clear()
  plugins.clear()
}

/** Registers a checked plugin's roles (the feature part). `tables` are its tables by SQL name. */
export function registerUserRoles(plugin: { name: string, users?: unknown, requires?: unknown, shares?: unknown }, tables: ReadonlyMap<string, PgTable>): void {
  const declared = userRolesOf(plugin)
  for (const name of Object.keys(declared)) {
    const scopeName = declared[name]!.scope
    const table = scopeName ? tables.get(`${snakeName(plugin.name)}_${scopeName}`) : undefined
    const columns = table ? Object.values(getTableColumns(table)) as PgColumn[] : []
    const id = columns.find(column => column.name === 'id')
    roles.set(storedUserRole(plugin.name, name), {
      plugin: plugin.name,
      name,
      stored: storedUserRole(plugin.name, name),
      abilities: userRoleAbilities(declared, name),
      includes: includedUserRoles(declared, name),
      gives: [...declared[name]!.gives],
      scope: scopeName && table && id ? { name: scopeName, table, id, label: columns.find(column => column.name === 'name' || column.name === 'title') ?? null } : null,
      isDefault: declared[name]!.isDefault
    })
  }
  plugins.set(plugin.name, { requires: Object.keys(requiredPlugins(plugin)), shares: sharedUserRolesOf(plugin) })
}

/**
 * True when a membership fits its role as the plugin declares it now (decision 0011): for a scoped role, a scope given
 * for that same table; for a role without one, no scope. One given before the role had a scope, for another table, or
 * before its scope was removed gives nothing (routes, `inScope`, `users.roles.give`): an update never widens what an existing
 * member may do. The admin sees it marked, and can take it.
 */
export function membershipFits(role: Pick<RegisteredRole, 'scope'>, row: { scope: string | null, scopeTable: string | null }): boolean {
  return role.scope ? row.scope !== null && row.scopeTable === role.scope.name : row.scope === null && row.scopeTable === null
}

/** True when any loaded plugin has roles, or can see another's: otherwise a user route reads no memberships. */
const seesRoles = (plugin: string) => [...roles.values()].some(role => role.plugin === plugin)
  || (plugins.get(plugin)?.requires ?? []).some(required => (plugins.get(required)?.shares.length ?? 0) > 0)

/**
 * The roles `plugin` can see, by stored name, with the name it knows each by (decision 0011): its own by their short
 * name, and the roles shared by the plugins it requires as `<plugin>:<role>`, their abilities named the same way.
 */
function visibleRoles(plugin: string): Map<string, { role: string, abilities: string[], source: RegisteredRole }> {
  const visible = new Map<string, { role: string, abilities: string[], source: RegisteredRole }>()
  for (const role of roles.values()) {
    if (role.plugin === plugin) visible.set(role.stored, { role: role.name, abilities: role.abilities, source: role })
  }
  for (const required of plugins.get(plugin)?.requires ?? []) {
    for (const name of plugins.get(required)?.shares ?? []) {
      const role = roles.get(storedUserRole(required, name))
      if (role) visible.set(role.stored, { role: role.stored, abilities: role.abilities.map(ability => `${required}:${ability}`), source: role })
    }
  }
  return visible
}

/**
 * A user's roles as `plugin` sees them (decision 0011), read from the memberships now: what a user route's
 * `request.user.roles` holds, and what its `{ user: '<ability>' }` is checked against. Another plugin's roles only when
 * a plugin it requires shares them. The default roles (`default: true`) come with every account whose address is
 * confirmed, without a membership: read from the account now too, so an unconfirmed one never has them.
 */
export async function userRolesFor(db: DbOrTx, userId: string, plugin: string): Promise<PluginUserRole[]> {
  if (!seesRoles(plugin)) return []
  const visible = visibleRoles(plugin)
  if (!visible.size) return []
  const rows = await db.select({ role: userMemberships.role, scope: userMemberships.scope, scopeTable: userMemberships.scopeTable }).from(userMemberships)
    .where(and(eq(userMemberships.userId, userId), inArray(userMemberships.role, [...visible.keys()])))
    .orderBy(asc(userMemberships.role), asc(userMemberships.scope))
  const held: PluginUserRole[] = rows.filter(row => membershipFits(visible.get(row.role)!.source, row)).map((row) => {
    const seen = visible.get(row.role)!
    return { role: seen.role, scope: row.scope, abilities: seen.abilities }
  })
  const defaults = [...visible.values()].filter(seen => seen.source.isDefault && !held.some(role => role.role === seen.role))
  if (!defaults.length) return held
  const key = normalizeUuid(userId)
  const [account] = key ? await db.select({ confirmed: users.emailVerified }).from(users).where(eq(users.id, key)) : []
  if (!account?.confirmed) return held
  return [...held, ...defaults.map(seen => ({ role: seen.role, scope: null, abilities: seen.abilities }))]
    .sort((a, b) => a.role.localeCompare(b.role) || (a.scope ?? '').localeCompare(b.scope ?? ''))
}

/** The account a change is for: by id, or by its (lowercase) address. */
async function accountOf(db: DbOrTx, who: { id: string } | { email: string }) {
  if ('id' in who) {
    const key = typeof who.id === 'string' ? normalizeUuid(who.id) : null
    const [row] = key ? await db.select().from(users).where(eq(users.id, key)) : []
    return row ?? null
  }
  const email = typeof who.email === 'string' ? who.email.trim().toLowerCase() : ''
  const [row] = email ? await db.select().from(users).where(eq(users.email, email)) : []
  return row ?? null
}

/** The scope a change names, checked against the role: a row of its scope table for a scoped role, none otherwise. */
async function checkedScope(db: DbOrTx, role: RegisteredRole, scope: string | null | undefined): Promise<string | null> {
  if (!role.scope) {
    if (scope) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `The role ${role.stored} has no scope` }])
    return null
  }
  if (typeof scope !== 'string' || !scope.trim() || scope.length > 200) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `The role ${role.stored} is given for one of ${role.plugin}'s ${role.scope.name}: choose one` }])
  const [row] = await db.select({ id: role.scope.id }).from(role.scope.table).where(sql`${role.scope.id}::text = ${scope}`).limit(1)
  if (!row) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `No such ${role.scope.name} in ${role.plugin}` }])
  return String(row.id)
}

/** Who gave or took a role: a team member (an admin) or a user whose role can give it. */
type Giver = { teamMember: string } | { user: string }

/** Writes a change of one membership, audited: give or take. Returns whether anything changed. */
async function writeChange(tx: DbOrTx, ctx: ServiceContext, change: {
  userId: string
  role: RegisteredRole
  scope: string | null
  take: boolean
  by: Giver
}): Promise<boolean> {
  const { role, scope, userId } = change
  const scopeTable = scope === null ? null : role.scope?.name ?? null
  const where = and(
    eq(userMemberships.userId, userId),
    eq(userMemberships.role, role.stored),
    scope === null ? sql`${userMemberships.scope} is null` : eq(userMemberships.scope, scope),
    scopeTable === null ? sql`${userMemberships.scopeTable} is null` : eq(userMemberships.scopeTable, scopeTable)
  )
  const changed = change.take
    ? (await tx.delete(userMemberships).where(where).returning({ id: userMemberships.id })).length > 0
    : (await tx.insert(userMemberships).values({
        userId,
        role: role.stored,
        scope,
        scopeTable,
        // The system (the command line) is no account.
        givenByTeamMember: 'teamMember' in change.by && change.by.teamMember !== SYSTEM_ACTOR_ID ? change.by.teamMember : null,
        givenByUser: 'user' in change.by ? change.by.user : null
      }).onConflictDoNothing().returning({ id: userMemberships.id })).length > 0
  if (changed) {
    const where = scope ? ` in ${role.scope?.name ?? 'scope'} ${scope}` : ''
    await recordAudit(tx, ctx, {
      action: 'users.roles',
      targetType: 'user',
      targetId: userId,
      summary: `${change.take ? 'Took' : 'Gave'} the user role ${role.stored}${where}${'user' in change.by ? ', as a user whose role can give it' : ''}`,
      meta: {
        change: change.take ? 'take' : 'give',
        role: role.stored,
        scope,
        // A role whose members give roles themselves is a security alert when given (decision 0019).
        givesRoles: role.gives.length > 0,
        by: change.by
      }
    })
  }
  return changed
}

/** The change a plugin asks for through `assignUserRole` (decision 0011). */
export const AssignUserRoleInput = z.strictObject({
  user: z.union([z.strictObject({ id: z.string().max(100) }), z.strictObject({ email: z.string().trim().max(320) })]),
  role: z.string().min(1).max(200),
  scope: z.string().max(200).nullable().optional(),
  take: z.boolean().optional()
})

/**
 * A user gives or takes a role of `plugin` (decision 0011), as the SDK's `assignUserRole` asks; core checks, from the
 * memberships now, never from what the plugin hands over:
 * - the role is `plugin`'s own, never another plugin's (shared or not): FORBIDDEN;
 * - the giver has a role of `plugin` that can give it (`users.roles.give`), which `validatePlugin` keeps to the roles it
 *   includes, so never their own level or above; for a scoped role, in a scope where they have that role themselves
 *   (or a role without a scope that can give it): FORBIDDEN otherwise, also for a plugin with no `users.roles.give` at all;
 * - never their own roles, and only an account with a confirmed address (FORBIDDEN, NOT_FOUND for none);
 * - the scope is a row of the role's scope table (VALIDATION);
 * - `byUserId` is the user of the request `ctx` was made for (`bindRequestUser`, which only the plugin dispatcher calls
 *   on a user route): FORBIDDEN in a schedule, on a public or session route, or for anyone else.
 * Audited as `users.roles`, by the plugin, naming the user who did it.
 */
export async function assignUserRoleAs(ctx: ServiceContext, plugin: string, byUserId: string, input: z.input<typeof AssignUserRoleInput>): Promise<{ changed: boolean }> {
  const change = parseInput(AssignUserRoleInput, input)
  const by = normalizeUuid(byUserId)
  if (!by) throw forbidden({ key: 'users.errors.signedInOnly' }, 'Only a signed-in user gives roles')
  // Only the user of the request this context was made for: never a schedule, a public or session route, or an id a
  // plugin took from a request body (decision 0011).
  if (normalizeUuid(requestUserOf(ctx) ?? '') !== by) throw forbidden({ key: 'users.errors.requestUserOnly' }, 'Only the signed-in user of this request gives roles')
  if (change.role.includes(':') && !change.role.startsWith(`${plugin}:`)) throw forbidden({ key: 'users.errors.ownRolesOnly' }, 'A plugin gives only its own user roles')
  const role = roles.get(change.role.includes(':') ? change.role : storedUserRole(plugin, change.role))
  if (!role || role.plugin !== plugin) throw notFound({ key: 'users.errors.noUserRole', params: { plugin, role: change.role } }, `The ${plugin} plugin has no user role "${change.role}"`)
  return ctx.db.transaction(async (tx) => {
    const target = await accountOf(tx, change.user)
    if (!target || !target.emailVerified) throw notFound({ key: 'users.errors.noConfirmedUser' }, 'No user account with a confirmed address')
    if (target.id === by) throw forbidden({ key: 'users.errors.ownRoles' }, 'A user cannot change their own roles')
    // The giver's roles of this plugin, now: those whose `users.roles.give` names the role.
    const givers = new Map([...roles.values()].filter(candidate => candidate.plugin === plugin && candidate.gives.includes(role.name)).map(giver => [giver.stored, giver]))
    // Locked until this change is written, so an admin taking the giver's role meanwhile waits for it, or wins.
    const held = givers.size
      ? (await tx.select({ role: userMemberships.role, scope: userMemberships.scope, scopeTable: userMemberships.scopeTable }).from(userMemberships)
          .where(and(eq(userMemberships.userId, by), inArray(userMemberships.role, [...givers.keys()]))).for('share'))
          .filter(row => membershipFits(givers.get(row.role)!, row))
      : []
    const scope = await checkedScope(tx, role, change.scope)
    const allowed = held.some(row => row.scope === null || row.scope === scope)
    if (!allowed) throw forbidden({ key: `users.errors.mayNot${change.take ? 'Take' : 'Give'}${scope ? 'Here' : ''}`, params: { role: role.name } }, `You may not ${change.take ? 'take' : 'give'} the role ${role.name}${scope ? ' here' : ''}`)
    return { changed: await writeChange(tx, ctx, { userId: target.id, role, scope, take: !!change.take, by: { user: by } }) }
  })
}

// ─── admins (the user's screen) ──────────────────────────────────────────────────────────────

const optionOf = (role: RegisteredRole): Omit<UserRoleOption, 'scopes'> => ({
  role: role.stored,
  plugin: role.plugin,
  name: role.name,
  abilities: role.abilities.map(ability => `${role.plugin}.${ability}`),
  includes: role.includes.map(name => storedUserRole(role.plugin, name)),
  gives: role.gives.map(name => storedUserRole(role.plugin, name)),
  scope: role.scope?.name ?? null
})

/** At most this many scope rows are offered per role, by label. */
const SCOPE_OPTIONS = 200

/**
 * Every loaded plugin's user roles that can be given (decision 0011; never a default role, which every account has),
 * with what each gives and can give, and the rows it can be given for (a location, a team) when it has a scope.
 * Permission `users.roles`.
 */
export async function listUserRoleOptions(ctx: ServiceContext): Promise<UserRoleOption[]> {
  assertCan(ctx.actor, 'users.roles')
  const options: UserRoleOption[] = []
  // A default role is every confirmed account's already: nobody gives it.
  for (const role of [...roles.values()].filter(role => !role.isDefault).sort((a, b) => a.stored.localeCompare(b.stored))) {
    const scopes = role.scope
      ? (await ctx.db.select({ id: role.scope.id, label: role.scope.label ?? role.scope.id }).from(role.scope.table).orderBy(asc(role.scope.label ?? role.scope.id)).limit(SCOPE_OPTIONS))
          .map(row => ({ id: String(row.id), label: String(row.label ?? row.id) }))
      : []
    options.push({ ...optionOf(role), scopes })
  }
  return options
}

/** The scope's label, for the admin: its row's `name` or `title`. */
async function scopeLabels(db: DbOrTx, rows: { role: string, scope: string | null, scopeTable: string | null }[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>()
  for (const row of rows) {
    const role = roles.get(row.role)
    if (!row.scope || !role?.scope?.label || !membershipFits(role, row) || labels.has(`${row.role}|${row.scope}`)) continue
    const [found] = await db.select({ label: role.scope.label }).from(role.scope.table).where(sql`${role.scope.id}::text = ${row.scope}`).limit(1)
    if (found) labels.set(`${row.role}|${row.scope}`, String(found.label))
  }
  return labels
}

/**
 * A user's roles, for the admin (decision 0011): each with its scope and who gave it; one of a plugin that is not
 * loaded any more is marked `known: false`, one whose role's scope changed since `outdated` (both give nothing, and can
 * only be taken). Permission `users.roles`.
 * NOT_FOUND.
 */
export async function listUserMemberships(ctx: ServiceContext, userId: string): Promise<UserMembership[]> {
  assertCan(ctx.actor, 'users.roles')
  const user = await accountOf(ctx.db, { id: userId })
  if (!user) throw notFound({ key: 'users.errors.userNotFound' }, 'User not found')
  const giver = sql`${users.id} = ${userMemberships.givenByUser}`
  const rows = await ctx.db.select({
    id: userMemberships.id,
    role: userMemberships.role,
    scope: userMemberships.scope,
    scopeTable: userMemberships.scopeTable,
    createdAt: userMemberships.createdAt,
    givenByUser: userMemberships.givenByUser,
    givenByTeamMember: userMemberships.givenByTeamMember,
    userName: sql<string | null>`(select ${users.name} from ${users} where ${giver})`
  }).from(userMemberships)
    .where(eq(userMemberships.userId, user.id)).orderBy(asc(userMemberships.role), asc(userMemberships.scope))
  const [labels, admins] = await Promise.all([scopeLabels(ctx.db, rows), teamMemberNames(ctx.db, rows.map(row => row.givenByTeamMember))])
  return rows.map((row) => {
    const role = roles.get(row.role)
    return {
      id: row.id,
      role: row.role,
      known: !!role,
      outdated: !!role && !membershipFits(role, row),
      scope: row.scope,
      scopeLabel: row.scope ? labels.get(`${row.role}|${row.scope}`) ?? null : null,
      givenBy: row.givenByTeamMember ? { kind: 'admin', name: admins.get(row.givenByTeamMember) ?? null } : row.givenByUser ? { kind: 'user', name: row.userName ?? null } : null,
      createdAt: toIso(row.createdAt)
    } satisfies UserMembership
  })
}

/**
 * An admin gives a user a role (decision 0011): any loaded plugin's, for one of its scope rows when it has a scope, to
 * an account with a confirmed address. Permission `users.roles`. NOT_FOUND; VALIDATION for an unknown role or scope,
 * a default role (every confirmed account has it), and when the user has it already. Audited as `users.roles`; a role that can give others raises a security alert.
 */
export async function giveUserRole(ctx: ServiceContext, userId: string, input: z.input<typeof GiveUserRoleInput>): Promise<UserMembership[]> {
  assertCan(ctx.actor, 'users.roles')
  const { role: name, scope } = parseInput(GiveUserRoleInput, input)
  const role = roles.get(name)
  if (!role) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'No plugin has this user role', key: 'users.errors.noPluginRole' }])
  if (role.isDefault) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'Every account with a confirmed address has this role already', key: 'users.errors.defaultRole' }])
  await ctx.db.transaction(async (tx) => {
    const user = await accountOf(tx, { id: userId })
    if (!user) throw notFound({ key: 'users.errors.userNotFound' }, 'User not found')
    if (!user.emailVerified) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'Roles are given only to accounts with a confirmed address', key: 'users.errors.confirmedOnly' }])
    const checked = await checkedScope(tx, role, scope)
    const changed = await writeChange(tx, ctx, { userId: user.id, role, scope: checked, take: false, by: { teamMember: ctx.actor!.id } })
    if (!changed) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'The user has this role already', key: 'users.errors.hasRole' }])
  })
  return listUserMemberships(ctx, userId)
}

/** An admin takes a role from a user (decision 0011), at once. Permission `users.roles`. NOT_FOUND. Audited. */
export async function takeUserRole(ctx: ServiceContext, userId: string, membershipId: string): Promise<UserMembership[]> {
  assertCan(ctx.actor, 'users.roles')
  const userKey = normalizeUuid(userId)
  const key = normalizeUuid(membershipId)
  await ctx.db.transaction(async (tx) => {
    const [row] = userKey && key ? await tx.delete(userMemberships).where(and(eq(userMemberships.id, key), eq(userMemberships.userId, userKey))).returning() : []
    if (!row) throw notFound({ key: 'users.errors.membershipNotFound' }, 'Membership not found')
    const role = roles.get(row.role)
    await recordAudit(tx, ctx, {
      action: 'users.roles',
      targetType: 'user',
      targetId: row.userId,
      summary: `Took the user role ${row.role}${row.scope ? ` in ${role?.scope?.name ?? 'scope'} ${row.scope}` : ''}`,
      meta: { change: 'take', role: row.role, scope: row.scope, givesRoles: (role?.gives.length ?? 0) > 0, by: { teamMember: ctx.actor!.id } }
    })
  })
  return listUserMemberships(ctx, userId)
}

/**
 * Removes every membership of a plugin's roles (uninstalling it, decision 0011): installed again, nobody has its roles
 * until they are given again. Returns how many went.
 */
export async function forgetUserRolesOf(db: DbOrTx, plugin: string): Promise<number> {
  return (await db.delete(userMemberships).where(sql`${userMemberships.role} like ${`${plugin}:%`}`).returning({ id: userMemberships.id })).length
}

/** A plugin's memberships, for the backup an uninstall makes. */
export async function userRolesBackupOf(db: DbOrTx, plugin: string): Promise<unknown[]> {
  return db.select().from(userMemberships).where(sql`${userMemberships.role} like ${`${plugin}:%`}`)
}

// Who has a plugin's user roles, backed up and forgotten when it is uninstalled (review foundation 1): installed again,
// nobody has its roles until they are given again.
registerPluginOwnedData({
  key: 'user-roles',
  backup: async (db, plugin) => ({ [getTableName(userMemberships)]: await userRolesBackupOf(db, plugin) }),
  forget: async (tx, plugin) => ({ userRoleMemberships: await forgetUserRolesOf(tx, plugin) })
})
