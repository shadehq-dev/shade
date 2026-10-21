import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { SYSTEM_ACTOR_ID } from '../../../kernel/actor'
import { requestVisitorOf, type ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { forbidden, notFound, parseInput, validation } from '../../../kernel/errors'
import { users } from '../../../kernel/identity/identity.sql'
import { assertCan } from '../../../kernel/permissions'
import { requiredPlugins } from '../../../kernel/plugins/requires'
import { snakeName } from '../../../kernel/plugins/names'
import type { PluginVisitorGroup } from '../../../kernel/plugins/define'
import { includedVisitorGroups, sharedVisitorGroupsOf, storedVisitorGroup, visitorGroupAbilities, visitorGroupsOf } from '../../../kernel/plugins/visitor-groups'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { GiveVisitorGroupInput, type VisitorGroupOption, type VisitorMembership } from '../shared/groups'
import { visitorMemberships, visitors as visitorsTable } from './visitors.sql'
// What this part keeps about people (the memberships are personal data, decision 0011).
import './kept-data'

/*
 * Visitor groups (decision 0011): plugins declare them (the visitors feature part registers them here), core keeps who is in
 * which (`visitor_memberships`) and checks them before a plugin's code runs. Groups are given and taken in two ways
 * only, both audited: by admins on the visitor's screen (`visitors.groups`), and by visitors whose group `assigns`
 * lower ones, through the SDK's `assignVisitorGroup`, in their own scopes and the plugin's own groups only.
 */

/** A group of a loaded plugin, as the feature part registered it. */
interface RegisteredGroup {
  plugin: string
  /** Its short name (`staff`). */
  name: string
  /** As stored: `<plugin>:<group>`. */
  stored: string
  /** Every ability it gives, those of the groups it includes too, by short name. */
  abilities: string[]
  /** Every group it includes, directly or through others, by short name. */
  includes: string[]
  assigns: string[]
  /** Its scope table, when it has one. */
  scope: { name: string, table: PgTable, id: PgColumn, label: PgColumn | null } | null
}

/** Every loaded plugin's groups, by stored name, and what each plugin requires and shares. */
const groups = new Map<string, RegisteredGroup>()
const plugins = new Map<string, { requires: string[], shares: string[] }>()

/** Forgets every plugin's groups (the feature part, before the plugins load again). */
export function resetVisitorGroups(): void {
  groups.clear()
  plugins.clear()
}

/** Registers a checked plugin's groups (the feature part). `tables` are its tables by SQL name. */
export function registerVisitorGroups(plugin: { name: string, visitorGroups?: unknown, requires?: unknown, shares?: unknown }, tables: ReadonlyMap<string, PgTable>): void {
  const declared = visitorGroupsOf(plugin)
  for (const name of Object.keys(declared)) {
    const scopeName = declared[name]!.scope
    const table = scopeName ? tables.get(`${snakeName(plugin.name)}_${scopeName}`) : undefined
    const columns = table ? Object.values(getTableColumns(table)) as PgColumn[] : []
    const id = columns.find(column => column.name === 'id')
    groups.set(storedVisitorGroup(plugin.name, name), {
      plugin: plugin.name,
      name,
      stored: storedVisitorGroup(plugin.name, name),
      abilities: visitorGroupAbilities(declared, name),
      includes: includedVisitorGroups(declared, name),
      assigns: [...declared[name]!.assigns],
      scope: scopeName && table && id ? { name: scopeName, table, id, label: columns.find(column => column.name === 'name' || column.name === 'title') ?? null } : null
    })
  }
  plugins.set(plugin.name, { requires: Object.keys(requiredPlugins(plugin)), shares: sharedVisitorGroupsOf(plugin) })
}

/**
 * True when a membership fits its group as the plugin declares it now (decision 0011): for a scoped group, a scope
 * given for that same table; for a group without one, no scope. One given before the group had a scope, for another
 * table, or before its scope was removed gives nothing (routes, `inScope`, `assigns`): an update never widens what an
 * existing member may do. The admin sees it marked, and can take it.
 */
export function membershipFits(group: Pick<RegisteredGroup, 'scope'>, row: { scope: string | null, scopeTable: string | null }): boolean {
  return group.scope ? row.scope !== null && row.scopeTable === group.scope.name : row.scope === null && row.scopeTable === null
}

/** True when any loaded plugin has groups, or can see another's: otherwise a visitor route reads no memberships. */
const seesGroups = (plugin: string) => [...groups.values()].some(group => group.plugin === plugin)
  || (plugins.get(plugin)?.requires ?? []).some(required => (plugins.get(required)?.shares.length ?? 0) > 0)

/**
 * The groups `plugin` can see, by stored name, with the name it knows each by (decision 0011): its own by their short
 * name, and the groups shared by the plugins it requires as `<plugin>:<group>`, their abilities named the same way.
 */
function visibleGroups(plugin: string): Map<string, { group: string, abilities: string[], source: RegisteredGroup }> {
  const visible = new Map<string, { group: string, abilities: string[], source: RegisteredGroup }>()
  for (const group of groups.values()) {
    if (group.plugin === plugin) visible.set(group.stored, { group: group.name, abilities: group.abilities, source: group })
  }
  for (const required of plugins.get(plugin)?.requires ?? []) {
    for (const name of plugins.get(required)?.shares ?? []) {
      const group = groups.get(storedVisitorGroup(required, name))
      if (group) visible.set(group.stored, { group: group.stored, abilities: group.abilities.map(ability => `${required}:${ability}`), source: group })
    }
  }
  return visible
}

/**
 * A visitor's groups as `plugin` sees them (decision 0011), read from the memberships now: what a visitor route's
 * `request.visitor.groups` holds, and what its `{ visitor: '<ability>' }` is checked against. Another plugin's groups
 * only when a plugin it requires shares them.
 */
export async function visitorGroupsFor(db: DbOrTx, visitorId: string, plugin: string): Promise<PluginVisitorGroup[]> {
  if (!seesGroups(plugin)) return []
  const visible = visibleGroups(plugin)
  if (!visible.size) return []
  const rows = await db.select({ groupName: visitorMemberships.groupName, scope: visitorMemberships.scope, scopeTable: visitorMemberships.scopeTable }).from(visitorMemberships)
    .where(and(eq(visitorMemberships.visitorId, visitorId), inArray(visitorMemberships.groupName, [...visible.keys()])))
    .orderBy(asc(visitorMemberships.groupName), asc(visitorMemberships.scope))
  return rows.filter(row => membershipFits(visible.get(row.groupName)!.source, row)).map((row) => {
    const seen = visible.get(row.groupName)!
    return { group: seen.group, scope: row.scope, abilities: seen.abilities }
  })
}

/** The account a change is for: by id, or by its (lowercase) address. */
async function accountOf(db: DbOrTx, who: { id: string } | { email: string }) {
  if ('id' in who) {
    const key = typeof who.id === 'string' ? normalizeUuid(who.id) : null
    const [row] = key ? await db.select().from(visitorsTable).where(eq(visitorsTable.id, key)) : []
    return row ?? null
  }
  const email = typeof who.email === 'string' ? who.email.trim().toLowerCase() : ''
  const [row] = email ? await db.select().from(visitorsTable).where(eq(visitorsTable.email, email)) : []
  return row ?? null
}

/** The scope a change names, checked against the group: a row of its scope table for a scoped group, none otherwise. */
async function checkedScope(db: DbOrTx, group: RegisteredGroup, scope: string | null | undefined): Promise<string | null> {
  if (!group.scope) {
    if (scope) throw validation('Invalid input', [{ path: 'scope', message: `The group ${group.stored} has no scope` }])
    return null
  }
  if (typeof scope !== 'string' || !scope.trim() || scope.length > 200) throw validation('Invalid input', [{ path: 'scope', message: `The group ${group.stored} is given for one of ${group.plugin}'s ${group.scope.name}: choose one` }])
  const [row] = await db.select({ id: group.scope.id }).from(group.scope.table).where(sql`${group.scope.id}::text = ${scope}`).limit(1)
  if (!row) throw validation('Invalid input', [{ path: 'scope', message: `No such ${group.scope.name} in ${group.plugin}` }])
  return String(row.id)
}

/** Writes a change of one membership, audited: give or take. Returns whether anything changed. */
async function writeChange(tx: DbOrTx, ctx: ServiceContext, change: {
  visitorId: string
  group: RegisteredGroup
  scope: string | null
  take: boolean
  by: { user: string } | { visitor: string }
}): Promise<boolean> {
  const { group, scope, visitorId } = change
  const scopeTable = scope === null ? null : group.scope?.name ?? null
  const where = and(
    eq(visitorMemberships.visitorId, visitorId),
    eq(visitorMemberships.groupName, group.stored),
    scope === null ? sql`${visitorMemberships.scope} is null` : eq(visitorMemberships.scope, scope),
    scopeTable === null ? sql`${visitorMemberships.scopeTable} is null` : eq(visitorMemberships.scopeTable, scopeTable)
  )
  const changed = change.take
    ? (await tx.delete(visitorMemberships).where(where).returning({ id: visitorMemberships.id })).length > 0
    : (await tx.insert(visitorMemberships).values({
        visitorId,
        groupName: group.stored,
        scope,
        scopeTable,
        // The system (the command line) is no account.
        givenByUser: 'user' in change.by && change.by.user !== SYSTEM_ACTOR_ID ? change.by.user : null,
        givenByVisitor: 'visitor' in change.by ? change.by.visitor : null
      }).onConflictDoNothing().returning({ id: visitorMemberships.id })).length > 0
  if (changed) {
    const where = scope ? ` in ${group.scope?.name ?? 'scope'} ${scope}` : ''
    await recordAudit(tx, ctx, {
      action: 'visitors.groups',
      targetType: 'visitor',
      targetId: visitorId,
      summary: `${change.take ? 'Took' : 'Gave'} the visitor group ${group.stored}${where}${'visitor' in change.by ? ', as a visitor who assigns it' : ''}`,
      meta: {
        change: change.take ? 'take' : 'give',
        group: group.stored,
        scope,
        // A group whose members give groups themselves is a security alert when given (decision 0019).
        assigns: group.assigns.length > 0,
        by: 'visitor' in change.by ? { visitor: change.by.visitor } : { user: change.by.user }
      }
    })
  }
  return changed
}

/** The change a plugin asks for through `assignVisitorGroup` (decision 0011). */
export const AssignVisitorGroupInput = z.strictObject({
  visitor: z.union([z.strictObject({ id: z.string().max(100) }), z.strictObject({ email: z.string().trim().max(320) })]),
  group: z.string().min(1).max(200),
  scope: z.string().max(200).nullable().optional(),
  take: z.boolean().optional()
})

/**
 * A visitor gives or takes a group of `plugin` (decision 0011), as the SDK's `assignVisitorGroup` asks; core checks,
 * from the memberships now, never from what the plugin hands over:
 * - the group is `plugin`'s own, never another plugin's (shared or not): FORBIDDEN;
 * - the giver is in a group of `plugin` that `assigns` it, which `validatePlugin` keeps to the groups it includes, so
 *   never their own level or above; for a scoped group, in a scope where they are in that group themselves (or in a
 *   group without a scope that assigns it): FORBIDDEN otherwise, also for a plugin with no `assigns` at all;
 * - never their own groups, and only an account with a confirmed address (FORBIDDEN, NOT_FOUND for none);
 * - the scope is a row of the group's scope table (VALIDATION);
 * - `byVisitorId` is the signed-in visitor of the request `ctx` was made for (`bindRequestVisitor`, which only the
 *   plugin dispatcher calls on a visitor route): FORBIDDEN in a job, on a public or session route, or for anyone else.
 * Audited as `visitors.groups`, by the plugin, naming the visitor who did it.
 */
export async function assignVisitorGroupAs(ctx: ServiceContext, plugin: string, byVisitorId: string, input: z.input<typeof AssignVisitorGroupInput>): Promise<{ changed: boolean }> {
  const change = parseInput(AssignVisitorGroupInput, input)
  const by = normalizeUuid(byVisitorId)
  if (!by) throw forbidden('Only a signed-in visitor gives groups')
  // Only the visitor of the request this context was made for: never a job, a public or session route, or an id a
  // plugin took from a request body (decision 0011).
  if (normalizeUuid(requestVisitorOf(ctx) ?? '') !== by) throw forbidden('Only the signed-in visitor of this request gives groups')
  if (change.group.includes(':') && !change.group.startsWith(`${plugin}:`)) throw forbidden('A plugin gives only its own visitor groups')
  const group = groups.get(change.group.includes(':') ? change.group : storedVisitorGroup(plugin, change.group))
  if (!group || group.plugin !== plugin) throw notFound(`The ${plugin} plugin has no visitor group "${change.group}"`)
  return ctx.db.transaction(async (tx) => {
    const target = await accountOf(tx, change.visitor)
    if (!target || !target.emailVerified) throw notFound('No visitor account with a confirmed address')
    if (target.id === by) throw forbidden('A visitor cannot change their own groups')
    // The giver's groups of this plugin, now: those whose `assigns` has the group.
    const givers = new Map([...groups.values()].filter(candidate => candidate.plugin === plugin && candidate.assigns.includes(group.name)).map(giver => [giver.stored, giver]))
    // Locked until this change is written, so an admin taking the giver's group meanwhile waits for it, or wins.
    const held = givers.size
      ? (await tx.select({ groupName: visitorMemberships.groupName, scope: visitorMemberships.scope, scopeTable: visitorMemberships.scopeTable }).from(visitorMemberships)
          .where(and(eq(visitorMemberships.visitorId, by), inArray(visitorMemberships.groupName, [...givers.keys()]))).for('share'))
          .filter(row => membershipFits(givers.get(row.groupName)!, row))
      : []
    const scope = await checkedScope(tx, group, change.scope)
    const allowed = held.some(row => row.scope === null || row.scope === scope)
    if (!allowed) throw forbidden(`You may not ${change.take ? 'take' : 'give'} the group ${group.name}${scope ? ' here' : ''}`)
    return { changed: await writeChange(tx, ctx, { visitorId: target.id, group, scope, take: !!change.take, by: { visitor: by } }) }
  })
}

// ─── admins (the visitor's screen) ────────────────────────────────────────────────────────────

const optionOf = (group: RegisteredGroup): Omit<VisitorGroupOption, 'scopes'> => ({
  group: group.stored,
  plugin: group.plugin,
  name: group.name,
  abilities: group.abilities.map(ability => `${group.plugin}.${ability}`),
  includes: group.includes.map(name => storedVisitorGroup(group.plugin, name)),
  assigns: group.assigns.map(name => storedVisitorGroup(group.plugin, name)),
  scope: group.scope?.name ?? null
})

/** At most this many scope rows are offered per group, by label. */
const SCOPE_OPTIONS = 200

/**
 * Every loaded plugin's visitor groups (decision 0011), with what each gives and assigns, and the rows it can be given
 * for (a location, a team) when it has a scope. Permission `visitors.groups`.
 */
export async function listVisitorGroupOptions(ctx: ServiceContext): Promise<VisitorGroupOption[]> {
  assertCan(ctx.actor, 'visitors.groups')
  const options: VisitorGroupOption[] = []
  for (const group of [...groups.values()].sort((a, b) => a.stored.localeCompare(b.stored))) {
    const scopes = group.scope
      ? (await ctx.db.select({ id: group.scope.id, label: group.scope.label ?? group.scope.id }).from(group.scope.table).orderBy(asc(group.scope.label ?? group.scope.id)).limit(SCOPE_OPTIONS))
          .map(row => ({ id: String(row.id), label: String(row.label ?? row.id) }))
      : []
    options.push({ ...optionOf(group), scopes })
  }
  return options
}

/** The scope's label, for the admin: its row's `name` or `title`. */
async function scopeLabels(db: DbOrTx, rows: { groupName: string, scope: string | null, scopeTable: string | null }[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>()
  for (const row of rows) {
    const group = groups.get(row.groupName)
    if (!row.scope || !group?.scope?.label || !membershipFits(group, row) || labels.has(`${row.groupName}|${row.scope}`)) continue
    const [found] = await db.select({ label: group.scope.label }).from(group.scope.table).where(sql`${group.scope.id}::text = ${row.scope}`).limit(1)
    if (found) labels.set(`${row.groupName}|${row.scope}`, String(found.label))
  }
  return labels
}

/**
 * A visitor's groups, for the admin (decision 0011): each with its scope and who gave it; one of a plugin that is not
 * loaded any more is marked `known: false`, one whose group's scope changed since `outdated` (both give nothing, and
 * can only be taken). Permission `visitors.groups`.
 * NOT_FOUND.
 */
export async function listVisitorMemberships(ctx: ServiceContext, visitorId: string): Promise<VisitorMembership[]> {
  assertCan(ctx.actor, 'visitors.groups')
  const visitor = await accountOf(ctx.db, { id: visitorId })
  if (!visitor) throw notFound('Visitor not found')
  const giver = sql`${visitorsTable.id} = ${visitorMemberships.givenByVisitor}`
  const rows = await ctx.db.select({
    id: visitorMemberships.id,
    groupName: visitorMemberships.groupName,
    scope: visitorMemberships.scope,
    scopeTable: visitorMemberships.scopeTable,
    createdAt: visitorMemberships.createdAt,
    userName: users.name,
    givenByVisitor: visitorMemberships.givenByVisitor,
    givenByUser: visitorMemberships.givenByUser,
    visitorName: sql<string | null>`(select ${visitorsTable.name} from ${visitorsTable} where ${giver})`
  }).from(visitorMemberships).leftJoin(users, eq(users.id, visitorMemberships.givenByUser))
    .where(eq(visitorMemberships.visitorId, visitor.id)).orderBy(asc(visitorMemberships.groupName), asc(visitorMemberships.scope))
  const labels = await scopeLabels(ctx.db, rows)
  return rows.map((row) => {
    const group = groups.get(row.groupName)
    return {
      id: row.id,
      group: row.groupName,
      known: !!group,
      outdated: !!group && !membershipFits(group, row),
      scope: row.scope,
      scopeLabel: row.scope ? labels.get(`${row.groupName}|${row.scope}`) ?? null : null,
      givenBy: row.givenByUser ? { kind: 'admin', name: row.userName ?? null } : row.givenByVisitor ? { kind: 'visitor', name: row.visitorName ?? null } : null,
      createdAt: toIso(row.createdAt)
    } satisfies VisitorMembership
  })
}

/**
 * An admin gives a visitor a group (decision 0011): any loaded plugin's, for one of its scope rows when it has a scope,
 * to an account with a confirmed address. Permission `visitors.groups`. NOT_FOUND; VALIDATION for an unknown group or
 * scope; CONFLICT when the visitor has it already. Audited as `visitors.groups`; a group that assigns others raises a
 * security alert.
 */
export async function giveVisitorGroup(ctx: ServiceContext, visitorId: string, input: z.input<typeof GiveVisitorGroupInput>): Promise<VisitorMembership[]> {
  assertCan(ctx.actor, 'visitors.groups')
  const { group: name, scope } = parseInput(GiveVisitorGroupInput, input)
  const group = groups.get(name)
  if (!group) throw validation('Invalid input', [{ path: 'group', message: 'No plugin has this visitor group' }])
  await ctx.db.transaction(async (tx) => {
    const visitor = await accountOf(tx, { id: visitorId })
    if (!visitor) throw notFound('Visitor not found')
    if (!visitor.emailVerified) throw validation('Invalid input', [{ path: 'group', message: 'Groups are given only to accounts with a confirmed address' }])
    const checked = await checkedScope(tx, group, scope)
    const changed = await writeChange(tx, ctx, { visitorId: visitor.id, group, scope: checked, take: false, by: { user: ctx.actor!.id } })
    if (!changed) throw validation('Invalid input', [{ path: 'group', message: 'The visitor has this group already' }])
  })
  return listVisitorMemberships(ctx, visitorId)
}

/** An admin takes a group from a visitor (decision 0011), at once. Permission `visitors.groups`. NOT_FOUND. Audited. */
export async function takeVisitorGroup(ctx: ServiceContext, visitorId: string, membershipId: string): Promise<VisitorMembership[]> {
  assertCan(ctx.actor, 'visitors.groups')
  const visitorKey = normalizeUuid(visitorId)
  const key = normalizeUuid(membershipId)
  await ctx.db.transaction(async (tx) => {
    const [row] = visitorKey && key ? await tx.delete(visitorMemberships).where(and(eq(visitorMemberships.id, key), eq(visitorMemberships.visitorId, visitorKey))).returning() : []
    if (!row) throw notFound('Membership not found')
    const group = groups.get(row.groupName)
    await recordAudit(tx, ctx, {
      action: 'visitors.groups',
      targetType: 'visitor',
      targetId: row.visitorId,
      summary: `Took the visitor group ${row.groupName}${row.scope ? ` in ${group?.scope?.name ?? 'scope'} ${row.scope}` : ''}`,
      meta: { change: 'take', group: row.groupName, scope: row.scope, assigns: (group?.assigns.length ?? 0) > 0, by: { user: ctx.actor!.id } }
    })
  })
  return listVisitorMemberships(ctx, visitorId)
}

/**
 * Removes every membership of a plugin's groups (uninstalling it, decision 0011): installed again, nobody has its
 * groups until they are given again. Returns how many went.
 */
export async function forgetVisitorGroupsOf(db: DbOrTx, plugin: string): Promise<number> {
  return (await db.delete(visitorMemberships).where(sql`${visitorMemberships.groupName} like ${`${plugin}:%`}`).returning({ id: visitorMemberships.id })).length
}

/** A plugin's memberships, for the backup an uninstall makes. */
export async function visitorGroupsBackupOf(db: DbOrTx, plugin: string): Promise<unknown[]> {
  return db.select().from(visitorMemberships).where(sql`${visitorMemberships.groupName} like ${`${plugin}:%`}`)
}
