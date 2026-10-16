import type { DbOrTx } from '../../../platform/db'
import { isServiceNeeded } from '../../../platform/plugins/switch'

/*
 * The foundation services (decision 0012) in one shape (cleanup step 5): email, payments, visitor accounts,
 * analytics. Each registers here what the rest of SHADE asks of every service alike: whether it is set up, whether it
 * is switched on, and which other services it needs. The plugin manager reads it to tell whether a plugin's services
 * are ready; a service asks it what still needs it before it may stop working.
 */

export interface ServiceDefinition {
  /** `email`, `payments`, `visitor-accounts`, `analytics`: also its row in `service_settings`. */
  name: string
  /** Its settings are complete: it can work. Services without settings are always configured. */
  configured?: (db: DbOrTx) => Promise<boolean>
  /** Switched on. Services without a switch are on when they are configured. */
  enabled?: (db: DbOrTx) => Promise<boolean>
  /** Services that must be ready before it can be switched on, and that may not stop working while it is on. */
  dependsOn?: readonly string[]
}

export interface ServiceStatus {
  configured: boolean
  enabled: boolean
  /** Configured and on: what it promises works. */
  ready: boolean
}

const services = new Map<string, ServiceDefinition>()

/** Adds a service. Registering a name again replaces it (a module evaluated again in development). */
export function registerService(service: ServiceDefinition): void {
  services.set(service.name, service)
}

export function listServices(): ServiceDefinition[] {
  return [...services.values()]
}

/** A service's status; an unknown name is neither configured nor on. */
export async function serviceStatus(db: DbOrTx, name: string): Promise<ServiceStatus> {
  const service = services.get(name)
  if (!service) return { configured: false, enabled: false, ready: false }
  const configured = service.configured ? await service.configured(db) : true
  const enabled = service.enabled ? await service.enabled(db) : configured
  return { configured, enabled, ready: configured && enabled }
}

/** The names of the services that are ready (for plugins that need some). */
export async function readyServices(db: DbOrTx): Promise<Set<string>> {
  const statuses = await Promise.all(listServices().map(async service => [service.name, await serviceStatus(db, service.name)] as const))
  return new Set(statuses.filter(([, status]) => status.ready).map(([name]) => name))
}

/** The services `name` needs that are not ready, so it cannot be switched on yet. */
export async function missingDependencies(db: DbOrTx, name: string): Promise<string[]> {
  const missing: string[] = []
  for (const needed of services.get(name)?.dependsOn ?? []) if (!(await serviceStatus(db, needed)).ready) missing.push(needed)
  return missing
}

/**
 * What needs `name` to keep working right now: services that depend on it and are switched on, and whether a plugin
 * that is on needs it. A service that is about to stop working checks this first (decision 0012).
 */
export async function neededBy(db: DbOrTx, name: string): Promise<{ services: string[], plugins: boolean }> {
  const dependants: string[] = []
  for (const service of listServices()) {
    if (service.dependsOn?.includes(name) && (await serviceStatus(db, service.name)).enabled) dependants.push(service.name)
  }
  return { services: dependants, plugins: isServiceNeeded(name) }
}
