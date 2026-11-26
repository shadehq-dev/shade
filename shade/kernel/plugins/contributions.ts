import * as z from 'zod'
import type { ShadePlugin } from './define.ts'

/*
 * Contributions (decision 0012, the plugins' starter components): a plugin hands data to another plugin by name,
 * without requiring it and without core knowing what the data is. The giver declares
 * `contributes: { <plugin>: { <key>: data } }` (plain JSON, trusted and untrusted plugins alike); the receiver declares
 * `accepts: { <key>: schema }` (trusted plugins only) and reads what it is given with `pluginContributions`. A
 * contribution counts only while both plugins are installed and on: nothing happens when the receiver isn't there, so a
 * client who uses the shop without website editing installs the shop alone. Each contribution is checked against the
 * receiver's schema when it is read, never at start: a receiver changing what it accepts leaves out what no longer fits
 * (`contributionIssues` says why) instead of keeping SHADE from starting.
 */

/** The most JSON one plugin contributes, to every receiver together: 256 KB. */
export const MAX_CONTRIBUTION_BYTES = 262_144

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const KEY = /^[a-z][A-Za-z0-9]{0,63}$/

/** A contribution as a receiver reads it: who gave it, and the data its schema parsed. */
export interface PluginContribution<T = unknown> {
  plugin: string
  value: T
}

/** A contribution left out: who gave it, and why it doesn't fit. */
export interface ContributionIssue {
  plugin: string
  key: string
  problem: string
}

/** Whether `value` is plain JSON. */
function isJson(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth > 64 || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.every(item => isJson(item, depth + 1))
  return Object.getPrototypeOf(value) === Object.prototype && Object.entries(value).every(([key, item]) => key !== '__proto__' && isJson(item, depth + 1))
}

/** What is wrong with a manifest's `contributes` and `accepts`, on their own (`validatePlugin`). */
export function contributionShapeProblems(plugin: Pick<ShadePlugin, 'name' | 'contributes' | 'accepts' | 'sandbox'>): string[] {
  const problems: string[] = []
  const { contributes, accepts } = plugin
  if (contributes !== undefined) {
    if (!contributes || typeof contributes !== 'object' || Array.isArray(contributes)) problems.push('contributes must be { <plugin>: { <key>: data } }')
    else {
      for (const [receiver, given] of Object.entries(contributes)) {
        if (!NAME.test(receiver)) problems.push(`contributes names "${receiver}", which is not a plugin name`)
        else if (receiver === plugin.name) problems.push('a plugin contributes to other plugins, not to itself')
        if (!given || typeof given !== 'object' || Array.isArray(given)) {
          problems.push(`contributes.${receiver} must be { <key>: data }`)
          continue
        }
        for (const [key, value] of Object.entries(given)) {
          if (!KEY.test(key)) problems.push(`contributes.${receiver} has a key "${key}" (a name such as starters)`)
          if (!isJson(value)) problems.push(`contributes.${receiver}.${key} must be plain JSON`)
        }
      }
      if (problems.length === 0 && JSON.stringify(contributes).length > MAX_CONTRIBUTION_BYTES) problems.push(`contributes holds more than ${MAX_CONTRIBUTION_BYTES / 1024} KB`)
    }
  }
  if (accepts !== undefined) {
    if (plugin.sandbox) problems.push('only trusted plugins accept contributions')
    else if (!accepts || typeof accepts !== 'object' || Array.isArray(accepts)) problems.push('accepts must be { <key>: schema }')
    else {
      for (const [key, schema] of Object.entries(accepts)) {
        if (!KEY.test(key)) problems.push(`accepts has a key "${key}" (a name such as starters)`)
        if (!(schema instanceof z.ZodType)) problems.push(`accepts.${key} must be a zod schema`)
      }
    }
  }
  return problems
}

/**
 * What the plugins in `plugins` contribute to `receiver` under `key`, each parsed by the receiver's schema, in the
 * plugins' order; and what was left out, with why. Only plugins in `plugins` count: the caller passes those installed
 * and on.
 */
export function contributionsAmong(plugins: readonly ShadePlugin[], receiver: string, key: string): { contributions: PluginContribution[], issues: ContributionIssue[] } {
  const contributions: PluginContribution[] = []
  const issues: ContributionIssue[] = []
  const target = plugins.find(plugin => plugin.name === receiver)
  const schema = target?.accepts && Object.hasOwn(target.accepts, key) ? target.accepts[key] : undefined
  if (!target || !schema) return { contributions, issues }
  for (const plugin of plugins) {
    const given = plugin.contributes && Object.hasOwn(plugin.contributes, receiver) ? plugin.contributes[receiver] : undefined
    if (!given || !Object.hasOwn(given, key)) continue
    const parsed = schema.safeParse(given[key])
    if (parsed.success) contributions.push({ plugin: plugin.name, value: parsed.data })
    else issues.push({ plugin: plugin.name, key, problem: parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || key}: ${issue.message}`).join('; ') })
  }
  return { contributions, issues }
}
