import { createRegistry } from '../../registry.ts'
import { CAPABILITY_NAMES, type CapabilityDefinition, type CapabilityName } from './types.ts'

const definitions = createRegistry<CapabilityDefinition<never>>('capability')

/**
 * Adds a capability's definition to the registry. Each feature registers the capabilities it gives, from its
 * `manifest.ts`; registering a name again replaces it (a module evaluated again in development).
 */
export function registerCapability<P>(definition: CapabilityDefinition<P>): void {
  // Kept: TypeScript has no existential type, so definitions with different settings types share one registry type.
  definitions.register(definition.name, definition as unknown as CapabilityDefinition<never>)
}

/**
 * Every capability, in the consent's order: core's (`CAPABILITY_NAMES`), then any a feature registers beyond them
 * (it adds its name to `ModuleCapabilities` where it lives, as manifest parts extend `ShadeModule`).
 */
export function capabilityNames(): CapabilityName[] {
  return [...CAPABILITY_NAMES, ...definitions.names().filter(name => !(CAPABILITY_NAMES as readonly string[]).includes(name)) as CapabilityName[]]
}

/** A number that grew, in words, for a definition's `wider`: `maxKeys 10000 → 20000`. */
export const grewBy = (label: string, prev: number | undefined, next: number | undefined, fallback: number): string[] =>
  (next ?? fallback) > (prev ?? fallback) ? [`${label} ${prev ?? fallback} → ${next ?? fallback}`] : []

/** One capability's definition, or undefined when this SHADE does not know it. */
export function capabilityDefinition(name: string): CapabilityDefinition | undefined {
  // Kept: the registry's one type for every definition (see `registerCapability`); callers pass settings of unknown shape.
  return definitions.get(name) as unknown as CapabilityDefinition | undefined
}

export const isCapabilityName = (name: string): name is CapabilityName => (CAPABILITY_NAMES as readonly string[]).includes(name) || definitions.has(name)
