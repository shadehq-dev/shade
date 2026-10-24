import type { DbOrTx } from '../../../kernel/db'
import { isCapabilityNeeded } from '../../../kernel/plugins/switch'

/*
 * The capability registry (decision 0010 point 2; was the services registry): the capabilities whose settings must be
 * set up before a plugin that needs them is switched on (email, payments, user accounts) in one shape. Each registers
 * here what the rest of SHADE asks of every one alike: whether it is set up, whether it is switched on, and which
 * others it needs. The plugin manager reads it to tell whether a plugin's capabilities are ready; a capability asks it
 * what still needs it before it may stop working.
 */

export interface CapabilityDefinition {
  /** `email`, `payments`, `user-accounts`: also its row in `capability_settings`. */
  name: string
  /** Its settings are complete: it can work. One without settings is always configured. */
  configured?: (db: DbOrTx) => Promise<boolean>
  /** Switched on. One without a switch is on when it is configured. */
  enabled?: (db: DbOrTx) => Promise<boolean>
  /** Capabilities that must be ready before it can be switched on, and that may not stop working while it is on. */
  dependsOn?: readonly string[]
}

export interface CapabilityStatus {
  configured: boolean
  enabled: boolean
  /** Configured and on: what it promises works. */
  ready: boolean
}

const capabilities = new Map<string, CapabilityDefinition>()

/** Adds a capability. Registering a name again replaces it (a module evaluated again in development). */
export function registerCapability(capability: CapabilityDefinition): void {
  capabilities.set(capability.name, capability)
}

export function listCapabilities(): CapabilityDefinition[] {
  return [...capabilities.values()]
}

/** A capability's status; an unknown name is neither configured nor on. */
export async function capabilityStatus(db: DbOrTx, name: string): Promise<CapabilityStatus> {
  const capability = capabilities.get(name)
  if (!capability) return { configured: false, enabled: false, ready: false }
  const configured = capability.configured ? await capability.configured(db) : true
  const enabled = capability.enabled ? await capability.enabled(db) : configured
  return { configured, enabled, ready: configured && enabled }
}

/** The names of the capabilities that are ready (for plugins that need some). */
export async function readyCapabilities(db: DbOrTx): Promise<Set<string>> {
  const statuses = await Promise.all(listCapabilities().map(async capability => [capability.name, await capabilityStatus(db, capability.name)] as const))
  return new Set(statuses.filter(([, status]) => status.ready).map(([name]) => name))
}

/** The capabilities `name` needs that are not ready, so it cannot be switched on yet. */
export async function missingDependencies(db: DbOrTx, name: string): Promise<string[]> {
  const missing: string[] = []
  for (const needed of capabilities.get(name)?.dependsOn ?? []) if (!(await capabilityStatus(db, needed)).ready) missing.push(needed)
  return missing
}

/**
 * What needs `name` to keep working right now: capabilities that depend on it and are switched on, and whether a
 * plugin that is on needs it. A capability that is about to stop working checks this first (decision 0010).
 */
export async function neededBy(db: DbOrTx, name: string): Promise<{ capabilities: string[], plugins: boolean }> {
  const dependants: string[] = []
  for (const capability of listCapabilities()) {
    if (capability.dependsOn?.includes(name) && (await capabilityStatus(db, capability.name)).enabled) dependants.push(capability.name)
  }
  return { capabilities: dependants, plugins: isCapabilityNeeded(name) }
}
