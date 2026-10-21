import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import type { CapabilityName } from '../../../kernel/plugins/capabilities'
import type { PluginCapabilityView } from '../shared/capabilities'

/*
 * Each plugin's capabilities on this instance (decision 0008): their states (`plugin_capabilities`), the optional
 * switch on the Plugins page, and the refusal of what a plugin doesn't have, at run time.
 *
 * Scaffold (plugin platform, Phase 3): the signatures only. Not exported from `@shadestack/core/services` until built.
 */

/** A plugin's capabilities with their states, for the Plugins page (`plugins.read`). */
export async function capabilityStates(ctx: ServiceContext, plugin: string): Promise<PluginCapabilityView[]> {
  void [ctx, plugin]
  // TODO(Dimitri): States table; asks again if wider; FORBIDDEN with the reason, counted per plugin (plugin platform
  // design §3.5).
  throw new Error('Not built yet: capabilityStates')
}

/**
 * Switches an optional capability on or off (`plugins.manage`, audited `plugins.capability`). Switching one on that
 * widens nothing compared with what was agreed asks nothing more; one that would widen is refused, so the consent is
 * shown again.
 */
export async function setOptionalCapability(ctx: ServiceContext, plugin: string, capability: CapabilityName, on: boolean): Promise<PluginCapabilityView> {
  void [ctx, plugin, capability, on]
  // TODO(Dimitri): States table; asks again if wider; FORBIDDEN with the reason, counted per plugin (plugin platform
  // design §3.5).
  throw new Error('Not built yet: setOptionalCapability')
}

/**
 * Refuses (FORBIDDEN) unless the plugin core made `ctx` for has `capability` active: "The readme-cards plugin does not
 * have the process capability (skipped: needs a trusted plugin)". Every provider behind a capability starts with it.
 */
export async function assertCapability(ctx: ServiceContext, capability: CapabilityName): Promise<void> {
  void [ctx, capability]
  // TODO(Dimitri): States table; asks again if wider; FORBIDDEN with the reason, counted per plugin (plugin platform
  // design §3.5: counted in `plugin_refusals`, recorded once per hour in the error log as `plugin:<name>`).
  throw new Error('Not built yet: assertCapability')
}

/** The bridge's check before each of an untrusted plugin's calls, as `need()` in `sandboxCall` (FORBIDDEN). */
export async function needCapability(db: DbOrTx, plugin: string, capability: CapabilityName): Promise<void> {
  void [db, plugin, capability]
  // TODO(Dimitri): States table; asks again if wider; FORBIDDEN with the reason, counted per plugin (plugin platform
  // design §2.6, §3.5).
  throw new Error('Not built yet: needCapability')
}
