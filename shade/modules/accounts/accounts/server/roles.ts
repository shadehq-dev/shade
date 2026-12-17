import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { and, asc, eq, getTableColumns, getTableName, inArray, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { SYSTEM_ACTOR_ID } from '../../../../kernel/actor.ts'
import { requestAccountOf, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { forbidden, INVALID_INPUT, notFound, parseInput, unauthorized, validation } from '../../../../kernel/errors.ts'
import { confirmedAmong, isConfirmed } from './auth-store.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { requiredModules } from '../../../../kernel/modules/requires.ts'
import { snakeName } from '../../../../kernel/modules/names.ts'
import type { ModuleAccountRole } from '../../../../kernel/modules/define.ts'
import { includedAccountRoles, sharedAccountRolesOf, storedAccountRole, accountRoleAbilities, accountRolesOf, ORGANISATION_SCOPE, type OrganisationGiverRank } from '../../../../kernel/modules/account-roles.ts'
import { onOrganisationLeave } from './organisation-members.ts'
import { organisationMembers, organisations } from './organisations.sql.ts'
import { normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { toTeamMemberId, type AccountId } from '../../../../kernel/identity/ids.ts'
import { AccountRoleHoldersQuery, GiveAccountRoleInput, type AccountRoleOption, type AccountRoleGrant } from '../shared/roles.ts'
import { ChangeOrganisationRoleInput, type OrganisationRoles } from '../shared/organisations.ts'
import { accountRoles, accounts } from './accounts.sql.ts'
// What this part keeps about people (the memberships are personal data, decision 0009).
import './kept-data.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Account roles (decision 0009): modules declare them (the accounts feature part registers them here), core keeps who has
 * which (`account_roles`) and checks them before a module's code runs. Roles are given and taken in two ways only,
 * both audited: by admins on the account's screen (`accounts.roles`), and by accounts whose role can give lower ones
 * (`accounts.roles.give`, decision 0010 point 9), through the SDK's `assignAccountRole`, in their own scopes and the module's own roles only.
 */

/** A role of a loaded module, as the feature part registered it. */
interface RegisteredRole {
  plugin: string
  /** Its short name (`host`). */
  name: string
  /** As stored: `<module>:<role>`. */
  stored: string
  /** Every ability it gives, those of the roles it includes too, by short name. */
  abilities: string[]
  /** Every role it includes, directly or through others, by short name. */
  includes: string[]
  /** The roles its members give and take (`accounts.roles.give`). */
  gives: string[]
  /** Its scope table, when it has one. */
  scope: { name: string, table: PgTable, id: PgColumn, label: PgColumn | null } | null
  /** Every account with a confirmed address has it, without a membership (`default: true`). */
  isDefault: boolean
  /** For a role per organisation: the lowest Membership that gives it there (decision 0009 point 25), or null. */
  givenByRank: OrganisationGiverRank | null
}

/** Every loaded module's roles, by stored name, and what each module requires and shares. */
const roles = new Map<string, RegisteredRole>()
const plugins = new Map<string, { requires: string[], shares: string[] }>()

/** Forgets every module's roles (the feature part, before the modules load again). */
export function resetAccountRoles(): void {
  roles.clear()
  plugins.clear()
}

/** Registers a checked module's roles (the feature part). `tables` are its tables by SQL name. */
export function registerAccountRoles(plugin: { name: string, accounts?: unknown, requires?: unknown, shares?: unknown }, tables: ReadonlyMap<string, PgTable>): void {
  const declared = accountRolesOf(plugin)
  for (const name of Object.keys(declared)) {
    const scopeName = declared[name]!.scope
    // Core's own scope kind (decision 0009 point 25): its organisations, not one of the module's tables.
    const table = scopeName === ORGANISATION_SCOPE ? organisations : scopeName ? tables.get(`${snakeName(plugin.name)}_${scopeName}`) : undefined
    const columns = table ? Object.values(getTableColumns(table)) as PgColumn[] : []
    const id = columns.find(column => column.name === 'id')
    roles.set(storedAccountRole(plugin.name, name), {
      plugin: plugin.name,
      name,
      stored: storedAccountRole(plugin.name, name),
      abilities: accountRoleAbilities(declared, name),
      includes: includedAccountRoles(declared, name),
      gives: [...declared[name]!.gives],
      scope: scopeName && table && id ? { name: scopeName, table, id, label: columns.find(column => column.name === 'name' || column.name === 'title') ?? null } : null,
      isDefault: declared[name]!.isDefault,
      givenByRank: declared[name]!.givenByRank
    })
  }
  plugins.set(plugin.name, { requires: Object.keys(requiredModules(plugin)), shares: sharedAccountRolesOf(plugin) })
}

/**
 * True when a membership fits its role as the module declares it now (decision 0009): for a scoped role, a scope given
 * for that same table; for a role without one, no scope. One given before the role had a scope, for another table, or
 * before its scope was removed gives nothing (routes, `inScope`, `accounts.roles.give`): an update never widens what an existing
 * member may do. The admin sees it marked, and can take it.
 */
function membershipFits(role: Pick<RegisteredRole, 'scope'>, row: { scope: string | null, scopeTable: string | null }): boolean {
  return role.scope ? row.scope !== null && row.scopeTable === role.scope.name : row.scope === null && row.scopeTable === null
}

/** True when any loaded module has roles, or can see another's: otherwise an account route reads no memberships. */
const seesRoles = (plugin: string) => [...roles.values()].some(role => role.plugin === plugin)
  || (plugins.get(plugin)?.requires ?? []).some(required => (plugins.get(required)?.shares.length ?? 0) > 0)

/**
 * The roles `plugin` can see, by stored name, with the name it knows each by (decision 0009): its own by their short
 * name, and the roles shared by the modules it requires as `<module>:<role>`, their abilities named the same way.
 */
function visibleRoles(plugin: string): Map<string, { role: string, abilities: string[], source: RegisteredRole }> {
  const visible = new Map<string, { role: string, abilities: string[], source: RegisteredRole }>()
  for (const role of roles.values()) {
    if (role.plugin === plugin) visible.set(role.stored, { role: role.name, abilities: role.abilities, source: role })
  }
  for (const required of plugins.get(plugin)?.requires ?? []) {
    for (const name of plugins.get(required)?.shares ?? []) {
      const role = roles.get(storedAccountRole(required, name))
      if (role) visible.set(role.stored, { role: role.stored, abilities: role.abilities.map(ability => `${required}:${ability}`), source: role })
    }
  }
  return visible
}

/**
 * An account's roles as `plugin` sees them (decision 0009), read from the memberships now: what an account route's
 * `request.account.roles` holds, and what its `{ account: '<ability>' }` is checked against. Another module's roles only when
 * a module it requires shares them. The default roles (`default: true`) come with every account whose address is
 * confirmed, without a membership: read from the account now too, so an unconfirmed one never has them.
 */
export async function accountRolesFor(ctx: DataContext, accountId: string, plugin: string): Promise<ModuleAccountRole[]> {
  if (!seesRoles(plugin)) return []
  const visible = visibleRoles(plugin)
  if (!visible.size) return []
  const rows = await db(ctx).select({ role: accountRoles.role, scope: accountRoles.scope, scopeTable: accountRoles.scopeTable }).from(accountRoles)
    .where(and(eq(accountRoles.accountId, accountId), inArray(accountRoles.role, [...visible.keys()])))
    .orderBy(asc(accountRoles.role), asc(accountRoles.scope))
  const held: ModuleAccountRole[] = rows.filter(row => membershipFits(visible.get(row.role)!.source, row)).map((row) => {
    const seen = visible.get(row.role)!
    return { role: seen.role, scope: row.scope, abilities: seen.abilities }
  })
  const defaults = [...visible.values()].filter(seen => seen.source.isDefault && !held.some(role => role.role === seen.role))
  if (!defaults.length) return held
  const key = normalizeUuid(accountId)
  if (!key || !await isConfirmed(db(ctx), key)) return held
  return [...held, ...defaults.map(seen => ({ role: seen.role, scope: null, abilities: seen.abilities }))]
    .sort((a, b) => a.role.localeCompare(b.role) || (a.scope ?? '').localeCompare(b.scope ?? ''))
}

/** The account a change is for: by id, or by its (lowercase) address. */
async function accountOf(db: DbOrTx, who: { id: string } | { email: string }) {
  if ('id' in who) {
    const key = typeof who.id === 'string' ? normalizeUuid(who.id) : null
    const [row] = key ? await db.select().from(accounts).where(eq(accounts.id, key)) : []
    return row ?? null
  }
  const email = typeof who.email === 'string' ? who.email.trim().toLowerCase() : ''
  const [row] = email ? await db.select().from(accounts).where(eq(accounts.email, email)) : []
  return row ?? null
}

/**
 * The scope a change names, checked against the role: a row of its scope table for a scoped role, none otherwise. A
 * role per organisation is given only to one of that organisation's members (decision 0009 point 25).
 */
async function checkedScope(db: DbOrTx, role: RegisteredRole, scope: string | null | undefined, accountId: string): Promise<string | null> {
  const checked = await scopeRow(db, role, scope)
  if (checked !== null && role.scope?.name === ORGANISATION_SCOPE) {
    const [member] = await db.select({ id: organisationMembers.id }).from(organisationMembers)
      .where(and(sql`${organisationMembers.organisationId}::text = ${checked}`, eq(organisationMembers.accountId, accountId)))
    if (!member) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: 'The account does not belong to this organisation', key: 'accounts.errors.notInOrganisation' }])
  }
  return checked
}

async function scopeRow(db: DbOrTx, role: RegisteredRole, scope: string | null | undefined): Promise<string | null> {
  if (!role.scope) {
    if (scope) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `The role ${role.stored} has no scope` }])
    return null
  }
  if (typeof scope !== 'string' || !scope.trim() || scope.length > 200) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `The role ${role.stored} is given for one of ${role.plugin}'s ${role.scope.name}: choose one` }])
  const [row] = await db.select({ id: role.scope.id }).from(role.scope.table).where(sql`${role.scope.id}::text = ${scope}`).limit(1)
  if (!row) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'scope', message: `No such ${role.scope.name} in ${role.plugin}` }])
  return String(row.id)
}

/** Who gave or took a role: a team member (an admin) or an account whose role can give it. */
type Giver = { teamMember: string } | { account: string }

/** Writes a change of one membership, audited: give or take. Returns whether anything changed. */
async function writeChange(tx: DbOrTx, ctx: ServiceContext, change: {
  accountId: string
  role: RegisteredRole
  scope: string | null
  take: boolean
  by: Giver
}): Promise<boolean> {
  const { role, scope, accountId } = change
  const scopeTable = scope === null ? null : role.scope?.name ?? null
  const where = and(
    eq(accountRoles.accountId, accountId),
    eq(accountRoles.role, role.stored),
    scope === null ? sql`${accountRoles.scope} is null` : eq(accountRoles.scope, scope),
    scopeTable === null ? sql`${accountRoles.scopeTable} is null` : eq(accountRoles.scopeTable, scopeTable)
  )
  const changed = change.take
    ? (await tx.delete(accountRoles).where(where).returning({ id: accountRoles.id })).length > 0
    : (await tx.insert(accountRoles).values({
        accountId,
        role: role.stored,
        scope,
        scopeTable,
        // The system (the command line) is no account.
        givenByTeamMember: 'teamMember' in change.by && change.by.teamMember !== SYSTEM_ACTOR_ID ? change.by.teamMember : null,
        givenByAccount: 'account' in change.by ? change.by.account : null
      }).onConflictDoNothing().returning({ id: accountRoles.id })).length > 0
  if (changed) {
    const where = scope ? ` in ${role.scope?.name ?? 'scope'} ${scope}` : ''
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'accounts.roles',
      targetType: 'account',
      targetId: accountId,
      summary: `${change.take ? 'Took' : 'Gave'} the account role ${role.stored}${where}${'account' in change.by ? ', as an account whose role can give it' : ''}`,
      meta: {
        change: change.take ? 'take' : 'give',
        role: role.stored,
        scope,
        // A role whose members give roles themselves is a security alert when given (decision 0018).
        givesRoles: role.gives.length > 0,
        by: change.by
      }
    })
  }
  return changed
}

/** The change a module asks for through `assignAccountRole` (decision 0009). */
const AssignAccountRoleInput = z.strictObject({
  account: z.union([z.strictObject({ id: z.string().max(100) }), z.strictObject({ email: z.string().trim().max(320) })]),
  role: z.string().min(1).max(200),
  scope: z.string().max(200).nullable().optional(),
  take: z.boolean().optional()
})

/**
 * An account gives or takes a role of `plugin` (decision 0009), as the SDK's `assignAccountRole` asks; core checks, from the
 * memberships now, never from what the module hands over:
 * - the role is `plugin`'s own, never another module's (shared or not): FORBIDDEN;
 * - the giver has a role of `plugin` that can give it (`accounts.roles.give`), which `validateModule` keeps to the roles it
 *   includes, so never their own level or above; for a scoped role, in a scope where they have that role themselves
 *   (or a role without a scope that can give it): FORBIDDEN otherwise, also for a module with no `accounts.roles.give` at all;
 * - never their own roles, and only an account with a confirmed address (FORBIDDEN, NOT_FOUND for none);
 * - the scope is a row of the role's scope table (VALIDATION);
 * - `byAccountId` is the account of the request `ctx` was made for (`bindRequestAccount`, which only the module dispatcher calls
 *   on an account route): FORBIDDEN in a schedule, on a public or session route, or for anyone else.
 * Audited as `accounts.roles`, by the module, naming the account who did it.
 */
export async function assignAccountRoleAs(ctx: ServiceContext, plugin: string, byAccountId: string, input: z.input<typeof AssignAccountRoleInput>): Promise<{ changed: boolean }> {
  const change = parseInput(AssignAccountRoleInput, input)
  const by = normalizeUuid(byAccountId)
  if (!by) throw forbidden({ key: 'accounts.errors.signedInOnly' }, 'Only a signed-in account gives roles')
  // Only the account of the request this context was made for: never a schedule, a public or session route, or an id a
  // module took from a request body (decision 0009).
  if (normalizeUuid(requestAccountOf(ctx) ?? '') !== by) throw forbidden({ key: 'accounts.errors.requestAccountOnly' }, 'Only the signed-in account of this request gives roles')
  if (change.role.includes(':') && !change.role.startsWith(`${plugin}:`)) throw forbidden({ key: 'accounts.errors.ownRolesOnly' }, 'A module gives only its own account roles')
  const role = roles.get(change.role.includes(':') ? change.role : storedAccountRole(plugin, change.role))
  if (!role || role.plugin !== plugin) throw notFound({ key: 'accounts.errors.noAccountRole', params: { plugin, role: change.role } }, `The ${plugin} module has no account role "${change.role}"`)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const target = await accountOf(tx, change.account)
    if (!target || !await isConfirmed(tx, target.id)) throw notFound({ key: 'accounts.errors.noConfirmedAccount' }, 'No account with a confirmed address')
    if (target.id === by) throw forbidden({ key: 'accounts.errors.ownRoles' }, 'An account cannot change their own roles')
    // The giver's roles of this module, now: those whose `accounts.roles.give` names the role.
    const givers = new Map([...roles.values()].filter(candidate => candidate.plugin === plugin && candidate.gives.includes(role.name)).map(giver => [giver.stored, giver]))
    // Locked until this change is written, so an admin taking the giver's role meanwhile waits for it, or wins.
    const held = givers.size
      ? (await tx.select({ role: accountRoles.role, scope: accountRoles.scope, scopeTable: accountRoles.scopeTable }).from(accountRoles)
          .where(and(eq(accountRoles.accountId, by), inArray(accountRoles.role, [...givers.keys()]))).for('share'))
          .filter(row => membershipFits(givers.get(row.role)!, row))
      : []
    const scope = await checkedScope(tx, role, change.scope, target.id)
    const allowed = held.some(row => row.scope === null || row.scope === scope)
    if (!allowed) throw forbidden({ key: `accounts.errors.mayNot${change.take ? 'Take' : 'Give'}${scope ? 'Here' : ''}`, params: { role: role.name } }, `You may not ${change.take ? 'take' : 'give'} the role ${role.name}${scope ? ' here' : ''}`)
    return { changed: await writeChange(tx, ctx, { accountId: target.id, role, scope, take: !!change.take, by: { account: by } }) }
  })
}

// ─── admins (the account's screen) ──────────────────────────────────────────────────────────────

const optionOf = (role: RegisteredRole): Omit<AccountRoleOption, 'scopes'> => ({
  role: role.stored,
  plugin: role.plugin,
  name: role.name,
  abilities: role.abilities.map(ability => `${role.plugin}.${ability}`),
  includes: role.includes.map(name => storedAccountRole(role.plugin, name)),
  gives: role.gives.map(name => storedAccountRole(role.plugin, name)),
  scope: role.scope?.name ?? null
})

/** At most this many scope rows are offered per role, by label. */
const SCOPE_OPTIONS = 200

/**
 * Every loaded module's account roles that can be given (decision 0009; never a default role, which every account has),
 * with what each gives and can give, and the rows it can be given for (a location, a team) when it has a scope.
 * Permission `accounts.roles`.
 */
export async function listAccountRoleOptions(ctx: ServiceContext): Promise<AccountRoleOption[]> {
  assertCan(ctx.actor, 'accounts.roles')
  const options: AccountRoleOption[] = []
  // A default role is every confirmed account's already: nobody gives it.
  for (const role of [...roles.values()].filter(role => !role.isDefault).sort((a, b) => a.stored.localeCompare(b.stored))) {
    const scopes = role.scope
      ? (await db(ctx).select({ id: role.scope.id, label: role.scope.label ?? role.scope.id }).from(role.scope.table).orderBy(asc(role.scope.label ?? role.scope.id)).limit(SCOPE_OPTIONS))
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
 * An account's roles, for the admin (decision 0009): each with its scope and who gave it; one of a module that is not
 * loaded any more is marked `known: false`, one whose role's scope changed since `outdated` (both give nothing, and can
 * only be taken). Permission `accounts.roles`.
 * NOT_FOUND.
 */
export async function listAccountRoleGrants(ctx: ServiceContext, accountId: AccountId): Promise<AccountRoleGrant[]> {
  assertCan(ctx.actor, 'accounts.roles')
  const account = await accountOf(db(ctx), { id: accountId })
  if (!account) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
  const giver = sql`${accounts.id} = ${accountRoles.givenByAccount}`
  const rows = await db(ctx).select({
    id: accountRoles.id,
    role: accountRoles.role,
    scope: accountRoles.scope,
    scopeTable: accountRoles.scopeTable,
    createdAt: accountRoles.createdAt,
    givenByAccount: accountRoles.givenByAccount,
    givenByTeamMember: accountRoles.givenByTeamMember,
    accountName: sql<string | null>`(select ${accounts.name} from ${accounts} where ${giver})`
  }).from(accountRoles)
    .where(eq(accountRoles.accountId, account.id)).orderBy(asc(accountRoles.role), asc(accountRoles.scope))
  const labels = await scopeLabels(db(ctx), rows)
  return rows.map((row) => {
    const role = roles.get(row.role)
    return {
      id: row.id,
      role: row.role,
      known: !!role,
      outdated: !!role && !membershipFits(role, row),
      scope: row.scope,
      scopeLabel: row.scope ? labels.get(`${row.role}|${row.scope}`) ?? null : null,
      givenBy: row.givenByTeamMember ? { kind: 'admin', teamMemberId: toTeamMemberId(row.givenByTeamMember)!, name: null } : row.givenByAccount ? { kind: 'account', name: row.accountName ?? null } : null,
      createdAt: toIso(row.createdAt)
    } satisfies AccountRoleGrant
  })
}

/**
 * An admin gives an account a role (decision 0009): any loaded module's, for one of its scope rows when it has a scope, to
 * an account with a confirmed address. Permission `accounts.roles`. NOT_FOUND; VALIDATION for an unknown role or scope,
 * a default role (every confirmed account has it), and when the account has it already. Audited as `accounts.roles`; a role that can give others raises a security alert.
 */
export async function giveAccountRole(ctx: ServiceContext, accountId: AccountId, input: z.input<typeof GiveAccountRoleInput>): Promise<AccountRoleGrant[]> {
  assertCan(ctx.actor, 'accounts.roles')
  const { role: name, scope } = parseInput(GiveAccountRoleInput, input)
  const role = roles.get(name)
  if (!role) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'No plugin has this account role', key: 'accounts.errors.noModuleRole' }])
  if (role.isDefault) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'Every account with a confirmed address has this role already', key: 'accounts.errors.defaultRole' }])
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const account = await accountOf(tx, { id: accountId })
    if (!account) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
    if (!await isConfirmed(tx, account.id)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'Roles are given only to accounts with a confirmed address', key: 'accounts.errors.confirmedOnly' }])
    const checked = await checkedScope(tx, role, scope, account.id)
    const changed = await writeChange(tx, ctx, { accountId: account.id, role, scope: checked, take: false, by: { teamMember: ctx.actor!.id } })
    if (!changed) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'role', message: 'The account has this role already', key: 'accounts.errors.hasRole' }])
  })
  return listAccountRoleGrants(ctx, accountId)
}

/** An admin takes a role from an account (decision 0009), at once. Permission `accounts.roles`. NOT_FOUND. Audited. */
export async function takeAccountRole(ctx: ServiceContext, accountId: AccountId, membershipId: string): Promise<AccountRoleGrant[]> {
  assertCan(ctx.actor, 'accounts.roles')
  const accountKey = normalizeUuid(accountId)
  const key = normalizeUuid(membershipId)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = accountKey && key ? await tx.delete(accountRoles).where(and(eq(accountRoles.id, key), eq(accountRoles.accountId, accountKey))).returning() : []
    if (!row) throw notFound({ key: 'accounts.errors.membershipNotFound' }, 'Membership not found')
    const role = roles.get(row.role)
    await recordAudit(inTx, ctx, {
      action: 'accounts.roles',
      targetType: 'account',
      targetId: row.accountId,
      summary: `Took the account role ${row.role}${row.scope ? ` in ${role?.scope?.name ?? 'scope'} ${row.scope}` : ''}`,
      meta: { change: 'take', role: row.role, scope: row.scope, givesRoles: (role?.gives.length ?? 0) > 0, by: { teamMember: ctx.actor!.id } }
    })
  })
  return listAccountRoleGrants(ctx, accountId)
}

/**
 * Removes every membership of a module's roles (uninstalling it, decision 0009): installed again, nobody has its roles
 * until they are given again. Returns how many went.
 */
export async function forgetAccountRolesOf(ctx: DataContext, plugin: string): Promise<number> {
  return (await db(ctx).delete(accountRoles).where(sql`${accountRoles.role} like ${`${plugin}:%`}`).returning({ id: accountRoles.id })).length
}

/** A module's memberships, for the backup an uninstall makes. */
async function accountRolesBackupOf(db: DbOrTx, plugin: string): Promise<unknown[]> {
  return db.select().from(accountRoles).where(sql`${accountRoles.role} like ${`${plugin}:%`}`)
}

// Who has a module's account roles, backed up and forgotten when it is uninstalled (review foundation 1): installed again,
// nobody has its roles until they are given again.
registerModuleOwnedData({
  key: 'account-roles',
  backup: own(async (db, plugin) => ({ [getTableName(accountRoles)]: await accountRolesBackupOf(db, plugin) })),
  forget: own(async (tx, plugin) => ({ accountRoleGrants: await forgetAccountRolesOf({ db: tx }, plugin) }))
})

// ─── roles per organisation (decision 0009 point 25) ─────────────────────────────────────────────

// Leaving an organisation ends the roles held in it; deleting the organisation has every member leave first.
onOrganisationLeave(own(async (db, organisationId, accountIds) => {
  await db.delete(accountRoles).where(and(
    inArray(accountRoles.accountId, [...accountIds]),
    eq(accountRoles.scopeTable, ORGANISATION_SCOPE),
    eq(accountRoles.scope, organisationId)
  ))
}))

/** The roles per organisation a Membership may give: an owner those given by owners or managers, a manager the latter. */
const givableBy = (rank: string) => [...roles.values()].filter(role => role.scope?.name === ORGANISATION_SCOPE && role.givenByRank !== null
  && (rank === 'owner' || (rank === 'manager' && role.givenByRank === 'manager')))
  .sort((a, b) => a.stored.localeCompare(b.stored))

/** The signed-in account's Membership of an organisation: NOT_FOUND when they are not in it, FORBIDDEN for a member. */
async function giverRank(db: DbOrTx, organisationId: string, by: AccountId, lock = false): Promise<string> {
  const query = db.select({ rank: organisationMembers.rank }).from(organisationMembers)
    .where(and(sql`${organisationMembers.organisationId}::text = ${organisationId}`, eq(organisationMembers.accountId, by)))
  const [row] = lock ? await query.for('share') : await query
  if (!row) throw notFound({ key: 'accounts.organisations.errors.notFound' }, 'Organisation not found')
  if (row.rank === 'member') throw forbidden({ key: 'accounts.organisations.errors.mayNotGiveRoles' }, 'Only owners and managers give roles in an organisation')
  return row.rank
}

/**
 * The roles an owner or manager may give in their organisation (each module's roles per organisation with a
 * `givenByRank` their Membership reaches), and which of those every member has. UNAUTHORIZED without an account;
 * NOT_FOUND outside the organisation; FORBIDDEN for a member.
 */
export async function organisationRoles(ctx: ServiceContext, by: AccountId | null, organisationId: string): Promise<OrganisationRoles> {
  if (!by) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  const options = givableBy(await giverRank(db(ctx), organisationId, by))
  const held = options.length
    ? await db(ctx).select({ accountId: accountRoles.accountId, role: accountRoles.role }).from(accountRoles)
        .innerJoin(organisationMembers, and(eq(organisationMembers.accountId, accountRoles.accountId), sql`${organisationMembers.organisationId}::text = ${accountRoles.scope}`))
        .where(and(eq(accountRoles.scopeTable, ORGANISATION_SCOPE), eq(accountRoles.scope, organisationId), inArray(accountRoles.role, options.map(role => role.stored))))
    : []
  const members = new Map<string, string[]>()
  for (const row of held) members.set(row.accountId, [...members.get(row.accountId) ?? [], row.role].sort())
  return {
    options: options.map(role => ({ role: role.stored, plugin: role.plugin, name: role.name, abilities: role.abilities.map(ability => `${role.plugin}.${ability}`), givenByRank: role.givenByRank! })),
    members: [...members].map(([accountId, list]) => ({ accountId, roles: list }))
  }
}

/**
 * An owner or manager gives (or takes) a module's role per organisation to a member of their own organisation, as far
 * as the role's `givenByRank` lets their Membership (decision 0009 point 25): never their own roles, never another
 * organisation's. UNAUTHORIZED, NOT_FOUND, FORBIDDEN; VALIDATION for an account outside the organisation. Audited as
 * `accounts.roles`; a role that can give others raises a security alert.
 */
export async function changeOrganisationRole(ctx: ServiceContext, by: AccountId | null, organisationId: string, input: ChangeOrganisationRoleInput): Promise<{ changed: boolean }> {
  if (!by) throw unauthorized({ key: 'common.errors.signInFirst' }, 'Sign in first')
  const change = parseInput(ChangeOrganisationRoleInput, input)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const rank = await giverRank(tx, organisationId, by, true)
    const role = givableBy(rank).find(one => one.stored === change.role)
    if (!role) throw forbidden({ key: 'accounts.organisations.errors.mayNotGiveRole' }, 'Your Membership does not give this role')
    if (normalizeUuid(change.account) === normalizeUuid(by)) throw forbidden({ key: 'accounts.errors.ownRoles' }, 'An account cannot change their own roles')
    const target = await accountOf(tx, { id: change.account })
    if (!target) throw notFound({ key: 'accounts.errors.accountNotFound' }, 'Account not found')
    const scope = await checkedScope(tx, role, organisationId, target.id)
    return { changed: await writeChange(tx, ctx, { accountId: target.id, role, scope, take: !!change.take, by: { account: by } }) }
  })
}

/**
 * The confirmed accounts that hold `plugin`'s role `role` (by its short name), in `scope` when given, as the role is
 * declared now (a membership that no longer fits counts not); for a role per organisation only its members (the SDK's
 * `accountsWithRole`). Paged (RS5i: it was unbounded): `query` takes `page`/`perPage` (the first 100 by default) and
 * the answer says `total`, so a caller can ask for the rest.
 */
export async function accountsHoldingRole(ctx: DataContext, plugin: string, role: string, scope: string | null, query?: z.input<typeof AccountRoleHoldersQuery>): Promise<Paginated<{ id: string, email: string, name: string }>> {
  const registered = roles.get(storedAccountRole(plugin, role))
  if (!registered || registered.plugin !== plugin) throw notFound({ key: 'accounts.errors.noAccountRole', params: { plugin, role } }, `The ${plugin} module has no account role "${role}"`)
  const parsed = parseInput(AccountRoleHoldersQuery, query ?? {})
  const rows = await db(ctx).select({ id: accounts.id, email: accounts.email, name: accounts.name, scope: accountRoles.scope, scopeTable: accountRoles.scopeTable })
    .from(accountRoles).innerJoin(accounts, eq(accounts.id, accountRoles.accountId))
    .where(and(eq(accountRoles.role, registered.stored), scope === null ? undefined : eq(accountRoles.scope, scope)))
    .orderBy(asc(accounts.email))
  const fitting = rows.filter(row => membershipFits(registered, row))
  const members = registered.scope?.name === ORGANISATION_SCOPE && fitting.length
    ? new Set((await db(ctx).select({ accountId: organisationMembers.accountId, organisationId: organisationMembers.organisationId }).from(organisationMembers)
        .where(inArray(organisationMembers.accountId, fitting.map(row => row.id)))).map(row => `${row.accountId}|${row.organisationId}`))
    : null
  const confirmed = await confirmedAmong(db(ctx), fitting.map(row => row.id))
  const holders = [...new Map(fitting
    .filter(row => confirmed.has(row.id) && (!members || members.has(`${row.id}|${row.scope}`)))
    .map(row => [row.id, { id: row.id, email: row.email, name: row.name }])).values()]
  // The fitting is checked after the join (a membership that no longer fits counts not), so the page is cut here.
  const { limit, offset } = pageOf(parsed)
  return { items: holders.slice(offset, offset + limit), total: holders.length, page: parsed.page, perPage: parsed.perPage }
}
