import { getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import { routeUserAbility } from '../../../kernel/plugins/define.ts'
import { snakeName } from '../../../kernel/plugins/names.ts'
import { sharedUserAbilityProblems } from '../../../kernel/plugins/requires.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import {
  declaredUserRoles,
  includedUserRoles,
  givesGrantsOf,
  isPlainObject,
  isAbilityName,
  isUserRoleName,
  sharedUserRolesOf,
  abilityRef,
  CORE_SCOPE_NAMES,
  userProfileOf,
  userRoleAbilities,
  userRoleLines,
  userRolesOf,
  USER_ROLE_KEYS,
  USER_ROLE_LIMITS,
  USERS_PART_KEYS,
  type PluginUsers
} from '../../../kernel/plugins/user-roles.ts'
import { isAccountTable } from '../../privacy/server/index.ts'
import { columnNamed, registerUserProfile, resetUserProfiles } from './profiles.ts'
import { registerUserRoles, resetUserRoles } from './roles.ts'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's part of users (decision 0011). `roles`: its user roles, by short name: people with different jobs on
     * the frontend, such as staff of a location and their managers. Each gives the abilities it `can`, has those of the
     * roles it `includes`, may be given for one row of one of the plugin's tables (`scope: 'locations'` for
     * `<plugin>_locations`, a table with an `id`), and lets its members give and take the roles its `users.roles.give` names (roles it
     * includes, in their own scope). User routes need an ability with `auth: { user: 'bookings.read' }`; `inScope`
     * narrows rows to the scopes where the user has one; `assignUserRole` is the only way the plugin gives roles.
     * Stored as `<plugin>:<role>`; on the install consent, and an update that widens them asks again. A role with
     * `default: true` is every confirmed account's, given by nobody. `profile`: the plugin's profile table, one row per
     * account, found, exported and erased with it by core. Not for untrusted plugins.
     */
    users?: PluginUsers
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
function includeCycles(roles: ReturnType<typeof userRolesOf>): string[][] {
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

/** The plugin's tables by SQL name. */
const tablesOf = (plugin: { db?: { tables?: Record<string, PgTable> } }) => new Map(Object.values(plugin.db?.tables ?? {}).map(table => [getTableName(table), table] as const))

/**
 * What is wrong with a plugin's profile table (decision 0011 point 6): not `{ table, column }`, not one of its own
 * tables, a column that does not refer to the user account or is not unique and required (one row per account), or a
 * table that refers to accounts through another column too (core erases the rows only by this one).
 */
function profileProblems(plugin: { name: string, users?: unknown, db?: { tables?: Record<string, PgTable> } }, profile: unknown): string[] {
  const shape = 'users.profile must be { table, column }: the SQL name of one of the plugin\'s tables and its column referring to the user account'
  if (!isPlainObject(profile) || Object.keys(profile).some(key => key !== 'table' && key !== 'column')) return [shape]
  const read = userProfileOf(plugin)
  if (!read) return [shape]
  const table = tablesOf(plugin).get(read.table)
  if (!table) return [`users.profile: "${read.table.slice(0, 80)}" is not one of the plugin's own tables (db.tables)`]
  const column = columnNamed(table, read.column)
  if (!column) return [`users.profile: the table ${read.table} has no column "${read.column.slice(0, 80)}"`]
  const config = getTableConfig(table)
  const toAccounts = config.foreignKeys.filter(key => isAccountTable(key.reference().foreignTable))
  const problems: string[] = []
  if (!toAccounts.some(key => key.reference().columns.length === 1 && key.reference().columns[0]!.name === column.name)) problems.push(`users.profile: the column ${read.table}.${column.name} must refer to the user account (userReference)`)
  if (toAccounts.some(key => key.reference().columns.some(other => other.name !== column.name))) problems.push(`users.profile: the table ${read.table} refers to user accounts through another column too; a profile table refers to them only through ${column.name}`)
  const alone = (columns: readonly unknown[]) => columns.length === 1 && (columns[0] as { name?: unknown }).name === column.name
  const unique = column.primary || column.isUnique
    || config.primaryKeys.some(key => alone(key.columns))
    || config.uniqueConstraints.some(constraint => alone(constraint.columns))
    || config.indexes.some(index => index.config.unique && alone(index.config.columns))
  if (!unique || !column.notNull) problems.push(`users.profile: the column ${read.table}.${column.name} must be unique and not null (one row per account)`)
  return problems
}

/**
 * Every problem of a plugin's manifest part `users` and the abilities its user routes need (decision 0011): a malformed
 * part, an unknown or prototype name, too many names, unknown keys, a profile table that is not one (`profileProblems`),
 * a default role with a scope, giving roles, including one with a scope or one that gives, or given by a role,
 * a scope named after one of core's own scope kinds, `includes` of a role it doesn't have or in a cycle, `users.roles.give` of a role that is not below it
 * (itself, its level or above), a scope that is not one of the plugin's own tables, roles per different tables that
 * include each other or give one ability, a scoped role giving one without that scope, a route ability no role gives,
 * and `shares.userRoles` of a role it doesn't have.
 */
function userRoleProblems(plugin: Parameters<NonNullable<Parameters<typeof registerManifestPart>[0]['validate']>>[0]): string[] {
  const problems: string[] = []
  const part = plugin.users as unknown
  if (part !== undefined) {
    if (!isPlainObject(part)) return ['users must be { roles, profile }']
    for (const key of Object.keys(part).filter(key => !USERS_PART_KEYS.includes(key))) problems.push(`users: "${key.slice(0, 40)}" is not one of ${USERS_PART_KEYS.join(', ')}`)
    if (part.profile !== undefined) problems.push(...profileProblems(plugin, part.profile))
    if (problems.length) return problems
  }
  const declared = declaredUserRoles(plugin)
  if (declared !== undefined) {
    if (!isPlainObject(declared)) return ['users.roles must be { <role>: { can, includes, scope } }']
    const names = Object.keys(declared)
    if (names.length > USER_ROLE_LIMITS.roles) return [`users.roles has ${names.length} roles, more than ${USER_ROLE_LIMITS.roles}`]
    for (const name of names) {
      if (!isUserRoleName(name)) {
        problems.push(`user role ${JSON.stringify(name).slice(0, 80)} must be a short name (lowercase letters, digits and dashes), not a prototype member`)
        continue
      }
      const role = declared[name]
      if (!isPlainObject(role)) {
        problems.push(`user role "${name}" must be { can, includes, scope }`)
        continue
      }
      for (const key of Object.keys(role).filter(key => !USER_ROLE_KEYS.includes(key))) problems.push(`user role "${name}": "${key.slice(0, 40)}" is not one of ${USER_ROLE_KEYS.join(', ')}`)
      if (role.default !== undefined && typeof role.default !== 'boolean') problems.push(`user role "${name}": default is true, false or left out`)
      // `can`: abilities, and at most one grant `{ ability: 'users.roles.give', roles }` (decision 0050 point 9).
      const grants = givesGrantsOf(role.can)
      const abilities = Array.isArray(role.can) ? role.can.filter(item => !grants.includes(item as Record<string, unknown>)) : role.can
      problems.push(...listProblems(`user role "${name}": can`, abilities, isAbilityName, USER_ROLE_LIMITS.abilities))
      if (grants.length > 1) problems.push(`user role "${name}": can holds users.roles.give once`)
      for (const grant of grants) {
        if (grant.roles === undefined || Object.keys(grant).some(key => key !== 'ability' && key !== 'roles')) problems.push(`user role "${name}": users.roles.give is { ability: 'users.roles.give', roles: [...] }`)
        problems.push(...listProblems(`user role "${name}": users.roles.give`, grant.roles, isUserRoleName, USER_ROLE_LIMITS.links))
      }
      problems.push(...listProblems(`user role "${name}": includes`, role.includes, isUserRoleName, USER_ROLE_LIMITS.links))
      if (role.scope !== undefined && (typeof role.scope !== 'string' || !isUserRoleName(role.scope))) problems.push(`user role "${name}": scope must name one of the plugin's tables without its prefix ("locations" for ${snakeName(plugin.name)}_locations)`)
      // Core's own scope kinds are never a plugin's table (decision 0054 point 5: `organisation`, not built yet).
      else if (typeof role.scope === 'string' && CORE_SCOPE_NAMES.includes(role.scope)) problems.push(`user role "${name}": scope "${role.scope}" is core's own scope kind (decision 0054), which this SHADE does not have yet`)
    }
    if (problems.length) return problems

    const roles = userRolesOf(plugin)
    const tables = tablesOf(plugin)
    for (const name of Object.keys(roles)) {
      const role = roles[name]!
      for (const included of role.includes) {
        if (included === name) problems.push(`user role "${name}" includes itself`)
        else if (!Object.hasOwn(roles, included)) problems.push(`user role "${name}" includes "${included}", which the plugin does not declare (a role includes only the plugin's own roles)`)
      }
      if (role.scope) {
        const tableName = `${snakeName(plugin.name)}_${role.scope}`
        const table = tables.get(tableName)
        if (!table) problems.push(`user role "${name}": scope "${role.scope}" is not one of the plugin's own tables (${tableName} in db.tables)`)
        else if (!(Object.values(getTableColumns(table)) as PgColumn[]).some(column => column.name === 'id')) problems.push(`user role "${name}": the scope table ${tableName} has no "id" column`)
      }
    }
    for (const cycle of includeCycles(roles)) problems.push(`user roles ${cycle.map(member => `"${member}"`).join(' → ')} include each other in a cycle`)
    if (problems.length) return problems

    // A default role is every confirmed account's (decision 0011 point 11): held everywhere, by everyone, so it has no
    // scope, never lets its members give roles (itself or through a role it includes) and never widens a scoped role
    // to everywhere; nobody gives or takes it.
    for (const name of Object.keys(roles)) {
      const role = roles[name]!
      if (role.isDefault) {
        if (role.scope) problems.push(`user role "${name}" is a default role, which every account has everywhere: it has no scope`)
        if (role.gives.length) problems.push(`user role "${name}" is a default role: its members give no roles, or every account could`)
        for (const included of includedUserRoles(roles, name)) {
          if (roles[included]!.scope) problems.push(`user role "${name}" is a default role, so it cannot include "${included}", which is given per ${roles[included]!.scope}`)
          else if (roles[included]!.gives.length) problems.push(`user role "${name}" is a default role, so it cannot include "${included}", whose members give roles`)
        }
      }
      for (const given of role.gives) {
        if (Object.hasOwn(roles, given) && roles[given]!.isDefault) problems.push(`user role "${name}" can give "${given}", a default role every account has: nobody gives it`)
      }
    }
    if (problems.length) return problems

    // One ability, one scope table: `inScope` reads a membership's scope as an id of the column it is given, so the
    // roles that give an ability (their own or through `includes`) must not be given per different tables.
    for (const name of Object.keys(roles)) {
      const role = roles[name]!
      for (const included of role.includes) {
        const other = roles[included]!.scope
        if (role.scope && other && other !== role.scope) problems.push(`user role "${name}" is given per ${role.scope}, so it cannot include "${included}", which is given per ${other}`)
      }
    }
    const scopesOfAbility = new Map<string, Set<string>>()
    for (const name of Object.keys(roles)) {
      const scope = roles[name]!.scope
      if (!scope) continue
      for (const ability of userRoleAbilities(roles, name)) scopesOfAbility.set(ability, (scopesOfAbility.get(ability) ?? new Set()).add(scope))
    }
    for (const [ability, scopes] of scopesOfAbility) {
      if (scopes.size > 1) problems.push(`ability "${ability}" is given by user roles per ${[...scopes].sort().join(' and per ')}: roles that give one ability are given per one table, or inScope would read one table's ids as another's`)
    }
    if (problems.length) return problems

    for (const name of Object.keys(roles)) {
      const role = roles[name]!
      const below = new Set(includedUserRoles(roles, name))
      for (const given of role.gives) {
        if (!Object.hasOwn(roles, given)) problems.push(`user role "${name}" can give "${given}", which the plugin does not declare`)
        else if (given === name) problems.push(`user role "${name}" can give itself: a role's members may only give roles below their own`)
        else if (!below.has(given)) problems.push(`user role "${name}" can give "${given}", which is not below it: a role gives only roles it includes (directly or through others), never one at its own level or above`)
        else if (role.scope && roles[given]!.scope !== role.scope) problems.push(`user role "${name}" is given per ${role.scope}, so it can only give roles given per ${role.scope}, not "${given}"`)
      }
    }
  }

  // The abilities its user routes need: its own roles give them; another plugin's are the requirements' check.
  const own = userRolesOf(plugin)
  const given = new Set(Object.keys(own).flatMap(name => userRoleAbilities(own, name)))
  for (const route of plugin.server?.routes ?? []) {
    const ref = abilityRef(routeUserAbility(route))
    if (ref && !ref.plugin && !given.has(ref.ability)) problems.push(`route ${route.method} ${route.path} needs the ability "${ref.ability}", which none of the plugin's user roles gives`)
  }
  for (const name of sharedUserRolesOf(plugin)) {
    if (!Object.hasOwn(own, name)) problems.push(`shares.userRoles: "${name}" is not one of the plugin's own user roles`)
  }
  return problems
}

registerManifestPart({
  key: 'users',
  validate: (plugin, problems) => {
    problems.push(...userRoleProblems(plugin))
  },
  // Another plugin's abilities only through a role it shares, when this plugin requires it (decision 0011).
  validateAll: (plugins, problems) => {
    problems.push(...sharedUserAbilityProblems(plugins).map(entry => entry.problem))
  },
  reset: () => {
    resetUserRoles()
    resetUserProfiles()
  },
  register: (plugin) => {
    registerUserRoles(plugin, tablesOf(plugin))
    registerUserProfile(plugin, tablesOf(plugin))
  },
  // On the consent, under the users capability: the user roles, their scope, abilities and what they can give, one
  // line each.
  capabilityLines: (plugin) => {
    const lines = userRoleLines(plugin).map(line => `role ${line}`)
    return lines.length ? { users: lines } : {}
  }
})

// The users capability (decision 0008 point 1, decision 0011): user roles and their abilities, routes for users knowing
// who they are, tables referring to user accounts and the roles shared with plugins requiring it. Trusted plugins only.
// Required, it needs user accounts (`user-accounts`) on before the plugin is switched on (provider settings).
// Optional, the plugin works without accounts, as appointments' guest
// booking does: the capability stays skipped while accounts are off, and its user routes answer 404 while skipped.
registerCapability<Record<string, never>>({
  name: 'users',
  settings: 'user-accounts',
  untrusted: false,
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'users'),
  canBeOptional: true,
  available: () => true
})
