/*
 * Account roles (decision 0009): what a module declares in its manifest part `accounts`, read the same way by the accounts
 * feature part (which checks and registers them), the module requirements (shared roles of a required module) and the
 * consent. Browser-safe, no imports: a manifest is read here before it is checked, so everything here takes malformed
 * input without throwing and finds only a role's own entries (never `constructor` through the prototype).
 */

/**
 * The grant that lets an account role's members give and take the module's roles it names (decision 0010 point 9):
 * `{ ability: 'accounts.roles.give', roles: ['host'] }`, in the role's `can`. Each role it names is one the
 * role includes (directly or through others), never itself or one at its level or above; in its own scope when it has
 * one.
 */
export interface AccountsRolesGiveGrant {
  ability: 'accounts.roles.give'
  roles: readonly string[]
}

/** The ability whose grant names the roles an account role's members give and take. */
export const USERS_ROLES_GIVE = 'accounts.roles.give'

/**
 * An account role as a module declares it (decision 0009), by a short name (`host`):
 * - `can`: its abilities, what its members may do on the module's account routes and in `inScope`, such as
 *   `bookings.read`; and the grant `accounts.roles.give` with the roles its members give and take (`AccountsRolesGiveGrant`);
 * - `includes`: the module's lower roles whose abilities it has too (a manager has everything a host member has);
 * - `scope`: a role given for one row of one of the module's own tables, by the table's name without the module's
 *   prefix (`locations` for `appointments_locations`), such as a location or a team; a role without one is given as it
 *   is;
 * - `default`: every account with a confirmed address has the role while the module is loaded, without anyone giving
 *   it (decision 0010 point 20): no scope, never one that gives roles or includes one that does, and nobody gives or
 *   takes it. Core stores no membership for it.
 * - `scope: 'organisation'`: core's own scope kind (decision 0009 point 25), a role given in one organisation to one of
 *   its members; leaving the organisation ends it. `givenByRank` lets that organisation's owners (`'owner'`), or its
 *   owners and managers (`'manager'`), give and take it in their own organisation.
 */
export interface ModuleAccountRoleDefinition {
  /** Every account with a confirmed address has it (decision 0010 point 20). */
  default?: boolean
  can?: readonly (string | AccountsRolesGiveGrant)[]
  includes?: readonly string[]
  scope?: string
  /** For a role per organisation: the lowest Membership that gives and takes it in its own organisation. */
  givenByRank?: OrganisationGiverRank
}

/** The Memberships that may give an organisation's roles (decision 0009 point 25): owners, or owners and managers. */
export type OrganisationGiverRank = 'owner' | 'manager'
export const ORGANISATION_GIVER_RANKS: readonly OrganisationGiverRank[] = ['owner', 'manager']

/** Core's own scope kind: a role given per organisation (decision 0009 point 25). */
export const ORGANISATION_SCOPE = 'organisation'

/** A module's account roles: each role by its short name. */
export type ModuleAccountRoles = Readonly<Record<string, ModuleAccountRoleDefinition>>

/**
 * A module's profile table (decision 0009 point 16): what it keeps about an account, one row per account. `table` is the
 * table's SQL name (one of the module's `db.tables`), `column` its column referring to the account (`accountReference`),
 * unique. Core finds and exports the row with the account's data and erases it with the account; the module lists the
 * table in no `personalData` source of its own.
 */
export interface ModuleAccountProfile {
  table: string
  column: string
}

/** The manifest part `accounts` (decision 0009): the module's account roles and its profile table. */
export interface ModuleAccounts {
  roles?: ModuleAccountRoles
  profile?: ModuleAccountProfile
}

/** How much a manifest may declare, so a manifest cannot make the consent, the loader or a request do endless work. */
export const ACCOUNT_ROLE_LIMITS = { roles: 50, abilities: 100, links: 50, nameLength: 60, abilityLength: 100 } as const

/** The keys a role may have; any other is refused, never ignored. */
export const ACCOUNT_ROLE_KEYS: readonly string[] = ['default', 'can', 'includes', 'scope', 'givenByRank']

/** The keys of the manifest part `accounts`; any other is refused, never ignored. */
export const USERS_PART_KEYS: readonly string[] = ['roles', 'profile']

const SHORT_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** A name that is a member of every object (`constructor`), which a lookup would find on any role list. */
const isPrototypeMember = (name: string) => name in Object.prototype

/** A role's short name: lowercase letters, digits and dashes, never a prototype member. */
export const isAccountRoleName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= ACCOUNT_ROLE_LIMITS.nameLength && SHORT_KEY.test(name) && !isPrototypeMember(name)

/** An ability's name: short keys joined by dots (`bookings.read`), none a prototype member. */
export const isAbilityName = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= ACCOUNT_ROLE_LIMITS.abilityLength && !isPrototypeMember(name)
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

/** The `accounts.roles.give` grants in a role's `can`, as written (`accountRoleProblems` refuses more than one). */
export const givesGrantsOf = (can: unknown): Record<string, unknown>[] =>
  (Array.isArray(can) ? can.filter((item): item is Record<string, unknown> => isPlainObject(item) && item.ability === USERS_ROLES_GIVE) : [])

/** A role as it is read: its abilities and links, the scope or null, and the roles it gives. */
export interface ReadAccountRole {
  can: string[]
  includes: string[]
  scope: string | null
  /** The roles its `accounts.roles.give` grant names. */
  gives: string[]
  /** Every account with a confirmed address has it (`default: true`). */
  isDefault: boolean
  /** For a role per organisation: the lowest Membership that gives it there, or null. */
  givenByRank: OrganisationGiverRank | null
}

/** The roles a manifest declares (`accounts.roles`), as written; undefined for a malformed part. */
export function declaredAccountRoles(plugin: { accounts?: unknown }): unknown {
  return isPlainObject(plugin.accounts) ? plugin.accounts.roles : undefined
}

/**
 * A manifest's roles, own entries only, each read as far as it is well-formed; nothing for a malformed part. A
 * null-prototype object, so `roles.constructor` is only ever a role a module declared.
 */
export function accountRolesOf(plugin: { accounts?: unknown }): Record<string, ReadAccountRole> {
  const roles = Object.create(null) as Record<string, ReadAccountRole>
  const declared = declaredAccountRoles(plugin)
  if (!isPlainObject(declared)) return roles
  for (const [name, role] of Object.entries(declared)) {
    if (!isAccountRoleName(name) || !isPlainObject(role)) continue
    const [grant] = givesGrantsOf(role.can)
    roles[name] = {
      can: stringsOf(role.can),
      includes: stringsOf(role.includes),
      scope: typeof role.scope === 'string' ? role.scope : null,
      gives: grant ? stringsOf(grant.roles) : [],
      isDefault: role.default === true,
      givenByRank: ORGANISATION_GIVER_RANKS.find(rank => rank === role.givenByRank) ?? null
    }
  }
  return roles
}

/** Every role `name` includes, directly or through others, without itself; safe with cycles (the loader refuses them). */
export function includedAccountRoles(roles: ReturnType<typeof accountRolesOf>, name: string): string[] {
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
export function accountRoleAbilities(roles: ReturnType<typeof accountRolesOf>, name: string): string[] {
  if (!Object.hasOwn(roles, name)) return []
  return [...new Set([name, ...includedAccountRoles(roles, name)].flatMap(role => roles[role]!.can))].sort()
}

/** The roles a module shares with the modules that require it (shared roles, `shares.accountRoles`). */
export function sharedAccountRolesOf(plugin: { shares?: unknown }): string[] {
  return isPlainObject(plugin.shares) ? stringsOf(plugin.shares.accountRoles) : []
}

/**
 * An ability as a route or `inScope` names it, split: `bookings.read` is the module's own, `appointments:bookings.read`
 * one the appointments module gives through a role it shares. Null for a name that is neither.
 */
export function abilityRef(ref: unknown): { plugin: string | null, ability: string } | null {
  if (typeof ref !== 'string') return null
  const at = ref.indexOf(':')
  if (at < 0) return isAbilityName(ref) ? { plugin: null, ability: ref } : null
  const plugin = ref.slice(0, at)
  const ability = ref.slice(at + 1)
  return SHORT_KEY.test(plugin) && isAbilityName(ability) ? { plugin, ability } : null
}

/** A role as core stores it: `<module>:<role>`, so two modules never share a name. */
export const storedAccountRole = (plugin: string, role: string): string => `${plugin}:${role}`

/**
 * The consent's lines for a module's roles (decision 0009), each a name the signature covers, so an update that adds a
 * role or an ability (its own or through `includes`), changes a scope or widens the roles it gives (`accounts.roles.give`)
 * lists a new line and asks again:
 * `host`, `host per locations`, `host: bookings.read`, `manager can give host`. A role without a scope is
 * `member everywhere`, so removing a scope (which makes the role apply everywhere) is a new line too. A default role adds
 * `customer for every account`, so making a role the default asks again.
 */
export function accountRoleLines(plugin: { accounts?: unknown }): string[] {
  const roles = accountRolesOf(plugin)
  return Object.keys(roles).flatMap(name => [
    name,
    roles[name]!.scope ? `${name} per ${roles[name]!.scope}` : `${name} everywhere`,
    ...accountRoleAbilities(roles, name).map(ability => `${name}: ${ability}`),
    ...roles[name]!.gives.map(given => `${name} can give ${given}`),
    ...(roles[name]!.isDefault ? [`${name} for every account`] : []),
    ...(roles[name]!.givenByRank ? [`${name} given by organisation ${roles[name]!.givenByRank}s`] : [])
  ])
}

/** A manifest's profile table as written (`accounts.profile`), when it is `{ table, column }` of strings; null otherwise. */
export function accountProfileOf(plugin: { accounts?: unknown }): ModuleAccountProfile | null {
  const profile = isPlainObject(plugin.accounts) ? plugin.accounts.profile : undefined
  return isPlainObject(profile) && typeof profile.table === 'string' && typeof profile.column === 'string' ? { table: profile.table, column: profile.column } : null
}
