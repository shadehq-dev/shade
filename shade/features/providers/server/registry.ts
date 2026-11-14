import type { ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../kernel/db/index.ts'
import { isCapabilityNeeded } from '../../../kernel/plugins/switch.ts'
import { createRegistry } from '../../../kernel/registry.ts'

/*
 * The provider registry (decision 0010 point 2; was the services registry, then the capability registry): the providers whose settings must be
 * set up before a plugin that needs them is switched on (email, payments, user accounts) in one shape. Each registers
 * here what the rest of SHADE asks of every one alike: whether it is set up, whether it is switched on, and which
 * others it needs. The plugin manager reads it to tell whether a plugin's capabilities are ready; a provider asks it
 * what still needs it before it may stop working.
 *
 * Checks and switches are serialised (decision 0010: a provider cannot stop working while something that is on needs
 * it): every switch of a provider, every save that can leave one unusable and every plugin switch takes
 * `withProviderLock` in its transaction, then checks (`missingDependencies`, `neededBy`) and writes in that same
 * transaction. Two admins switching user accounts on and unconfiguring email at once then cannot both pass.
 */

export interface ProviderSetup {
  /** `email`, `payments`, `user-accounts`: also its row in `provider_settings`. */
  name: string
  /** Its settings are complete: it can work. One without settings is always configured. */
  configured?: (db: DbOrTx) => Promise<boolean>
  /** Switched on. One without a switch is on when it is configured. */
  enabled?: (db: DbOrTx) => Promise<boolean>
  /** Providers that must be ready before it can be switched on, and that may not stop working while it is on. */
  dependsOn?: readonly string[]
  /**
   * Saves settings as a content export holds them (decision 0003 point 11.12), through the provider's own update
   * service and its rules, its secrets left as they are. Without it, the import leaves the provider's settings alone.
   */
  importSettings?: (ctx: ServiceContext, settings: Record<string, unknown>) => Promise<unknown>
}

export interface ProviderStatus {
  configured: boolean
  enabled: boolean
  /** Configured and on: what it promises works. */
  ready: boolean
}

/** Registering a name again replaces it (a module evaluated again in development). */
const providers = createRegistry<ProviderSetup>('provider', 'replace')

/** Adds a provider. */
export function registerProviderSetup(provider: ProviderSetup): void {
  providers.register(provider.name, provider)
}

export function listProviders(): ProviderSetup[] {
  return providers.values()
}

/** The lock every provider switch and every plugin switch takes in its transaction before it checks and writes. */
export async function withProviderLock(tx: DbOrTx): Promise<void> {
  await advisoryLock(tx, 'providers')
}

/** The plugins that are on, read from Postgres (the plugin manager's `plugins` table); unset, the switch in memory. */
let pluginsOn: ((db: DbOrTx) => Promise<Iterable<string>>) | null = null

/**
 * The plugin manager says how to read which plugins are on, so `neededBy` sees a plugin switched on in a transaction
 * that committed, under the provider lock, before this container's switch heard of it.
 */
export function readPluginsOnWith(read: ((db: DbOrTx) => Promise<Iterable<string>>) | null): void {
  pluginsOn = read
}

/** A provider's status; an unknown name is neither configured nor on. */
export async function providerStatus(db: DbOrTx, name: string): Promise<ProviderStatus> {
  const provider = providers.get(name)
  if (!provider) return { configured: false, enabled: false, ready: false }
  const configured = provider.configured ? await provider.configured(db) : true
  const enabled = provider.enabled ? await provider.enabled(db) : configured
  return { configured, enabled, ready: configured && enabled }
}

/** The names of the providers that are ready (for plugins that need some). */
export async function readyProviders(db: DbOrTx): Promise<Set<string>> {
  const statuses = await Promise.all(listProviders().map(async provider => [provider.name, await providerStatus(db, provider.name)] as const))
  return new Set(statuses.filter(([, status]) => status.ready).map(([name]) => name))
}

/** The providers `name` needs that are not ready, so it cannot be switched on yet. */
export async function missingDependencies(db: DbOrTx, name: string): Promise<string[]> {
  const missing: string[] = []
  for (const needed of providers.get(name)?.dependsOn ?? []) if (!(await providerStatus(db, needed)).ready) missing.push(needed)
  return missing
}

/**
 * What needs `name` to keep working right now: providers that depend on it and are switched on, and whether a
 * plugin that is on (in Postgres, as `db` sees it) needs it. A provider that is about to stop working checks this
 * first (decision 0010), under `withProviderLock`.
 */
export async function neededBy(db: DbOrTx, name: string): Promise<{ providers: string[], plugins: boolean }> {
  const dependants: string[] = []
  for (const provider of listProviders()) {
    if (provider.dependsOn?.includes(name) && (await providerStatus(db, provider.name)).enabled) dependants.push(provider.name)
  }
  return { providers: dependants, plugins: isCapabilityNeeded(name, pluginsOn ? new Set(await pluginsOn(db)) : undefined) }
}
