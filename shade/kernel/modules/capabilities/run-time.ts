import { moduleOfContext, type ServiceContext } from '../../context.ts'
import { assertPartOn } from '../../module-switch.ts'
import { capabilityDefinition } from './registry.ts'
import type { CapabilityName } from './types.ts'

/**
 * How a capability is checked at run time for the module a context was made for; the module manager sets it. It
 * refuses (FORBIDDEN) a module that does not have the capability active, and otherwise gives the parameters the module
 * declared for it (normalised, as resolved), or null for core's own contexts.
 */
type CapabilityCheck = (ctx: ServiceContext, capability: CapabilityName) => Promise<Record<string, unknown> | null>

let capabilityCheck: CapabilityCheck | null = null

/**
 * Sets the run-time check (the module manager's `activeCapabilityParams`, which reads each module's states and
 * declaration). The providers behind a capability don't need the module manager, so they call
 * `requireCapability` here.
 */
export function setCapabilityCheck(check: CapabilityCheck | null): void {
  capabilityCheck = check
}

/**
 * Refuses (FORBIDDEN) a module's context the capability it does not have (decision 0011): every provider behind a
 * capability starts with it (email, payments, kv). Resolves to the parameters the module declared for it, which a
 * provider with quotas reads them from (kv's `maxKeys`), or null for core's own contexts. Deny by default: without the
 * module manager's check (`setCapabilityCheck`, at import of `modules/packages/packages/server/capabilities`), a module's
 * context is refused, never let through; core's own contexts pass (scripts).
 */
export async function requireCapability(ctx: ServiceContext, capability: CapabilityName): Promise<Record<string, unknown> | null> {
  // The module of the part behind the capability may be switched off (decision 0003 point 20.5): nothing of it answers a module.
  const feature = capabilityDefinition(capability)?.feature
  if (feature) assertPartOn(feature)
  if (capabilityCheck) return capabilityCheck(ctx, capability)
  if (moduleOfContext(ctx)) throw new Error(`No capability check is installed, so the ${capability} capability can't be checked: load the packages module's capabilities (shade/exports/core)`)
  return null
}

/**
 * The module core made `ctx` for (`moduleOfContext`), or `refusal`'s error for core's own contexts and any other: what
 * every service that is a module's own starts with (kv, files, notify, live, webhooks, payments). The refusal
 * is the caller's own words (a FORBIDDEN error saying whose the service is), which the admin translates.
 */
export function installedModuleOf(ctx: ServiceContext, refusal: () => Error): string {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw refusal()
  return plugin
}

/** `installedModuleOf`, then `requireCapability`: the module, and the parameters it declared for `capability`. */
export async function requireModuleCapability(ctx: ServiceContext, capability: CapabilityName, refusal: () => Error): Promise<{ plugin: string, params: Record<string, unknown> | null }> {
  const plugin = installedModuleOf(ctx, refusal)
  return { plugin, params: await requireCapability(ctx, capability) }
}

/** A capability's parameters in words (`CapabilityDefinition.words`), or none when they don't parse. */
export function capabilityWords(name: string, params: Record<string, unknown>): string[] {
  const definition = capabilityDefinition(name)
  const parsed = definition?.params.safeParse(params)
  return definition?.words && parsed?.success ? definition.words(parsed.data as never) : []
}
