import { getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import { routeAccountAbility } from '../../../../kernel/modules/define.ts'
import { snakeName } from '../../../../kernel/modules/names.ts'
import { sharedAccountAbilityProblems } from '../../../../kernel/modules/requires.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import {
  declaredAccountRoles,
  includedAccountRoles,
  givesGrantsOf,
  isPlainObject,
  isAbilityName,
  isAccountRoleName,
  sharedAccountRolesOf,
  abilityRef,
  ORGANISATION_GIVER_RANKS, ORGANISATION_SCOPE,
  accountProfileOf,
  accountRoleAbilities,
  accountRoleLines,
  accountRolesOf,
  ACCOUNT_ROLE_KEYS,
  ACCOUNT_ROLE_LIMITS,
  USERS_PART_KEYS,
  type ModuleAccounts
} from '../../../../kernel/modules/account-roles.ts'
import { isAccountTable } from '../../../../features/privacy/server/index.ts'
import { columnNamed, registerAccountProfile, resetAccountProfiles } from './profiles.ts'
import { registerAccountRoles, resetAccountRoles } from './roles.ts'
import { registerOrganisationTables, resetOrganisationTables } from './organisation-tables.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * The module's part of accounts (decision 0009). `roles`: its account roles, by short name: people with different jobs on
     * the frontend, such as host of a location and their managers. Each gives the abilities it `can`, has those of the
     * roles it `includes`, may be given for one row of one of the module's tables (`scope: 'locations'` for
     * `<module>_locations`, a table with an `id`), and lets its members give and take the roles its `accounts.roles.give` names (roles it
     * includes, in their own scope). Account routes need an ability with `auth: { account: 'bookings.read' }`; `inScope`
     * narrows rows to the scopes where the account has one; `assignAccountRole` is the only way the module gives roles.
     * Stored as `<module>:<role>`; on the install consent, and an update that widens them asks again. A role with
     * `default: true` is every confirmed account's, given by nobody. `profile`: the module's profile table, one row per
     * account, found, exported and erased with it by core. Not for untrusted modules.
     */
    accounts?: ModuleAccounts
  }
}

/** What is wrong with a list of names in a role: not a list, too long, a malformed or repeated name. */
function listProblems(where: string, list: unknown, isName: (name: unknown) => boolean, max: number): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) return [`${where} must be a list`]
  if (list.length > max) return [`${where} has ${list.length} names, more than ${max}`]
  const problems = list.filter(name => !isName(name)).map(name => `${where}: ${JSON.stringify(String(name)).slice(0, 80)} is not a name (lowercase words with dashes${where.endsWith(': can') ? ', joined by dots' : ''})`)
  const seen = new Set<string>()
  for (const name of list) {
    if (typeof name === 'string' && seen.has(name)) problems.push(`${where}: "${name}" is listed twice`)
    seen.add(String(name))
  }
  return problems
}

/** Each role cycle of `includes` once: `a → b → a`. */
function includeCycles(roles: ReturnType<typeof accountRolesOf>): string[][] {
  const cycles: string[][] = []
  const seen = new Set<string>()
  const visit = (name: string, path: string[]) => {
    const at = path.indexOf(name)
    if (at >= 0) {
      const cycle = path.slice(at)
      const key = [...cycle].sort().join(' ')
      if (!seen.has(key)) {
        seen.add(key)
        cycles.push([...cycle, name])
      }
      return
    }
    for (const included of Object.hasOwn(roles, name) ? roles[name]!.includes : []) visit(included, [...path, name])
  }
  for (const name of Object.keys(roles)) visit(name, [])
  return cycles
}

/** The module's tables by SQL name. */
const tablesOf = (plugin: { db?: { tables?: Record<string, PgTable> } }) => new Map(Object.values(plugin.db?.tables ?? {}).map(table => [getTableName(table), table] as const))

/**
 * What is wrong with a module's profile table (decision 0009 point 16): not `{ table, column }`, not one of its own
 * tables, a column that does not refer to the account or is not unique and required (one row per account), or a
 * table that refers to accounts through another column too (core erases the rows only by this one).
 */
function profileProblems(plugin: { name: string, accounts?: unknown, db?: { tables?: Record<string, PgTable> } }, profile: unknown): string[] {
  const shape = 'accounts.profile must be { table, column }: the SQL name of one of the plugin\'s tables and its column referring to the account'
  if (!isPlainObject(profile) || Object.keys(profile).some(key => key !== 'table' && key !== 'column')) return [shape]
  const read = accountProfileOf(plugin)
  if (!read) return [shape]
  const table = tablesOf(plugin).get(read.table)
  if (!table) return [`accounts.profile: "${read.table.slice(0, 80)}" is not one of the plugin's own tables (db.tables)`]
  const column = columnNamed(table, read.column)
  if (!column) return [`accounts.profile: the table ${read.table} has no column "${read.column.slice(0, 80)}"`]
  const config = getTableConfig(table)
  const toAccounts = config.foreignKeys.filter(key => isAccountTable(key.reference().foreignTable))
  const problems: string[] = []
  if (!toAccounts.some(key => key.reference().columns.length === 1 && key.reference().columns[0]!.name === column.name)) problems.push(`accounts.profile: the column ${read.table}.${column.name} must refer to the account (accountReference)`)
  if (toAccounts.some(key => key.reference().columns.some(other => other.name !== column.name))) problems.push(`accounts.profile: the table ${read.table} refers to accounts through another column too; a profile table refers to them only through ${column.name}`)
  const alone = (columns: readonly unknown[]) => columns.length === 1 && (columns[0] as { name?: unknown }).name === column.name
  const unique = column.primary || column.isUnique
    || config.primaryKeys.some(key => alone(key.columns))
    || config.uniqueConstraints.some(constraint => alone(constraint.columns))
    || config.indexes.some(index => index.config.unique && alone(index.config.columns))
  if (!unique || !column.notNull) problems.push(`accounts.profile: the column ${read.table}.${column.name} must be unique and not null (one row per account)`)
  return problems
}

type ManifestModule = Parameters<NonNullable<Parameters<typeof registerManifestPart>[0]['validate']>>[0]
type AccountRoles = ReturnType<typeof accountRolesOf>

/** The part itself: not an object, keys it does not have, and its profile table. */
function partShapeProblems(plugin: ManifestModule): string[] {
  const part = plugin.accounts as unknown
  if (part === undefined) return []
  if (!isPlainObject(part)) return ['accounts must be { roles, profile }']
  const problems: string[] = []
  for (const key of Object.keys(part).filter(key => !USERS_PART_KEYS.includes(key))) problems.push(`accounts: "${key.slice(0, 40)}" is not one of ${USERS_PART_KEYS.join(', ')}`)
  if (part.profile !== undefined) problems.push(...profileProblems(plugin, part.profile))
  return problems
}

/** The roles as written: names, keys, `can`, `includes`, `scope` and `givenByRank` of each one. */
function roleShapeProblems(plugin: ManifestModule, declared: unknown): string[] {
  if (!isPlainObject(declared)) return ['accounts.roles must be { <role>: { can, includes, scope } }']
  const problems: string[] = []
  const names = Object.keys(declared)
  if (names.length > ACCOUNT_ROLE_LIMITS.roles) return [`accounts.roles has ${names.length} roles, more than ${ACCOUNT_ROLE_LIMITS.roles}`]
  for (const name of names) {
    if (!isAccountRoleName(name)) {
      problems.push(`account role ${JSON.stringify(name).slice(0, 80)} must be a short name (lowercase letters, digits and dashes), not a prototype member`)
      continue
    }
    const role = declared[name]
    if (!isPlainObject(role)) {
      problems.push(`account role "${name}" must be { can, includes, scope }`)
      continue
    }
    for (const key of Object.keys(role).filter(key => !ACCOUNT_ROLE_KEYS.includes(key))) problems.push(`account role "${name}": "${key.slice(0, 40)}" is not one of ${ACCOUNT_ROLE_KEYS.join(', ')}`)
    if (role.default !== undefined && typeof role.default !== 'boolean') problems.push(`account role "${name}": default is true, false or left out`)
    // `can`: abilities, and at most one grant `{ ability: 'accounts.roles.give', roles }` (decision 0010 point 9).
    const grants = givesGrantsOf(role.can)
    const abilities = Array.isArray(role.can) ? role.can.filter(item => !grants.includes(item as Record<string, unknown>)) : role.can
    problems.push(...listProblems(`account role "${name}": can`, abilities, isAbilityName, ACCOUNT_ROLE_LIMITS.abilities))
    if (grants.length > 1) problems.push(`account role "${name}": can holds accounts.roles.give once`)
    for (const grant of grants) {
      if (grant.roles === undefined || Object.keys(grant).some(key => key !== 'ability' && key !== 'roles')) problems.push(`account role "${name}": accounts.roles.give is { ability: 'accounts.roles.give', roles: [...] }`)
      problems.push(...listProblems(`account role "${name}": accounts.roles.give`, grant.roles, isAccountRoleName, ACCOUNT_ROLE_LIMITS.links))
    }
    problems.push(...listProblems(`account role "${name}": includes`, role.includes, isAccountRoleName, ACCOUNT_ROLE_LIMITS.links))
    if (role.scope !== undefined && (typeof role.scope !== 'string' || !isAccountRoleName(role.scope))) problems.push(`account role "${name}": scope must name one of the plugin's tables without its prefix ("locations" for ${snakeName(plugin.name)}_locations), or be 'organisation'`)
    // Who in an organisation gives it (decision 0009 point 25): only for a role per organisation.
    if (role.givenByRank !== undefined) {
      if (!ORGANISATION_GIVER_RANKS.some(rank => rank === role.givenByRank)) problems.push(`account role "${name}": givenByRank is 'owner' or 'manager'`)
      else if (role.scope !== ORGANISATION_SCOPE) problems.push(`account role "${name}": givenByRank is for a role given per organisation (scope: 'organisation')`)
    }
  }
  return problems
}

/** What each role includes and where it is given: unknown or own includes, scope tables, and include cycles. */
function roleLinkProblems(plugin: ManifestModule, roles: AccountRoles): string[] {
  const problems: string[] = []
  const tables = tablesOf(plugin)
  for (const name of Object.keys(roles)) {
    const role = roles[name]!
    for (const included of role.includes) {
      if (included === name) problems.push(`account role "${name}" includes itself`)
      else if (!Object.hasOwn(roles, included)) problems.push(`account role "${name}" includes "${included}", which the plugin does not declare (a role includes only the plugin's own roles)`)
    }
    // Core's own scope kind (decision 0009 point 25): an organisation, kept by core, not one of the module's tables.
    if (role.scope && role.scope !== ORGANISATION_SCOPE) {
      const tableName = `${snakeName(plugin.name)}_${role.scope}`
      const table = tables.get(tableName)
      if (!table) problems.push(`account role "${name}": scope "${role.scope}" is not one of the plugin's own tables (${tableName} in db.tables)`)
      else if (!(Object.values(getTableColumns(table)) as PgColumn[]).some(column => column.name === 'id')) problems.push(`account role "${name}": the scope table ${tableName} has no "id" column`)
    }
  }
  for (const cycle of includeCycles(roles)) problems.push(`account roles ${cycle.map(member => `"${member}"`).join(' → ')} include each other in a cycle`)
  return problems
}

// A default role is every confirmed account's (decision 0010 point 20): held everywhere, by everyone, so it has no
// scope, never lets its members give roles (itself or through a role it includes) and never widens a scoped role
// to everywhere; nobody gives or takes it.
function defaultRoleProblems(roles: AccountRoles): string[] {
  const problems: string[] = []
  for (const name of Object.keys(roles)) {
    const role = roles[name]!
    if (role.isDefault) {
      if (role.scope) problems.push(`account role "${name}" is a default role, which every account has everywhere: it has no scope`)
      if (role.gives.length) problems.push(`account role "${name}" is a default role: its members give no roles, or every account could`)
      for (const included of includedAccountRoles(roles, name)) {
        if (roles[included]!.scope) problems.push(`account role "${name}" is a default role, so it cannot include "${included}", which is given per ${roles[included]!.scope}`)
        else if (roles[included]!.gives.length) problems.push(`account role "${name}" is a default role, so it cannot include "${included}", whose members give roles`)
      }
    }
    for (const given of role.gives) {
      if (Object.hasOwn(roles, given) && roles[given]!.isDefault) problems.push(`account role "${name}" can give "${given}", a default role every account has: nobody gives it`)
    }
  }
  return problems
}

// One ability, one scope table: `inScope` reads a membership's scope as an id of the column it is given, so the
// roles that give an ability (their own or through `includes`) must not be given per different tables.
function scopeConsistencyProblems(roles: AccountRoles): string[] {
  const problems: string[] = []
  for (const name of Object.keys(roles)) {
    const role = roles[name]!
    for (const included of role.includes) {
      const other = roles[included]!.scope
      if (role.scope && other && other !== role.scope) problems.push(`account role "${name}" is given per ${role.scope}, so it cannot include "${included}", which is given per ${other}`)
    }
  }
  const scopesOfAbility = new Map<string, Set<string>>()
  for (const name of Object.keys(roles)) {
    const scope = roles[name]!.scope
    if (!scope) continue
    for (const ability of accountRoleAbilities(roles, name)) scopesOfAbility.set(ability, (scopesOfAbility.get(ability) ?? new Set()).add(scope))
  }
  for (const [ability, scopes] of scopesOfAbility) {
    if (scopes.size > 1) problems.push(`ability "${ability}" is given by account roles per ${[...scopes].sort().join(' and per ')}: roles that give one ability are given per one table, or inScope would read one table's ids as another's`)
  }
  return problems
}

/** The roles each role can give: ones it declares, below it (included) and in its own scope. */
function givesProblems(roles: AccountRoles): string[] {
  const problems: string[] = []
  for (const name of Object.keys(roles)) {
    const role = roles[name]!
    const below = new Set(includedAccountRoles(roles, name))
    for (const given of role.gives) {
      if (!Object.hasOwn(roles, given)) problems.push(`account role "${name}" can give "${given}", which the plugin does not declare`)
      else if (given === name) problems.push(`account role "${name}" can give itself: a role's members may only give roles below their own`)
      else if (!below.has(given)) problems.push(`account role "${name}" can give "${given}", which is not below it: a role gives only roles it includes (directly or through others), never one at its own level or above`)
      else if (role.scope && roles[given]!.scope !== role.scope) problems.push(`account role "${name}" is given per ${role.scope}, so it can only give roles given per ${role.scope}, not "${given}"`)
    }
  }
  return problems
}

/** The abilities its account routes need: its own roles give them; another module's are the requirements' check. */
function routeAbilityProblems(plugin: ManifestModule): string[] {
  const problems: string[] = []
  const own = accountRolesOf(plugin)
  const given = new Set(Object.keys(own).flatMap(name => accountRoleAbilities(own, name)))
  for (const route of plugin.server?.routes ?? []) {
    const ref = abilityRef(routeAccountAbility(route))
    if (ref && !ref.plugin && !given.has(ref.ability)) problems.push(`route ${route.method} ${route.path} needs the ability "${ref.ability}", which none of the plugin's account roles gives`)
  }
  return problems
}

/** `shares.accountRoles` naming a role the module does not have. */
function sharedRoleProblems(plugin: ManifestModule): string[] {
  const own = accountRolesOf(plugin)
  return sharedAccountRolesOf(plugin).filter(name => !Object.hasOwn(own, name)).map(name => `shares.accountRoles: "${name}" is not one of the plugin's own account roles`)
}

/**
 * Every problem of a module's manifest part `accounts` and the abilities its account routes need (decision 0009): a malformed
 * part, an unknown or prototype name, too many names, unknown keys, a profile table that is not one (`profileProblems`),
 * a default role with a scope, giving roles, including one with a scope or one that gives, or given by a role,
 * `givenByRank` other than 'owner' or 'manager', or on a role not given per organisation, `includes` of a role it doesn't have or in a cycle, `accounts.roles.give` of a role that is not below it
 * (itself, its level or above), a scope that is neither one of the module's own tables nor 'organisation', roles per different tables that
 * include each other or give one ability, a scoped role giving one without that scope, a route ability no role gives,
 * and `shares.accountRoles` of a role it doesn't have.
 * Each stage runs only when the one before it found nothing, so the problems shown together are those of one stage.
 */
function accountRoleProblems(plugin: ManifestModule): string[] {
  const part = partShapeProblems(plugin)
  if (part.length) return part
  const problems: string[] = []
  const declared = declaredAccountRoles(plugin)
  if (declared !== undefined) {
    const shape = roleShapeProblems(plugin, declared)
    if (shape.length) return shape
    const roles = accountRolesOf(plugin)
    const links = roleLinkProblems(plugin, roles)
    if (links.length) return links
    const defaults = defaultRoleProblems(roles)
    if (defaults.length) return defaults
    const scopes = scopeConsistencyProblems(roles)
    if (scopes.length) return scopes
    problems.push(...givesProblems(roles))
  }
  problems.push(...routeAbilityProblems(plugin), ...sharedRoleProblems(plugin))
  return problems
}

registerManifestPart({
  key: 'accounts',
  validate: (plugin, problems) => {
    problems.push(...accountRoleProblems(plugin))
  },
  // Another module's abilities only through a role it shares, when this module requires it (decision 0009).
  validateAll: (plugins, problems) => {
    problems.push(...sharedAccountAbilityProblems(plugins).map(entry => entry.problem))
  },
  reset: () => {
    resetAccountRoles()
    resetAccountProfiles()
    resetOrganisationTables()
  },
  register: (plugin) => {
    registerAccountRoles(plugin, tablesOf(plugin))
    registerAccountProfile(plugin, tablesOf(plugin))
    registerOrganisationTables(plugin, tablesOf(plugin))
  },
  // On the consent, under the accounts capability: the account roles, their scope, abilities and what they can give, one
  // line each.
  capabilityLines: (plugin) => {
    const lines = accountRoleLines(plugin).map(line => `role ${line}`)
    return lines.length ? { accounts: lines } : {}
  }
})

// The accounts capability (decision 0011 point 11, decision 0009): account roles and their abilities, routes for accounts knowing
// who they are, tables referring to accounts and the roles shared with modules requiring it. Trusted modules only.
// Required, it needs accounts (`accounts`) on before the module is switched on (provider settings).
// Optional, the module works without accounts, as appointments' guest
// booking does: the capability stays skipped while accounts are off, and its account routes answer 404 while skipped.
registerCapability<Record<string, never>>({
  name: 'accounts',
  settings: 'accounts',
  untrusted: false,
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'accounts'),
  canBeOptional: true,
  available: () => true
})
