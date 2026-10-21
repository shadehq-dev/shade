import * as z from 'zod'
import { CAPABILITY_NAMES, type CapabilityName, type CapabilitySkipReason, type PluginCapabilities } from '../../../kernel/plugins/capabilities'

/*
 * The capabilities declaration as data (decision 0008): its schemas, what a package carries once resolved, the
 * states the Plugins page shows and the consent's view model. Browser-safe.
 *
 * Scaffold (plugin platform, Phase 3): nothing parses with these yet; the install and the Plugins page still use the
 * signed `abilities` and the sandbox package's three capabilities.
 */

export const CapabilityNameSchema = z.enum(CAPABILITY_NAMES)
export const CapabilityNeedSchema = z.enum(['required', 'optional'])

/** `CapabilityData` (decision 0018): what a data-storing capability keeps. */
export const CapabilityDataSchema = z.strictObject({
  purpose: z.string().min(1).max(200),
  personal: z.enum(['none', 'user', 'person']),
  retention: z.string().min(1).max(100).optional()
})

/** `ProcessParams`, with the limits of the plugin platform design §3.1. */
export const ProcessParamsSchema = z.strictObject({
  mode: z.enum(['singleton', 'per-instance']),
  memoryMb: z.number().int().min(16).max(256).optional(),
  stopTimeoutMs: z.number().int().min(1000).max(30_000).optional(),
  maxRestarts: z.number().int().min(1).max(50).optional()
})

/**
 * The shape of the manifest's `capabilities`: each entry strict, with its `need`. Each capability's own parameters are
 * checked by its definition (`CapabilityDefinition.params`), so this checks the names and `need` only.
 * TODO(Dimitri): build each entry's schema from the registered definitions (plugin platform design §3.1, §3.5).
 */
export const PluginCapabilitiesShape = z.partialRecord(CapabilityNameSchema, z.looseObject({ need: CapabilityNeedSchema.optional() }))

/** What a package carries (`ResolvedCapabilities`): per capability its need, its normalised parameters and its lines. */
export const ResolvedCapabilitiesSchema = z.partialRecord(CapabilityNameSchema, z.strictObject({
  need: CapabilityNeedSchema,
  params: z.record(z.string(), z.unknown()),
  lines: z.array(z.string().min(1).max(300)).max(500)
}))

/** Why a capability is skipped (`plugin_capabilities.reason`). */
export const CapabilitySkipReasonSchema = z.enum(['admin', 'trust', 'unavailable', 'invalid'] satisfies CapabilitySkipReason[])

/** A capability's state on an instance (a row of `plugin_capabilities`). */
export const CapabilityState = z.enum(['active', 'skipped'])
export type CapabilityState = z.infer<typeof CapabilityState>

/** One capability of one plugin as the Plugins page shows it (`GET /api/plugins/:name/capabilities`). */
export interface PluginCapabilityView {
  name: CapabilityName
  need: 'required' | 'optional'
  state: CapabilityState
  reason: CapabilitySkipReason | null
  /** What the consent showed: its lines and its parameters in words. */
  lines: string[]
  /** The data declaration in words ("Keeps: presence status; nothing about a person"), or null. */
  data: string | null
  agreedAt: string | null
}

/** One capability on the consent screen (`PluginConsentModal`, both kinds of plugin). */
export interface CapabilityConsentItem {
  name: CapabilityName
  need: 'required' | 'optional'
  lines: string[]
  data: string | null
  /** New since the installed version, or wider than what was agreed: asks again. */
  asksAgain: boolean
  /** Refused or skipped before asking (trust, not offered by this SHADE), with the sentence why. */
  refusal: string | null
}

/** The consent's view model, generated from the declaration (plugin platform design §3.4). */
export interface CapabilityConsent {
  plugin: string
  version: string
  trust: 'trusted' | 'untrusted'
  capabilities: CapabilityConsentItem[]
}

/** What an install or update agrees to: every required capability and every new one, optional ones with a switch. */
export const AcceptedCapabilities = z.partialRecord(CapabilityNameSchema, z.strictObject({ on: z.boolean() }))
export type AcceptedCapabilities = z.infer<typeof AcceptedCapabilities>

/** `PATCH /api/plugins/:name/capabilities/:capability`: an optional capability switched on or off. */
export const SetOptionalCapabilityInput = z.strictObject({ on: z.boolean() })
export type SetOptionalCapabilityInput = z.infer<typeof SetOptionalCapabilityInput>

/** The declaration's type, for the parts of the admin that show it. */
export type { PluginCapabilities }
