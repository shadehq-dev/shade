import { getTableColumns, getTableName } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { routeVisitorAbility } from '../../../kernel/plugins/define'
import { snakeName } from '../../../kernel/plugins/names'
import { sharedVisitorAbilityProblems } from '../../../kernel/plugins/requires'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../kernel/plugins/capabilities'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts'
import {
  includedVisitorGroups,
  isPlainObject,
  isVisitorAbilityName,
  isVisitorGroupName,
  sharedVisitorGroupsOf,
  visitorAbilityRef,
  visitorGroupAbilities,
  visitorGroupAbilityLines,
  visitorGroupsOf,
  VISITOR_GROUP_KEYS,
  VISITOR_GROUP_LIMITS,
  type PluginVisitorGroups
} from '../../../kernel/plugins/visitor-groups'
import { registerVisitorGroups, resetVisitorGroups } from './groups'

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's visitor groups (decision 0011), by short name: people with different jobs on the frontend, such as
     * staff of a location and their managers. Each gives `abilities`, has those of the groups it `includes`, may be
     * given for one row of one of the plugin's tables (`scope: 'locations'` for `<plugin>_locations`, a table with an
     * `id`), and lets its members give and take the groups it `assigns` (groups it includes, in their own scope).
     * Visitor routes need an ability with `auth: { visitor: 'bookings.read' }`; `inScope` narrows rows to the scopes
     * where the visitor has one; `assignVisitorGroup` is the only way the plugin gives groups. Stored as
     * `<plugin>:<group>`; on the install consent, and an update that widens them asks again. Not for untrusted plugins.
     */
    visitorGroups?: PluginVisitorGroups
  }
}

/** What is wrong with a list of names in a group: not a list, too long, a malformed or repeated name. */
function listProblems(where: string, list: unknown, isName: (name: unknown) => boolean, max: number): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) return [`${where} must be a list`]
  if (list.length > max) return [`${where} has ${list.length} names, more than ${max}`]
  const problems = list.filter(name => !isName(name)).map(name => `${where}: ${JSON.stringify(String(name)).slice(0, 80)} is not a name (lowercase words with dashes${where.endsWith('abilities') ? ', joined by dots' : ''})`)
  const seen = new Set<string>()
  for (const name of list) {
    if (typeof name === 'string' && seen.has(name)) problems.push(`${where}: "${name}" is listed twice`)
    seen.add(String(name))
  }
  return problems
}

/** Each group cycle of `includes` once: `a → b → a`. */
function includeCycles(groups: ReturnType<typeof visitorGroupsOf>): string[][] {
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
    for (const included of Object.hasOwn(groups, name) ? groups[name]!.includes : []) visit(included, [...path, name])
  }
  for (const name of Object.keys(groups)) visit(name, [])
  return cycles
}

/** The plugin's tables by SQL name. */
const tablesOf = (plugin: { db?: { tables?: Record<string, PgTable> } }) => new Map(Object.values(plugin.db?.tables ?? {}).map(table => [getTableName(table), table] as const))

/**
 * Every problem of a plugin's `visitorGroups` and the abilities its visitor routes need (decision 0011): a malformed
 * part, an unknown or prototype name, too many names, unknown keys, `includes` of a group it doesn't have or in a
 * cycle, `assigns` of a group that is not below it (itself, its level or above), a scope that is not one of the
 * plugin's own tables, groups per different tables that include each other or give one ability, a scoped group
 * assigning one without that scope, a route ability no group gives, and
 * `shares.visitorGroups` of a group it doesn't have.
 */
function visitorGroupProblems(plugin: Parameters<NonNullable<Parameters<typeof registerManifestPart>[0]['validate']>>[0]): string[] {
  const problems: string[] = []
  const part = plugin.visitorGroups as unknown
  if (part !== undefined) {
    if (!isPlainObject(part)) return ['visitorGroups must be { <group>: { abilities, includes, scope, assigns } }']
    const names = Object.keys(part)
    if (names.length > VISITOR_GROUP_LIMITS.groups) return [`visitorGroups has ${names.length} groups, more than ${VISITOR_GROUP_LIMITS.groups}`]
    for (const name of names) {
      if (!isVisitorGroupName(name)) {
        problems.push(`visitor group ${JSON.stringify(name).slice(0, 80)} must be a short name (lowercase letters, digits and dashes), not a prototype member`)
        continue
      }
      const group = part[name]
      if (!isPlainObject(group)) {
        problems.push(`visitor group "${name}" must be { abilities, includes, scope, assigns }`)
        continue
      }
      for (const key of Object.keys(group).filter(key => !VISITOR_GROUP_KEYS.includes(key))) problems.push(`visitor group "${name}": "${key.slice(0, 40)}" is not one of ${VISITOR_GROUP_KEYS.join(', ')}`)
      problems.push(...listProblems(`visitor group "${name}": abilities`, group.abilities, isVisitorAbilityName, VISITOR_GROUP_LIMITS.abilities))
      problems.push(...listProblems(`visitor group "${name}": includes`, group.includes, isVisitorGroupName, VISITOR_GROUP_LIMITS.links))
      problems.push(...listProblems(`visitor group "${name}": assigns`, group.assigns, isVisitorGroupName, VISITOR_GROUP_LIMITS.links))
      if (group.scope !== undefined && (typeof group.scope !== 'string' || !isVisitorGroupName(group.scope))) problems.push(`visitor group "${name}": scope must name one of the plugin's tables without its prefix ("locations" for ${snakeName(plugin.name)}_locations)`)
    }
    if (problems.length) return problems

    const groups = visitorGroupsOf(plugin)
    const tables = tablesOf(plugin)
    for (const name of Object.keys(groups)) {
      const group = groups[name]!
      for (const included of group.includes) {
        if (included === name) problems.push(`visitor group "${name}" includes itself`)
        else if (!Object.hasOwn(groups, included)) problems.push(`visitor group "${name}" includes "${included}", which the plugin does not declare (a group includes only the plugin's own groups)`)
      }
      if (group.scope) {
        const tableName = `${snakeName(plugin.name)}_${group.scope}`
        const table = tables.get(tableName)
        if (!table) problems.push(`visitor group "${name}": scope "${group.scope}" is not one of the plugin's own tables (${tableName} in db.tables)`)
        else if (!(Object.values(getTableColumns(table)) as PgColumn[]).some(column => column.name === 'id')) problems.push(`visitor group "${name}": the scope table ${tableName} has no "id" column`)
      }
    }
    for (const cycle of includeCycles(groups)) problems.push(`visitor groups ${cycle.map(member => `"${member}"`).join(' → ')} include each other in a cycle`)
    if (problems.length) return problems

    // One ability, one scope table: `inScope` reads a membership's scope as an id of the column it is given, so the
    // groups that give an ability (their own or through `includes`) must not be given per different tables.
    for (const name of Object.keys(groups)) {
      const group = groups[name]!
      for (const included of group.includes) {
        const other = groups[included]!.scope
        if (group.scope && other && other !== group.scope) problems.push(`visitor group "${name}" is given per ${group.scope}, so it cannot include "${included}", which is given per ${other}`)
      }
    }
    const scopesOfAbility = new Map<string, Set<string>>()
    for (const name of Object.keys(groups)) {
      const scope = groups[name]!.scope
      if (!scope) continue
      for (const ability of visitorGroupAbilities(groups, name)) scopesOfAbility.set(ability, (scopesOfAbility.get(ability) ?? new Set()).add(scope))
    }
    for (const [ability, scopes] of scopesOfAbility) {
      if (scopes.size > 1) problems.push(`visitor ability "${ability}" is given by groups per ${[...scopes].sort().join(' and per ')}: groups that give one ability are given per one table, or inScope would read one table's ids as another's`)
    }
    if (problems.length) return problems

    for (const name of Object.keys(groups)) {
      const group = groups[name]!
      const below = new Set(includedVisitorGroups(groups, name))
      for (const assigned of group.assigns) {
        if (!Object.hasOwn(groups, assigned)) problems.push(`visitor group "${name}" assigns "${assigned}", which the plugin does not declare`)
        else if (assigned === name) problems.push(`visitor group "${name}" assigns itself: a group's members may only give groups below their own`)
        else if (!below.has(assigned)) problems.push(`visitor group "${name}" assigns "${assigned}", which is not below it: a group assigns only groups it includes (directly or through others), never one at its own level or above`)
        else if (group.scope && groups[assigned]!.scope !== group.scope) problems.push(`visitor group "${name}" is given per ${group.scope}, so it can only assign groups given per ${group.scope}, not "${assigned}"`)
      }
    }
  }

  // The abilities its visitor routes need: its own groups give them; another plugin's are the requirements' check.
  const own = visitorGroupsOf(plugin)
  const given = new Set(Object.keys(own).flatMap(name => visitorGroupAbilities(own, name)))
  for (const route of plugin.server?.routes ?? []) {
    const ref = visitorAbilityRef(routeVisitorAbility(route))
    if (ref && !ref.plugin && !given.has(ref.ability)) problems.push(`route ${route.method} ${route.path} needs the visitor ability "${ref.ability}", which none of the plugin's visitor groups gives`)
  }
  for (const name of sharedVisitorGroupsOf(plugin)) {
    if (!Object.hasOwn(own, name)) problems.push(`shares.visitorGroups: "${name}" is not one of the plugin's own visitor groups`)
  }
  return problems
}

registerManifestPart({
  key: 'visitorGroups',
  validate: (plugin, problems) => {
    problems.push(...visitorGroupProblems(plugin))
  },
  // Another plugin's abilities only through a group it shares, when this plugin requires it (decision 0011).
  validateAll: (plugins, problems) => {
    problems.push(...sharedVisitorAbilityProblems(plugins).map(entry => entry.problem))
  },
  reset: () => resetVisitorGroups(),
  register: plugin => registerVisitorGroups(plugin, tablesOf(plugin)),
  // On the consent, under the users capability: the groups (user roles), their scope, abilities and what they assign,
  // one line each.
  capabilityLines: (plugin) => {
    const lines = visitorGroupAbilityLines(plugin).map(line => `role ${line}`)
    return lines.length ? { users: lines } : {}
  }
})

// The users capability (decision 0008 point 1, decision 0011): user roles and their abilities, routes for users knowing
// who they are, tables referring to user accounts and the roles shared with plugins requiring it. Trusted plugins only.
// Required, it needs users' accounts (`visitor-accounts`) on before the plugin is switched on (capability settings).
// Optional (decided with Dimitri, 21 October 2026), the plugin works without accounts, as appointments' guest
// booking does: the capability stays skipped while accounts are off, and its user routes answer 404 while skipped.
registerCapability<Record<string, never>>({
  name: 'users',
  allowedFor: 'trusted',
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'users'),
  canBeOptional: true,
  available: () => true
})
