import type { OutboundRefusalReason } from '../../outbound.ts'
import { capabilityDefinition, capabilityNames } from './registry.ts'
import type { CapabilityData, CapabilityName, CapabilityNeed, CapabilityRefusalReason, PluginCapabilities, ResolvedCapabilities } from './types.ts'

/**
 * What an update asks for beyond what was agreed to (decision 0008 point 2), as `<capability>: <what>`; empty when it
 * asks nothing again: a new capability, a new line (route, host, schedule, role, ability, table…), an optional one made
 * required, and what the definition calls wider (more memory, a higher quota). Taking something away asks nothing, and
 * neither does the entry for information (`adminPlaces`).
 */
export function asksForMore(prev: ResolvedCapabilities, next: ResolvedCapabilities): string[] {
  const more: string[] = []
  for (const name of capabilityNames()) {
    const after = next[name]
    if (!after || name === 'adminPlaces') continue
    const before = prev[name]
    if (!before) {
      more.push(`${name}: new`)
      continue
    }
    const known = new Set(before.lines)
    for (const line of after.lines) if (!known.has(line)) more.push(`${name}: ${line}`)
    if (before.need === 'optional' && after.need === 'required') more.push(`${name}: now required`)
    for (const wider of capabilityDefinition(name)?.wider?.(before.params as never, after.params as never) ?? []) more.push(`${name}: ${wider}`)
  }
  return more
}

/**
 * What is wider in a data declaration (§3.4): keeping something about a person where nothing was kept, other personal
 * data where only users' rows were, or another retention kind. Each data-keeping capability's `wider` adds it.
 */
export function widerCapabilityData(prev: CapabilityData | undefined, next: CapabilityData | undefined): string[] {
  if (!prev || !next) return []
  const more: string[] = []
  if (prev.personal === 'none' && next.personal !== 'none') more.push(`keeps data about a person (${next.personal})`)
  if (prev.personal === 'user' && next.personal === 'person') more.push('keeps other personal data')
  if (next.retention !== prev.retention) more.push(`kept under the retention kind ${next.retention ?? 'none'}`)
  return more
}

/** The plain sentence that refuses (or explains skipping) a capability, in English (§3.5). */
export function capabilityRefusal(plugin: string, capability: CapabilityName, why: CapabilityRefusalReason): string {
  switch (why) {
    case 'trusted-only': return `${plugin} requires the ${capability} capability, which needs a trusted plugin`
    case 'untrusted-only': return `${plugin} requires the ${capability} capability, which only untrusted plugins have`
    case 'unavailable': return `${plugin} requires ${capability}, which this SHADE does not offer yet`
    case 'run-by-hand': return `${plugin} requires ${capability}, which this SHADE does not offer yet: run its container by hand`
    case 'not-set-up': return `${plugin} requires the ${capability} capability, which needs setting up first: switch user accounts on`
  }
}

/** Why the `network` capability doesn't cover a call: the kernel's own refusal reasons (`kernel/outbound.ts`). */
export type NetworkRefusalReason = OutboundRefusalReason

const NETWORK_WHY: Record<NetworkRefusalReason, string> = {
  address: 'not an address it may call',
  scheme: 'https only',
  port: 'only the default port of a declared host',
  host: 'not a declared host',
  internal: 'it points into the server\'s own network',
  redirects: 'more than 5 redirects, or one it may not follow'
}

/**
 * The plain sentence that refuses one outgoing call, the run-time refusal's words with the address (scheme and host
 * only): "The website plugin does not have the network capability for https://evil.example (not a declared host)".
 */
export function networkRefusal(plugin: string, target: string, why: NetworkRefusalReason): string {
  return `The ${plugin} plugin does not have the network capability for ${target} (${NETWORK_WHY[why]})`
}

const CONNECTION_WHY: Record<NetworkRefusalReason, string> = {
  ...NETWORK_WHY,
  scheme: 'wss or https only',
  host: 'not a declared host with that protocol',
  redirects: 'a connection never follows a redirect'
}

/** The plain sentence that refuses one connection (decision 0010 point 28): the address's scheme and host only. */
export function connectionRefusal(plugin: string, target: string, why: NetworkRefusalReason): string {
  return `The ${plugin} plugin does not have the connections capability for ${target} (${CONNECTION_WHY[why]})`
}

/**
 * The provider settings a declaration needs (decision 0008 point 1): those of its required capabilities (each
 * definition's `settings`), and of optional ones only while they are active.
 */
export function settingsOfCapabilities(capabilities: PluginCapabilities | ResolvedCapabilities | undefined, active: readonly string[] = []): string[] {
  if (!capabilities) return []
  return capabilityNames().flatMap((name) => {
    const entry = (capabilities as Readonly<Record<string, { need?: CapabilityNeed } | undefined>>)[name]
    const settings = capabilityDefinition(name)?.settings
    return entry && settings && (entry.need !== 'optional' || active.includes(name)) ? [settings] : []
  })
}
