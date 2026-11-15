import type { ShadePlugin } from '../define.ts'
import type { PluginTrustLevel } from '../trust.ts'
import { isPlainObject } from '../user-roles.ts'
import { resolveCapabilities, capabilityDeclarationProblems } from './resolve.ts'
import { capabilityDefinition, capabilityNames, isCapabilityName } from './registry.ts'
import type { CapabilityEnvironment, CapabilitySkipReason, CapabilityName, CapabilityValidation, ResolvedCapabilities, ResolvedCapability } from './types.ts'
import { capabilityRefusal } from './updates.ts'

/** This instance as `validateCapabilities` sees it when nothing else is known: no orchestrator. */
export const DEFAULT_CAPABILITY_ENVIRONMENT: CapabilityEnvironment = { orchestrator: 'none' }

/** What `judgeCapability` decides for one capability: active, skipped (optional) or refused (required), and why. */
export type CapabilityVerdict
  = | { state: 'active' }
    | { state: 'skipped', reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[] }
    | { state: 'refused', reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[] }

/**
 * One capability against the plugin's trust and this instance (plugin platform design §3.5):
 * - a capability or parameter this SHADE doesn't know, or an optional one that cannot be: refused (`invalid`);
 * - its "allowed for" excludes the trust: refused when required, in one sentence (`capabilityRefusal`), else skipped
 *   (`trust`);
 * - its definition's `trustProblems` are not empty: refused with them when required, else skipped (`invalid`);
 * - this SHADE does not offer it yet: refused when required, else skipped (`unavailable`);
 * - otherwise active. Whether an admin left an optional one off is the instance's record (`plugin_capabilities`).
 * `plugin` names the plugin in the sentences.
 */
export function judgeCapability(name: string, entry: ResolvedCapability, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT, plugin = 'The plugin'): CapabilityVerdict {
  const definition = capabilityDefinition(name)
  if (!definition || !isCapabilityName(name)) return { state: 'refused', reason: 'invalid', sentences: [`${plugin} asks for "${name}", a capability this SHADE does not know`] }
  const parsed = definition.params.safeParse(entry.params)
  if (!parsed.success) {
    return { state: 'refused', reason: 'invalid', sentences: [`${plugin} declares the ${name} capability with parameters this SHADE does not know: ${parsed.error.issues.map(issue => issue.message).join('; ')}`] }
  }
  const optional = entry.need === 'optional'
  const mayBeOptional = typeof definition.canBeOptional === 'function' ? definition.canBeOptional(entry.lines) : definition.canBeOptional
  if (optional && !mayBeOptional) return { state: 'refused', reason: 'invalid', sentences: [`${plugin} declares the ${name} capability as optional, and it cannot be`] }
  const verdict = (reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[]): CapabilityVerdict =>
    optional ? { state: 'skipped', reason, sentences } : { state: 'refused', reason, sentences }
  if (definition.allowedFor !== 'both' && definition.allowedFor !== trust) {
    return verdict('trust', [capabilityRefusal(plugin, name, definition.allowedFor === 'trusted' ? 'trusted-only' : 'untrusted-only')])
  }
  const problems = definition.trustProblems?.(parsed.data as never, entry.lines, trust) ?? []
  if (problems.length) return verdict('invalid', problems.map(problem => `${plugin}: ${problem}`))
  if (!definition.available(env)) {
    if (name === 'sideContainer' && env.orchestrator === 'none') {
      const containers = (parsed.data as { containers?: Record<string, { image: string }> }).containers ?? {}
      return verdict('unavailable', [`${capabilityRefusal(plugin, name, 'run-by-hand')}: ${Object.values(containers).map(container => container.image).join(', ')}`])
    }
    return verdict('unavailable', [capabilityRefusal(plugin, name, 'unavailable')])
  }
  // Provider settings (§3.4): users needs user accounts on, as email needs email and payments payments set up.
  if (name === 'users' && env.usersOn === false) return verdict('unavailable', [capabilityRefusal(plugin, name, 'not-set-up')])
  return { state: 'active' }
}

/**
 * Checks a declaration against the plugin's trust and this instance, each capability as `judgeCapability` does: the
 * sentences that refuse it (any refuses the install), what is skipped and why, and what is active.
 */
export function validateCapabilities(resolved: ResolvedCapabilities, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT, plugin = 'The plugin'): CapabilityValidation {
  const result: CapabilityValidation = { refused: [], skipped: [], active: [] }
  for (const [name, entry] of Object.entries(resolved) as [CapabilityName, ResolvedCapability | undefined][]) {
    if (!entry) continue
    const verdict = judgeCapability(name, entry, trust, env, plugin)
    if (verdict.state === 'refused') result.refused.push(...verdict.sentences)
    else if (verdict.state === 'skipped') result.skipped.push({ name, reason: verdict.reason })
    else result.active.push(name)
  }
  return result
}

/**
 * The problems of a manifest's `capabilities` for a plugin of this trust, as `validatePlugin` reports them: its shape
 * (`capabilityDeclarationProblems`), what `validateCapabilities` refuses, and its data declarations (`dataProblems`).
 */
export function capabilityProblems(plugin: ShadePlugin, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT): string[] {
  if (plugin.capabilities === undefined) return []
  const shape = capabilityDeclarationProblems(plugin.capabilities)
  if (shape.length) return shape
  const resolved = resolveCapabilities(plugin)
  return [...validateCapabilities(resolved, trust, env, plugin.name).refused, ...dataProblems(plugin, resolved)]
}

/**
 * The data declarations' problems (§3.6): a capability that keeps something about a person names a retention kind,
 * every retention kind named is one of the plugin's own (`retention`), and one that keeps other personal data
 * (`personal: 'person'`) has a personal data source of the plugin's named after the capability (`personalData`).
 */
export function dataProblems(plugin: ShadePlugin, resolved: ResolvedCapabilities): string[] {
  // Feature parts the kernel can't import (decision 0004): read as whatever the manifest holds.
  const keys = (list: unknown) => new Set((Array.isArray(list) ? list : []).map((item: unknown) => (isPlainObject(item) ? item.key : undefined)))
  const kinds = keys('retention' in plugin ? plugin.retention : undefined)
  const sources = keys('personalData' in plugin ? plugin.personalData : undefined)
  const problems: string[] = []
  for (const name of capabilityNames()) {
    const entry = resolved[name]
    const data = entry ? capabilityDefinition(name)?.data?.(entry.params as never) : undefined
    if (!data) continue
    if (data.personal !== 'none' && !data.retention) problems.push(`capabilities.${name}.data keeps something about a person: name one of the plugin's own retention kinds`)
    if (data.retention && !kinds.has(data.retention)) problems.push(`capabilities.${name}.data.retention "${data.retention}" is not one of the plugin's own retention kinds`)
    if (data.personal === 'person' && !sources.has(name)) problems.push(`capabilities.${name}.data keeps personal data: the plugin's personalData needs a source named "${name}"`)
  }
  return problems
}
