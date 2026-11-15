import type { ShadePlugin } from '../define.ts'
import { isPlainObject } from '../user-roles.ts'
import { normalLines, normalValue } from './lines.ts'
import { capabilityDefinition, capabilityNames } from './registry.ts'
import { withCapabilityAliases, type ResolvedCapabilities } from './types.ts'

/**
 * What is wrong with a declaration's shape, before trust: not an object, a capability this SHADE doesn't know, a
 * `need` that is neither `required` nor `optional`, one that cannot be optional, or parameters its definition refuses
 * (strict: unknown parameters are refused, never ignored). An earlier name is read as the current one (`CAPABILITY_ALIASES`).
 */
export function capabilityDeclarationProblems(given: unknown): string[] {
  const declaration = withCapabilityAliases(given)
  if (declaration === undefined) return []
  if (!isPlainObject(declaration)) return ['capabilities must be { <capability>: { need, …parameters } }']
  const problems: string[] = []
  for (const [name, entry] of Object.entries(declaration)) {
    const definition = capabilityDefinition(name)
    if (!definition) {
      problems.push(`capabilities.${name} is not a capability this SHADE knows`)
      continue
    }
    if (!isPlainObject(entry)) {
      problems.push(`capabilities.${name} must be an object ({} when it has no parameters)`)
      continue
    }
    const { need, ...params } = entry
    if (need !== undefined && need !== 'required' && need !== 'optional') problems.push(`capabilities.${name}.need must be required or optional`)
    if (need === 'optional' && definition.canBeOptional === false) problems.push(`capabilities.${name} cannot be optional: what needs it always runs`)
    const parsed = definition.params.safeParse(params)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`capabilities.${name}${issue.path.length ? `.${issue.path.join('.')}` : ''}: ${issue.message}`)
    }
  }
  return problems
}

/**
 * A declaration resolved: each entry parsed by its definition's schema (strict), with its lines from `def.lines`,
 * normalised. Throws an Error listing every problem (`capabilityDeclarationProblems`). Defaults to the manifest's own
 * `capabilities`; the plugin is what the lines are read from. An earlier name is read as the current one (`CAPABILITY_ALIASES`).
 */
export function resolveCapabilities(plugin: ShadePlugin, given: unknown = plugin.capabilities): ResolvedCapabilities {
  const declaration = withCapabilityAliases(given)
  const problems = capabilityDeclarationProblems(declaration)
  if (problems.length) throw new Error(`Plugin "${plugin.name}" has an invalid capabilities declaration:\n- ${problems.join('\n- ')}`)
  const resolved: ResolvedCapabilities = {}
  const entries = (declaration ?? {}) as Record<string, Record<string, unknown> | undefined>
  for (const name of capabilityNames()) {
    const entry = entries[name]
    if (!entry) continue
    const definition = capabilityDefinition(name)!
    const { need, ...rest } = entry
    const params = definition.params.parse(rest) as never
    resolved[name] = {
      need: need === 'optional' ? 'optional' : 'required',
      params: normalValue(params) as Record<string, unknown>,
      lines: normalLines(definition.lines(plugin, params))
    }
  }
  return resolved
}

/** What `derived` has that `declared` leaves out: capabilities, and lines of capabilities both have. */
export function capabilitiesBeyond(derived: ResolvedCapabilities, declared: ResolvedCapabilities | null | undefined): ResolvedCapabilities {
  const beyond: ResolvedCapabilities = {}
  for (const name of capabilityNames()) {
    const needed = derived[name]
    if (!needed) continue
    const have = declared?.[name]
    if (!have) {
      beyond[name] = { ...needed, lines: [...needed.lines] }
      continue
    }
    const known = new Set(have.lines)
    const lines = needed.lines.filter(line => !known.has(line))
    if (lines.length) beyond[name] = { ...needed, lines }
  }
  return beyond
}

/** True when there is any capability in the list. */
export const hasCapabilities = (capabilities: ResolvedCapabilities): boolean => capabilityNames().some(name => capabilities[name])

/** Capabilities in one line, for errors and logs: `http GET /hello (public); users route GET /mine`. */
export const describeCapabilities = (capabilities: ResolvedCapabilities): string =>
  capabilityNames().filter(name => capabilities[name]).map(name => capabilities[name]!.lines.length ? `${name} ${capabilities[name]!.lines.join(', ')}` : name).join('; ')

/** What a build needs added to the declaration, a sentence each: "its manifest needs the http capability for …: add capabilities.http". */
export function missingCapabilityMessages(missing: ResolvedCapabilities): string[] {
  return capabilityNames().filter(name => missing[name]).map((name) => {
    const lines = missing[name]!.lines
    return lines.length
      ? `its manifest needs the ${name} capability for ${lines.join(', ')}: add capabilities.${name}`
      : `its manifest needs the ${name} capability: add capabilities.${name}`
  })
}
