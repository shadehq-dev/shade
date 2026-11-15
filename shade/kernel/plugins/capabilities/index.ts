/*
 * One `capabilities` declaration (decision 0008): what a plugin may do, each capability required or optional, with
 * its parameters, and for each one whether untrusted plugins, trusted plugins or both may have it. Each feature
 * registers the definition of the capabilities it gives (`registerCapability`), so the list grows with the features.
 *
 * - The manifest (or a sandbox package) declares it; `resolveCapabilities` parses each entry with its definition and
 *   gives it its lines, what the consent shows. `shade-plugin build` writes the result into a server package, where
 *   the signature covers it.
 * - `derivedCapabilities` says what the manifest's parts need (routes, schedules, the feature parts' own lines); the
 *   build refuses a manifest that needs more than it declares, and the API leaves out a package whose code does more
 *   than its signed declaration (`capabilitiesBeyond`).
 * - `validateCapabilities` checks a declaration against the plugin's trust and this SHADE: refused, skipped, active.
 * Browser-safe: no server imports; the definitions' schemas come from the features that register them.
 */

export { CAPABILITY_ALIASES, CAPABILITY_NAMES, CapabilityDataSchema, withCapabilityAliases, type CapabilityAllowedFor, type CapabilityData, type CapabilityDefinition, type CapabilityEntry, type CapabilityEnvironment, type CapabilityName, type CapabilityNeed, type CapabilityOrchestrator, type CapabilityRefusalReason, type CapabilitySkipReason, type CapabilityValidation, type PluginCapabilities, type ProcessParams, type QueueParams, type ResolvedCapabilities, type ResolvedCapability, type SideContainerParams } from './types.ts'
export { capabilityDefinition, capabilityNames, grewBy, registerCapability } from './registry.ts'
export { derivedCapabilities, derivedLinesOf, linesWith, routeLine, scheduleLine } from './lines.ts'
export { capabilitiesBeyond, capabilityDeclarationProblems, describeCapabilities, hasCapabilities, missingCapabilityMessages, resolveCapabilities } from './resolve.ts'
export { DEFAULT_CAPABILITY_ENVIRONMENT, capabilityProblems, dataProblems, judgeCapability, validateCapabilities, type CapabilityVerdict } from './judge.ts'
export { asksForMore, capabilityRefusal, connectionRefusal, networkRefusal, settingsOfCapabilities, widerCapabilityData, type NetworkRefusalReason } from './updates.ts'
export { capabilityWords, pluginOf, requireCapability, requirePluginCapability, setCapabilityCheck, type CapabilityCheck } from './run-time.ts'
