import { isVersionRange, satisfiesVersion } from './compat'

/*
 * Plugins that build on other plugins (decision 0057): a manifest's `requires` names them with the versions it works
 * with (`{ website: '^1.0.0' }`). The loader refuses a plugin whose required plugins are missing or of another
 * version, and plugins that require each other in a cycle; it loads the required ones first. Browser-safe, no imports
 * of the loader: the switch and the package checks use it too.
 */

/** What the requirement checks need of a plugin. */
export interface RequiringPlugin {
  name: string
  version: string
  requires?: Readonly<Record<string, string>> | unknown
}

/** The plugins a manifest requires, by name → range; nothing for a manifest without (or with a malformed) `requires`. */
export function requiredPlugins(plugin: Pick<RequiringPlugin, 'requires'>): Record<string, string> {
  const requires = plugin.requires
  if (!requires || typeof requires !== 'object' || Array.isArray(requires)) return {}
  return Object.fromEntries(Object.entries(requires as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

/** What is wrong with a manifest's `requires` on its own (validatePlugin): its shape, the names and the ranges. */
export function requiresShapeProblems(plugin: RequiringPlugin): string[] {
  const requires = plugin.requires
  if (requires === undefined) return []
  if (Array.isArray(requires)) {
    return [`requires names each plugin with the versions it works with, { '<plugin>': '<range>' } such as { ${requires.map(name => `'${String(name)}': '^1.0.0'`).join(', ') || `'website': '^1.0.0'`} } (decision 0057), not a list`]
  }
  if (!requires || typeof requires !== 'object') return ['requires must be { \'<plugin>\': \'<range>\' }']
  const problems: string[] = []
  for (const [name, range] of Object.entries(requires as Record<string, unknown>)) {
    if (name === plugin.name) problems.push('a plugin cannot require itself')
    else if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`requires "${name}": not a plugin name (kebab-case)`)
    if (typeof range !== 'string' || !isVersionRange(range)) problems.push(`requires "${name}": "${String(range)}" must be a version range such as ^1.0.0`)
  }
  return problems
}

/**
 * What keeps each plugin of a set from loading, by the plugins it requires: one that is missing from the set, or of a
 * version outside the range, each naming both plugins; and plugins that require each other in a cycle. Empty when
 * every requirement is met.
 */
export function requirementProblems(plugins: readonly RequiringPlugin[], leftOut: ReadonlySet<string> = new Set()): { plugin: string, problem: string }[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const problems: { plugin: string, problem: string }[] = []
  for (const plugin of plugins) {
    for (const [name, range] of Object.entries(requiredPlugins(plugin))) {
      const required = byName.get(name)
      if (!required) problems.push({ plugin: plugin.name, problem: `Plugin "${plugin.name}" requires "${name}" ${range}, which ${leftOut.has(name) ? 'was left out' : 'is not installed'}` })
      else if (!satisfiesVersion(required.version, range)) problems.push({ plugin: plugin.name, problem: `Plugin "${plugin.name}" requires "${name}" ${range}, but "${name}" is ${required.version}` })
    }
  }
  for (const cycle of requirementCycles(plugins)) {
    for (const name of new Set(cycle)) problems.push({ plugin: name, problem: `Plugins ${cycle.map(member => `"${member}"`).join(' → ')} require each other in a cycle` })
  }
  return problems
}

/** Each cycle of requirements once, as the names along it with the first repeated at the end (`a → b → a`). */
function requirementCycles(plugins: readonly RequiringPlugin[]): string[][] {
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
    for (const required of Object.keys(requiredPlugins(plugin))) visit(required, [...path, name])
    // Everything reachable from here has been searched.
    done.add(name)
  }
  for (const plugin of plugins) visit(plugin.name, [])
  return cycles
}

/**
 * The plugins in an order where each comes after the plugins it requires, otherwise as given. For a set without
 * cycles (`requirementProblems` finds them first); a plugin in a cycle keeps its place.
 */
export function orderByRequirements<P extends RequiringPlugin>(plugins: readonly P[]): P[] {
  const byName = new Map(plugins.map(plugin => [plugin.name, plugin]))
  const ordered: P[] = []
  const placed = new Set<string>()
  const visiting = new Set<string>()
  const place = (plugin: P) => {
    if (placed.has(plugin.name) || visiting.has(plugin.name)) return
    visiting.add(plugin.name)
    for (const name of Object.keys(requiredPlugins(plugin))) {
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
 * The plugins of a set whose requirements are met, and those left out with why: a plugin whose required plugin is
 * missing, of another version, in a cycle, or itself left out. For the API's start, which leaves such a plugin out
 * (and says why) instead of not starting at all.
 */
export function withRequirementsMet<P extends RequiringPlugin>(plugins: readonly P[]): { plugins: P[], leftOut: { plugin: P, problem: string }[] } {
  let kept = [...plugins]
  const leftOut: { plugin: P, problem: string }[] = []
  for (;;) {
    const problems = requirementProblems(kept, new Set(leftOut.map(entry => entry.plugin.name)))
    if (!problems.length) return { plugins: kept, leftOut }
    const failing = new Map<string, string>()
    for (const { plugin, problem } of problems) if (!failing.has(plugin)) failing.set(plugin, problem)
    for (const plugin of kept) if (failing.has(plugin.name)) leftOut.push({ plugin, problem: failing.get(plugin.name)! })
    kept = kept.filter(plugin => !failing.has(plugin.name))
  }
}

/** The plugins of `plugins` that require `name`, by name. */
export function pluginsRequiring(plugins: readonly RequiringPlugin[], name: string): string[] {
  return plugins.filter(plugin => name in requiredPlugins(plugin)).map(plugin => plugin.name)
}
