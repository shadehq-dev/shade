/*
 * User roles (decision 0011): what a plugin declares in its manifest part `users`, read the same way by the users
 * feature part (which checks and registers them), the plugin requirements (shared roles of a required plugin) and the
 * consent. Browser-safe, no imports: a manifest is read here before it is checked, so everything here takes malformed
 * input without throwing and finds only a role's own entries (never `constructor` through the prototype).
 */

/**
 * The grant that lets a user role's members give and take the plugin's roles it names (decision 0050 point 9, was
 * `canGive`): `{ ability: 'users.roles.give', roles: ['staff'] }`, in the role's `can`. Each role it names is one the
 * role includes (directly or through others), never itself or one at its level or above; in its own scope when it has
 * one.
 */
export interface UsersRolesGiveGrant {
  ability: 'users.roles.give'
  roles: readonly string[]
}

/** The ability whose grant names the roles a user role's members give and take. */
export const USERS_ROLES_GIVE = 'users.roles.give'

/**
 * A user role as a plugin declares it (decision 0011), by a short name (`staff`):
 * - `can`: its abilities, what its members may do on the plugin's user routes and in `inScope`, such as
 *   `bookings.read`; and the grant `users.roles.give` with the roles its members give and take (`UsersRolesGiveGrant`);
 * - `includes`: the plugin's lower roles whose abilities it has too (a manager has everything a staff member has);
 * - `scope`: a role given for one row of one of the plugin's own tables, by the table's name without the plugin's
 *   prefix (`locations` for `appointments_locations`), such as a location or a team; a role without one is given as it
 *   is;
 * - `canGive`: the roles its members give and take, as before 0.1.0: read as `users.roles.give` until then;
 * - `default`: every account with a confirmed address has the role without anyone giving it. Not built yet: the loader
 *   refuses it until it is (decision 0011 point 11).
 */
export interface PluginUserRoleDefinition {
  /** Not built yet: refused at load (decision 0011). */
  default?: boolean
  can?: readonly (string | UsersRolesGiveGrant)[]
  includes?: readonly string[]
  scope?: string
  /** @deprecated Use `{ ability: 'users.roles.give', roles }` in `can`; read until 0.1.0. */
  canGive?: readonly string[]
}

/** A plugin's user roles: each role by its short name. */
export type PluginUserRoles = Readonly<Record<string, PluginUserRoleDefinition>>

/**
 * A plugin's profile table (decision 0011 point 6): one row of its own per user account, `column` a foreign key to the
 * account, erased, found and exported with it. Not built yet: the loader refuses it until it is.
 */
export interface PluginUserProfile {
  table: string
  column: string
}

/**
 * The manifest part `users` (decision 0011): the plugin's user roles, and (not built yet) its profile table.
 */
export interface PluginUsers {
  roles?: PluginUserRoles
  /** Not built yet: refused at load (decision 0011). */
  profile?: PluginUserProfile
}

/** How much a manifest may declare, so a manifest cannot make the consent, the loader or a request do endless work. */
export const USER_ROLE_LIMITS = { roles: 50, abilities: 100, links: 50, nameLength: 60, abilityLength: 100 } as const

/** The keys a role may have; any other is refused, never ignored. */
export const USER_ROLE_KEYS: readonly string[] = ['default', 'can', 'includes', 'scope', 'canGive']

/** The keys of the manifest part `users`; any other is refused, never ignored. */
export const USERS_PART_KEYS: readonly string[] = ['roles', 'profile']

const SHORT_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** A name that is a member of every object (`constructor`), which a lookup would find on any role list. */
const isPrototypeMember = (name: string) => name in Object.prototype

/** A role's short name: lowercase letters, digits and dashes, never a prototype member. */
export const isUserRoleName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= USER_ROLE_LIMITS.nameLength && SHORT_KEY.test(name) && !isPrototypeMember(name)

/** An ability's name: short keys joined by dots (`bookings.read`), none a prototype member. */
export const isAbilityName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= USER_ROLE_LIMITS.abilityLength && !isPrototypeMember(name)
  && name.split('.').every(part => SHORT_KEY.test(part) && !isPrototypeMember(part))

/**
 * `Array.isArray` that narrows to a list of what it holds: a typed list keeps its items' type (where `Array.isArray`
 * makes a readonly one `any[]`), and anything else becomes a list of unknown values.
 */
export const isList: (value: unknown) => value is readonly unknown[] = Array.isArray

/** True for a plain object written in a manifest (not a list, a class instance or null). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

/** The strings of a list that may be malformed. */
const stringsOf = (list: unknown): string[] => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [])

/** The `users.roles.give` grants in a role's `can`, as written (`userRoleProblems` refuses more than one). */
export const givesGrantsOf = (can: unknown): Record<string, unknown>[] =>
  (Array.isArray(can) ? can.filter((item): item is Record<string, unknown> => isPlainObject(item) && item.ability === USERS_ROLES_GIVE) : [])

/** A role as it is read: its abilities and links, the scope or null, and the roles it gives. */
export interface ReadUserRole {
  can: string[]
  includes: string[]
  scope: string | null
  /** The roles its `users.roles.give` grant names (or its `canGive`, before 0.1.0). */
  gives: string[]
}

/** The roles a manifest declares (`users.roles`), as written; undefined for a malformed part. */
export function declaredUserRoles(plugin: { users?: unknown }): unknown {
  return isPlainObject(plugin.users) ? plugin.users.roles : undefined
}

/**
 * A manifest's roles, own entries only, each read as far as it is well-formed; nothing for a malformed part. A
 * null-prototype object, so `roles.constructor` is only ever a role a plugin declared.
 */
export function userRolesOf(plugin: { users?: unknown }): Record<string, ReadUserRole> {
  const roles = Object.create(null) as Record<string, ReadUserRole>
  const declared = declaredUserRoles(plugin)
  if (!isPlainObject(declared)) return roles
  for (const [name, role] of Object.entries(declared)) {
    if (!isUserRoleName(name) || !isPlainObject(role)) continue
    const [grant] = givesGrantsOf(role.can)
    roles[name] = {
      can: stringsOf(role.can),
      includes: stringsOf(role.includes),
      scope: typeof role.scope === 'string' ? role.scope : null,
      gives: grant ? stringsOf(grant.roles) : stringsOf(role.canGive)
    }
  }
  return roles
}

/** Every role `name` includes, directly or through others, without itself; safe with cycles (the loader refuses them). */
export function includedUserRoles(roles: ReturnType<typeof userRolesOf>, name: string): string[] {
  const found = new Set<string>()
  const visit = (current: string) => {
    for (const included of Object.hasOwn(roles, current) ? roles[current]!.includes : []) {
      if (included === name || found.has(included) || !Object.hasOwn(roles, included)) continue
      found.add(included)
      visit(included)
    }
  }
  visit(name)
  return [...found]
}

/** Every ability a role gives: its own and those of every role it includes, A–Z. */
export function userRoleAbilities(roles: ReturnType<typeof userRolesOf>, name: string): string[] {
  if (!Object.hasOwn(roles, name)) return []
  return [...new Set([name, ...includedUserRoles(roles, name)].flatMap(role => roles[role]!.can))].sort()
}

/** The roles a plugin shares with the plugins that require it (shared roles, `shares.userRoles`). */
export function sharedUserRolesOf(plugin: { shares?: unknown }): string[] {
  return isPlainObject(plugin.shares) ? stringsOf(plugin.shares.userRoles) : []
}

/**
 * An ability as a route or `inScope` names it, split: `bookings.read` is the plugin's own, `appointments:bookings.read`
 * one the appointments plugin gives through a role it shares. Null for a name that is neither.
 */
export function abilityRef(ref: unknown): { plugin: string | null, ability: string } | null {
  if (typeof ref !== 'string') return null
  const at = ref.indexOf(':')
  if (at < 0) return isAbilityName(ref) ? { plugin: null, ability: ref } : null
  const plugin = ref.slice(0, at)
  const ability = ref.slice(at + 1)
  return SHORT_KEY.test(plugin) && isAbilityName(ability) ? { plugin, ability } : null
}

/** A role as core stores it: `<plugin>:<role>`, so two plugins never share a name. */
export const storedUserRole = (plugin: string, role: string): string => `${plugin}:${role}`

/**
 * The consent's lines for a plugin's roles (decision 0011), each a name the signature covers, so an update that adds a
 * role or an ability (its own or through `includes`), changes a scope or widens the roles it gives (`users.roles.give`,
 * or `canGive`: the same line, so moving from one to the other asks nothing again) lists a new line and asks again:
 * `staff`, `staff per locations`, `staff: bookings.read`, `manager can give staff`. A role without a scope is
 * `member everywhere`, so removing a scope (which makes the role apply everywhere) is a new line too.
 */
export function userRoleLines(plugin: { users?: unknown }): string[] {
  const roles = userRolesOf(plugin)
  return Object.keys(roles).flatMap(name => [
    name,
    roles[name]!.scope ? `${name} per ${roles[name]!.scope}` : `${name} everywhere`,
    ...userRoleAbilities(roles, name).map(ability => `${name}: ${ability}`),
    ...roles[name]!.gives.map(given => `${name} can give ${given}`)
  ])
}
