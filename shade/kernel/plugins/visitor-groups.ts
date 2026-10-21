/*
 * Visitor groups (decision 0011): what a plugin declares in its manifest's `visitorGroups`, read the same way by the
 * visitors feature part (which checks and registers them), the plugin requirements (shared groups of a required
 * plugin) and the consent. Browser-safe, no imports: a manifest is read here before it is checked, so everything
 * here takes malformed input without throwing and finds only a group's own entries (never `constructor` through the
 * prototype).
 */

/**
 * A visitor group as a plugin declares it (decision 0011), by a short name (`staff`):
 * - `abilities`: what its members may do on the plugin's visitor routes and in `inScope`, such as `bookings.read`;
 * - `includes`: the plugin's lower groups whose abilities it has too (a manager has everything a staff member has);
 * - `scope`: a group given for one row of one of the plugin's own tables, by the table's name without the plugin's
 *   prefix (`locations` for `appointments_locations`), such as a location or a team; a group without one is given as
 *   it is;
 * - `assigns`: the groups its members may give and take, each one it includes (directly or through others), never
 *   itself or one at its level or above; in its own scope when it has one.
 */
export interface PluginVisitorGroupDefinition {
  abilities?: readonly string[]
  includes?: readonly string[]
  scope?: string
  assigns?: readonly string[]
}

/** A manifest's `visitorGroups`: each group by its short name. */
export type PluginVisitorGroups = Readonly<Record<string, PluginVisitorGroupDefinition>>

/** How much a manifest may declare, so a manifest cannot make the consent, the loader or a request do endless work. */
export const VISITOR_GROUP_LIMITS = { groups: 50, abilities: 100, links: 50, nameLength: 60, abilityLength: 100 } as const

/** The keys a group may have; any other is refused, never ignored. */
export const VISITOR_GROUP_KEYS: readonly string[] = ['abilities', 'includes', 'scope', 'assigns']

const SHORT_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** A name that is a member of every object (`constructor`), which a lookup would find on any group list. */
const isPrototypeMember = (name: string) => name in Object.prototype

/** A group's short name: lowercase letters, digits and dashes, never a prototype member. */
export const isVisitorGroupName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= VISITOR_GROUP_LIMITS.nameLength && SHORT_KEY.test(name) && !isPrototypeMember(name)

/** An ability's name: short keys joined by dots (`bookings.read`), none a prototype member. */
export const isVisitorAbilityName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= VISITOR_GROUP_LIMITS.abilityLength && !isPrototypeMember(name)
  && name.split('.').every(part => SHORT_KEY.test(part) && !isPrototypeMember(part))

/** True for a plain object written in a manifest (not a list, a class instance or null). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

/** The strings of a list that may be malformed. */
const stringsOf = (list: unknown): string[] => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [])

/**
 * A manifest's groups, own entries only, each read as far as it is well-formed; nothing for a malformed part. A
 * null-prototype object, so `groups.constructor` is only ever a group a plugin declared.
 */
export type ReadVisitorGroup = Required<Omit<PluginVisitorGroupDefinition, 'scope'>> & { scope: string | null }

export function visitorGroupsOf(plugin: { visitorGroups?: unknown }): Record<string, ReadVisitorGroup> {
  const groups = Object.create(null) as Record<string, ReadVisitorGroup>
  if (!isPlainObject(plugin.visitorGroups)) return groups
  for (const [name, group] of Object.entries(plugin.visitorGroups)) {
    if (!isVisitorGroupName(name) || !isPlainObject(group)) continue
    groups[name] = {
      abilities: stringsOf(group.abilities),
      includes: stringsOf(group.includes),
      scope: typeof group.scope === 'string' ? group.scope : null,
      assigns: stringsOf(group.assigns)
    }
  }
  return groups
}

/** Every group `name` includes, directly or through others, without itself; safe with cycles (the loader refuses them). */
export function includedVisitorGroups(groups: ReturnType<typeof visitorGroupsOf>, name: string): string[] {
  const found = new Set<string>()
  const visit = (current: string) => {
    for (const included of Object.hasOwn(groups, current) ? groups[current]!.includes : []) {
      if (included === name || found.has(included) || !Object.hasOwn(groups, included)) continue
      found.add(included)
      visit(included)
    }
  }
  visit(name)
  return [...found]
}

/** Every ability a group gives: its own and those of every group it includes, A–Z. */
export function visitorGroupAbilities(groups: ReturnType<typeof visitorGroupsOf>, name: string): string[] {
  if (!Object.hasOwn(groups, name)) return []
  return [...new Set([name, ...includedVisitorGroups(groups, name)].flatMap(group => groups[group]!.abilities))].sort()
}

/** The groups a plugin shares with the plugins that require it (`shares.visitorGroups`). */
export function sharedVisitorGroupsOf(plugin: { shares?: unknown }): string[] {
  return isPlainObject(plugin.shares) ? stringsOf(plugin.shares.visitorGroups) : []
}

/**
 * An ability as a route or `inScope` names it, split: `bookings.read` is the plugin's own, `appointments:bookings.read`
 * one the appointments plugin gives through a group it shares. Null for a name that is neither.
 */
export function visitorAbilityRef(ref: unknown): { plugin: string | null, ability: string } | null {
  if (typeof ref !== 'string') return null
  const at = ref.indexOf(':')
  if (at < 0) return isVisitorAbilityName(ref) ? { plugin: null, ability: ref } : null
  const plugin = ref.slice(0, at)
  const ability = ref.slice(at + 1)
  return SHORT_KEY.test(plugin) && isVisitorAbilityName(ability) ? { plugin, ability } : null
}

/** A group as core stores it: `<plugin>:<group>`, so two plugins never share a name. */
export const storedVisitorGroup = (plugin: string, group: string): string => `${plugin}:${group}`

/**
 * The consent's lines for a plugin's groups (decision 0011), each a name the signature covers, so an update that adds
 * a group or an ability (its own or through `includes`), changes a scope or widens `assigns` lists a new line and
 * asks again: `staff`, `staff per locations`, `staff: bookings.read`, `manager assigns staff`. A group without a scope
 * is `member everywhere`, so removing a scope (which makes the group apply everywhere) is a new line too.
 */
export function visitorGroupAbilityLines(plugin: { visitorGroups?: unknown }): string[] {
  const groups = visitorGroupsOf(plugin)
  return Object.keys(groups).flatMap(name => [
    name,
    groups[name]!.scope ? `${name} per ${groups[name]!.scope}` : `${name} everywhere`,
    ...visitorGroupAbilities(groups, name).map(ability => `${name}: ${ability}`),
    ...groups[name]!.assigns.map(assigned => `${name} assigns ${assigned}`)
  ])
}
