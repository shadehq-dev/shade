import { isRangeWithinMajor, satisfiesVersion } from './compat.ts'
import { sharedAccountRolesOf, abilityRef, accountRoleAbilities, accountRolesOf } from './account-roles.ts'

/*
 * Modules that build on other modules (decision 0012): a manifest's `requires` names them with the versions it works
 * with (`{ website: '^1.0.0' }`), each a range within one major version of it (`isRangeWithinMajor`: `1.2.0`,
 * `^1.2.0`, `~1.2.0`; never `*`, an open end or a range across major versions). The loader refuses a module whose required modules are missing or of another
 * version, and modules that require each other in a cycle; it loads the required ones first. Browser-safe, no imports
 * of the loader: the switch and the package checks use it too.
 */

/** What the requirement checks need of a module. */
export interface RequiringModule {
  name: string
  version: string
  requires?: Readonly<Record<string, string>> | unknown
  /** What its own actor may do (decision 0011): `collections.<slug>.<verb>` names a collection, maybe another module's. */
  uses?: readonly string[] | unknown
  /** Its own collections, by slug (the collections feature part). */
  collections?: readonly { slug: string }[] | unknown
  /** What it shares with the modules that require it (decisions 0012, 0009). */
  shares?: { collections?: readonly string[] | unknown, accountRoles?: readonly string[] | unknown } | unknown
  /** Its part of accounts, with its account roles (decision 0009, the accounts feature part). */
  accounts?: unknown
  /** Its routes, whose `auth: { account: '<plugin>:<ability>' }` may name a required module's ability (decision 0009). */
  server?: { routes?: readonly { method?: unknown, path?: unknown, auth?: unknown }[] | unknown } | unknown
}

/** The modules a manifest requires, by name → range; nothing for a manifest without (or with a malformed) `requires`. */
export function requiredModules(plugin: Pick<RequiringModule, 'requires'>): Record<string, string> {
  const requires = plugin.requires
  if (!requires || typeof requires !== 'object' || Array.isArray(requires)) return {}
  // A null-prototype object, so a lookup by a name such as `constructor` finds only what is required.
  return Object.assign(Object.create(null) as Record<string, string>, Object.fromEntries(Object.entries(requires as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string')))
}

/** Whether `plugin` requires the module `name` (own entries only: `constructor` is not required by everyone). */
export function requiresModule(plugin: Pick<RequiringModule, 'requires'>, name: string): boolean {
  return Object.hasOwn(requiredModules(plugin), name)
}

/** The strings of a list that may be malformed (a manifest is checked after this is read). */
function stringsOf(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
}

/** The collections a module shares (`shares.collections`), by slug. */
export function sharedCollectionsOf(plugin: Pick<RequiringModule, 'shares'>): string[] {
  const shares = plugin.shares
  return shares && typeof shares === 'object' ? stringsOf((shares as { collections?: unknown }).collections) : []
}

/**
 * `uses` that name another module's collection (decisions 0011, 0012), each with the module it is about: a module's own
 * actor may act on core's collections, on its own, and on those a module it requires shares. Any other module's
 * collection is refused: that data is the other module's to offer. The collections feature part refuses the whole set with
 * these; the API's start leaves such a module out instead (`withRequirementsMet`).
 */
export function sharedUseProblems(plugins: readonly RequiringModule[]): { plugin: string, problem: string }[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const owners = new Map<string, string>()
  for (const plugin of plugins) {
    for (const collection of Array.isArray(plugin.collections) ? plugin.collections as unknown[] : []) {
      const slug = (collection as { slug?: unknown } | null)?.slug
      if (typeof slug === 'string') owners.set(slug, plugin.name)
    }
  }
  return plugins.flatMap(plugin => stringsOf(plugin.uses).flatMap((action) => {
    const slug = /^collections\.([^.]+)\./.exec(action)?.[1] ?? ''
    const owner = owners.get(slug)
    if (!owner) {
      // No loaded module has this collection. A module's slugs start with its name, so when it starts with a required
      // module's name (the longest, so `shop` and `shop-extra` don't mix), that module dropped or renamed it: leave the
      // module using it out, as when a collection is no longer shared, rather than let its grants stop the API.
      const gone = Object.keys(requiredModules(plugin)).filter(name => slug.startsWith(`${name}-`)).sort((a, b) => b.length - a.length)[0]
      return gone ? [{ plugin: plugin.name, problem: `Module "${plugin.name}": "${action}" in uses is a collection of the ${gone} plugin, which ${gone} no longer has` }] : []
    }
    if (owner === plugin.name) return []
    if (!requiresModule(plugin, owner)) {
      return [{ plugin: plugin.name, problem: `Module "${plugin.name}": "${action}" in uses is a collection of the ${owner} plugin, which it does not require; a plugin may only be granted core's collections, its own and those shared by a plugin it requires` }]
    }
    if (!sharedCollectionsOf(byName.get(owner)!).includes(slug)) {
      return [{ plugin: plugin.name, problem: `Module "${plugin.name}": "${action}" in uses is a collection of the ${owner} plugin, which ${owner} does not share (shares.collections)` }]
    }
    return []
  }))
}

/**
 * Account routes that need an ability of another module (`auth: { account: 'appointments:bookings.read' }`, decision
 * 0009), each with the module it is about: only one a module it requires gives through a role it shares
 * (`shares.accountRoles`). Another module's roles are that module's to offer, as its collections are (decision
 * 0012). The accounts feature part refuses the whole set with these; the API's start leaves such a module out instead
 * (`withRequirementsMet`), so an update of the required module that shares less never stops the instance.
 */
export function sharedAccountAbilityProblems(plugins: readonly RequiringModule[]): { plugin: string, problem: string }[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  return plugins.flatMap((plugin) => {
    const server = plugin.server as { routes?: unknown } | undefined
    const routes = Array.isArray(server?.routes) ? server.routes as { method?: unknown, path?: unknown, auth?: unknown }[] : []
    return routes.flatMap((route) => {
      const auth = route?.auth as { account?: unknown } | undefined
      const ref = auth && typeof auth === 'object' ? abilityRef(auth.account) : null
      if (!ref?.plugin) return []
      const key = `${String(route.method)} ${String(route.path)}`
      const owner = ref.plugin
      const problem = (text: string) => [{ plugin: plugin.name, problem: `Module "${plugin.name}": route ${key} needs "${owner}:${ref.ability}", ${text}` }]
      if (owner === plugin.name) return problem(`its own ability: name it without "${owner}:"`)
      if (!requiresModule(plugin, owner)) return problem(`an ability of the ${owner} plugin, which it does not require; a plugin checks only its own roles and those shared by a plugin it requires`)
      const provider = byName.get(owner)
      // A required module that is missing is the requirement checks' problem.
      if (!provider) return []
      const roles = accountRolesOf(provider)
      const shared = sharedAccountRolesOf(provider).filter(role => accountRoleAbilities(roles, role).includes(ref.ability))
      return shared.length ? [] : problem(`which no account role the ${owner} plugin shares gives (shares.accountRoles)`)
    })
  })
}

/**
 * What is wrong with one range `plugin` requires `name` with, or null: it must be a range within one major version of
 * `name` (decision 0012), so a patch or minor release of `name` needs no new release of `plugin`, and a major one is
 * never taken unseen. For the manifest (validateModule) and a package's `requires` (installing).
 */
export function requiresRangeProblem(plugin: string, name: string, range: unknown): string | null {
  if (typeof range === 'string' && isRangeWithinMajor(range)) return null
  return `Module "${plugin}" requires "${name}" ${JSON.stringify(typeof range === 'string' ? range : String(range))}: a plugin requires another with a range within one major version of it, an exact version (1.2.0), ^1.2.0 or ~1.2.0 (decision 0012), so a patch or minor release of "${name}" needs no new release of "${plugin}"; not *, x, an open end such as >=1.0.0, or a range across major versions`
}

/** What is wrong with a manifest's `requires` on its own (validateModule): its shape, the names and the ranges. */
export function requiresShapeProblems(plugin: RequiringModule): string[] {
  const requires = plugin.requires
  if (requires === undefined) return []
  if (Array.isArray(requires)) {
    return [`requires names each plugin with the versions it works with, { '<plugin>': '<range>' } such as { ${requires.map(name => `'${String(name)}': '^1.0.0'`).join(', ') || `'website': '^1.0.0'`} } (decision 0012), not a list`]
  }
  if (!requires || typeof requires !== 'object') return ['requires must be { \'<plugin>\': \'<range>\' }']
  const problems: string[] = []
  for (const [name, range] of Object.entries(requires as Record<string, unknown>)) {
    if (name === plugin.name) problems.push('a plugin cannot require itself')
    else if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`requires "${name}": not a plugin name (kebab-case)`)
    const rangeProblem = requiresRangeProblem(plugin.name, name, range)
    if (rangeProblem) problems.push(rangeProblem)
  }
  return problems
}

/**
 * What keeps each module of a set from loading, by the modules it requires: one that is missing from the set, or of a
 * version outside the range, each naming both modules; and modules that require each other in a cycle. Empty when
 * every requirement is met.
 */
export function requirementProblems(plugins: readonly RequiringModule[], leftOut: ReadonlySet<string> = new Set()): { plugin: string, problem: string }[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const problems: { plugin: string, problem: string }[] = []
  for (const plugin of plugins) {
    for (const [name, range] of Object.entries(requiredModules(plugin))) {
      const required = byName.get(name)
      if (!required) problems.push({ plugin: plugin.name, problem: `Module "${plugin.name}" requires "${name}" ${range}, which ${leftOut.has(name) ? 'was left out' : 'is not installed'}` })
      else if (!satisfiesVersion(required.version, range)) problems.push({ plugin: plugin.name, problem: `Module "${plugin.name}" requires "${name}" ${range}, but "${name}" is ${required.version}` })
    }
  }
  for (const cycle of requirementCycles(plugins)) {
    for (const name of new Set(cycle)) problems.push({ plugin: name, problem: `Modules ${cycle.map(member => `"${member}"`).join(' → ')} require each other in a cycle` })
  }
  return problems
}

/** Each cycle of requirements once, as the names along it with the first repeated at the end (`a → b → a`). */
export function requirementCycles(plugins: readonly RequiringModule[]): string[][] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const cycles: string[][] = []
  const seen = new Set<string>()
  const done = new Set<string>()
  const visit = (name: string, path: string[]) => {
    if (done.has(name)) return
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
    const plugin = byName.get(name)
    if (!plugin) return
    for (const required of Object.keys(requiredModules(plugin))) visit(required, [...path, name])
    // Everything reachable from here has been searched.
    done.add(name)
  }
  for (const plugin of plugins) visit(plugin.name, [])
  return cycles
}

/**
 * The modules in an order where each comes after the modules it requires, otherwise as given. For a set without
 * cycles (`requirementProblems` finds them first); a module in a cycle keeps its place.
 */
export function orderByRequirements<P extends RequiringModule>(plugins: readonly P[]): P[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const ordered: P[] = []
  const placed = new Set<string>()
  const visiting = new Set<string>()
  const place = (plugin: P) => {
    if (placed.has(plugin.name) || visiting.has(plugin.name)) return
    visiting.add(plugin.name)
    for (const name of Object.keys(requiredModules(plugin))) {
      const required = byName.get(name)
      if (required) place(required)
    }
    visiting.delete(plugin.name)
    placed.add(plugin.name)
    ordered.push(plugin)
  }
  for (const plugin of plugins) place(plugin)
  return ordered
}

/**
 * The modules of a set whose requirements are met, and those left out with why: a module whose required module is
 * missing, of another version, in a cycle, or itself left out; or one granted a collection of another module that it
 * does not require or that no longer shares it (an update of that module shares less), or whose account route needs an
 * ability no shared role of that module gives any more (decision 0009). For the API's start, which
 * leaves such a module out (and says why) instead of not starting at all.
 */
export function withRequirementsMet<P extends RequiringModule>(plugins: readonly P[]): { plugins: P[], leftOut: { plugin: P, problem: string }[] } {
  let kept = [...plugins]
  const leftOut: { plugin: P, problem: string }[] = []
  for (;;) {
    const problems = [...requirementProblems(kept, new Set(leftOut.map(entry => entry.plugin.name))), ...sharedUseProblems(kept), ...sharedAccountAbilityProblems(kept)]
    if (!problems.length) return { plugins: kept, leftOut }
    const failing = new Map<string, string>()
    for (const { plugin, problem } of problems) if (!failing.has(plugin)) failing.set(plugin, problem)
    for (const plugin of kept) if (failing.has(plugin.name)) leftOut.push({ plugin, problem: failing.get(plugin.name)! })
    kept = kept.filter(plugin => !failing.has(plugin.name))
  }
}

/** The modules of `plugins` that require `name`, by name. */
export function modulesRequiring(plugins: readonly RequiringModule[], name: string): string[] {
  return plugins.filter(plugin => requiresModule(plugin, name)).map(plugin => plugin.name)
}
