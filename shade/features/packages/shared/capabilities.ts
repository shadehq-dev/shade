import * as z from 'zod'
import { CAPABILITY_NAMES, CapabilityDataSchema, type CapabilityData, type CapabilityName, type CapabilitySkipReason, type ModuleCapabilities } from '../../../kernel/modules/capabilities/index.ts'
import { OUTBOUND_LIMIT_DEFAULT } from '../../../kernel/outbound-errors.ts'

/*
 * The capabilities declaration as data (decision 0011): its schemas, what a package carries once resolved, the
 * states the Modules page shows and the consent's view model, and each capability's parameters, which the features
 * that give a capability use in its definition (`registerCapability`). Browser-safe.
 */

export const CapabilityNameSchema = z.enum(CAPABILITY_NAMES)
export const CapabilityNeedSchema = z.enum(['required', 'optional'])

/** `CapabilityData` (decision 0017): what a data-storing capability keeps. The kernel's, which kv's own definition uses too. */
export { CapabilityDataSchema }

/** The least a process's heap may be: SHADE's own server code takes about 30 MB of it. */
export const PROCESS_MIN_MEMORY_MB = 64
/** The most a process's heap may be. */
export const PROCESS_MAX_MEMORY_MB = 256

/**
 * `ProcessParams`, with the limits of the module platform design §3.1; `memoryMb` 64–256 (default 64), since a thread
 * needs about 30 MB for SHADE's own code before the module's (decided 23 October 2026).
 */
export const ProcessParamsSchema = z.strictObject({
  mode: z.enum(['singleton', 'per-instance']),
  memoryMb: z.number()
    .int('memoryMb must be a whole number of MB')
    .min(PROCESS_MIN_MEMORY_MB, `memoryMb must be at least ${PROCESS_MIN_MEMORY_MB} MB: a process's thread needs about 30 MB for SHADE's own code before the plugin's`)
    .max(PROCESS_MAX_MEMORY_MB, `memoryMb must be at most ${PROCESS_MAX_MEMORY_MB} MB`)
    .optional(),
  stopTimeoutMs: z.number().int().min(1000).max(30_000).optional(),
  maxRestarts: z.number().int().min(1).max(50).optional()
})

/**
 * The shape of the manifest's `capabilities`, and of a sandbox package's: known names only, each entry with its
 * `need`. Each capability's own parameters are checked by its definition (`CapabilityDefinition.params`, strict), where
 * the declaration is resolved (`resolveCapabilities`), so this checks the names and `need` only.
 */
export const ModuleCapabilitiesShape = z.partialRecord(CapabilityNameSchema, z.looseObject({ need: CapabilityNeedSchema.optional() }))

/** A short name of the module's own: a queue, a process, a stream. */
const ShortName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').max(40)
/** A setting of the module's own, by its name. */
const SettingName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, 'Use the setting\'s name')
/** A public host name, or `*.example.com` for its subdomains (trusted modules only: the network capability's `untrusted` limits). */
const HostPattern = z.string().max(253).regex(/^(?:\*\.)?(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/, 'Use a host name such as api.example.com')
  .refine(host => !/\.\d+$/.test(host) && !/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host), 'Use a public host name such as api.example.com, not an IP address or a local name')

/** A capability without parameters: `{}` (and `need`). */
export const NoCapabilityParams = z.strictObject({})

/**
 * One stream (decision 0014 point 13.1): a host with its protocol, `wss://stream.example.com` for a WebSocket or
 * `https://events.example.com` for a stream (`*.example.com` for any name under it), on the default port.
 */
const STREAM_SCHEME = /^(?:wss|https):\/\//
export const StreamPattern = z.string().max(260)
  .regex(STREAM_SCHEME, 'Start with wss:// or https://')
  .refine(entry => HostPattern.safeParse(entry.replace(STREAM_SCHEME, '')).success, 'Use a host name such as wss://stream.example.com')

/**
 * `network` (decision 0011 point 13): the hosts it calls over https, settings whose host is allowed at call time, and
 * the streams a process keeps open (decision 0002 point 9.5: what the `connections` capability was).
 */
export const NetworkParamsSchema = z.strictObject({
  hosts: z.array(HostPattern).max(50).optional(),
  fromSettings: z.array(SettingName).max(20).optional(),
  streams: z.array(StreamPattern).min(1).max(20).optional(),
  /** Calls a minute to each host; at most the default, which is also what none means (decision 0011 point 13). */
  callsPerMinute: z.number().int().min(1).max(OUTBOUND_LIMIT_DEFAULT).optional()
})

/** `process` (decision 0013 point 12): each process with its mode and limits. */
export const ProcessCapabilityParamsSchema = z.strictObject({ processes: z.record(ShortName, ProcessParamsSchema) })

// Their own features' (each gives the capability, review foundation 3); here too for the module manager's screens.
export { ChannelsParamsSchema } from '../../channels/shared/index.ts'
export { FilesParamsSchema } from '../../files/shared/index.ts'
export { NotifyParamsSchema } from '../../notify/shared/index.ts'
export { QueueParamsSchema } from '../../../modules/operations/queue/shared/index.ts'
export { WebhooksParamsSchema } from '../../webhooks/shared/index.ts'

/**
 * What a package carries (`ResolvedCapabilities`): per capability its need, its normalised parameters and its lines.
 */
export const ResolvedCapabilitiesSchema = z.partialRecord(CapabilityNameSchema, z.strictObject({
  need: CapabilityNeedSchema,
  params: z.record(z.string(), z.unknown()),
  lines: z.array(z.string().min(1).max(300)).max(500)
}))

/** A capability's state on an instance (a row of `module_capabilities`). */
export const CapabilityState = z.enum(['active', 'skipped'])
export type CapabilityState = z.infer<typeof CapabilityState>

/** One capability of one module as the Modules page shows it (`GET /api/packages/capabilities/:name`). */
export interface ModuleCapabilityView {
  name: CapabilityName
  need: 'required' | 'optional'
  state: CapabilityState
  reason: CapabilitySkipReason | null
  /** Skipped only because its settings are not set up here (accounts' accounts off): it becomes active once they are. */
  needsSetup: boolean
  /** What the consent showed: its lines. */
  lines: string[]
  /** Its parameters in words ("at most 10000 keys"). */
  words: string[]
  /** What it keeps (decision 0017), or null for a capability that keeps nothing. */
  data: CapabilityData | null
  /** When an admin last agreed to it or switched it, or null (installed before states were kept, or a development folder). */
  agreedAt: string | null
}

/** A module's capabilities on the Modules page. */
export interface ModuleCapabilitiesView {
  plugin: string
  trust: 'trusted' | 'untrusted'
  capabilities: ModuleCapabilityView[]
}

/** The capabilities with a second channel the consent describes apart, by the prefix of its lines. */
const CHANNELS: Partial<Record<CapabilityName, { prefix: string, key: string }>> = {
  realtime: { prefix: 'socket ', key: 'realtimeSockets' },
  network: { prefix: 'stream ', key: 'networkStreams' }
}

/**
 * The translation keys a capability is described with on the consent and the Modules page: one, or one per channel it
 * uses, since the channels are trusted differently: `realtime`'s updates and sockets (decision 0002 point 9.1, its
 * `socket …` lines), `network`'s calls and streams (point 9.5, its `stream …` lines). The first for the other lines
 * (or when it has no lines).
 */
export function capabilityDescriptionKeys(name: CapabilityName, lines: readonly string[]): string[] {
  const key = (word: string) => `packages.capabilities.describe.${word}`
  const channel = CHANNELS[name]
  if (!channel) return [key(name)]
  const own = lines.filter(line => line.startsWith(channel.prefix)).length
  return [...(own < lines.length || !lines.length ? [key(name)] : []), ...(own ? [key(channel.key)] : [])]
}

/** One capability on the consent screen (`ModuleConsentModal`, `ModulePackagesPanel`: both kinds of module). */
export interface CapabilityConsentItem {
  name: CapabilityName
  need: 'required' | 'optional'
  lines: string[]
  /** Its lines the installed version did not have (all of them for a new capability or install). */
  newLines: string[]
  /** Its parameters in words ("at most 10000 keys"). */
  words: string[]
  data: CapabilityData | null
  /** New since the installed version, or wider than what was agreed: asks again (`asksForMore`). */
  asksAgain: boolean
  /** What asks again, in words (`asksForMore`: "accounts: role host", "kv: maxKeys 10000 → 20000"). */
  more: string[]
  /** Refused before asking (its trust, not offered by this SHADE): the sentence why. Any refusal refuses the install. */
  refusal: string | null
  /** Skipped before asking (an optional one its trust or this SHADE doesn't allow), and why; it gets no switch. */
  skipped: Exclude<CapabilitySkipReason, 'admin'> | null
  /** For an optional one: whether it is on now (an update keeps what the admin chose; a new one starts off). */
  on: boolean
}

/** The consent's view model, generated from the declaration (module platform design §3.4). */
export interface CapabilityConsent {
  plugin: string
  version: string
  trust: 'trusted' | 'untrusted'
  capabilities: CapabilityConsentItem[]
  /** Every sentence that refuses the install; empty when it may be installed. */
  refused: string[]
  /** True when anything asks again (all of it on a new install). */
  asksForMore: boolean
}

/** What an install or update agrees to: every required capability and every new one, optional ones with a switch. */
export const AcceptedCapabilities = z.partialRecord(CapabilityNameSchema, z.strictObject({ on: z.boolean() }))
export type AcceptedCapabilities = z.infer<typeof AcceptedCapabilities>

/** `PUT /api/packages/capabilities/:name/:capability`: an optional capability switched on or off. */
export const SetOptionalCapabilityInput = z.strictObject({ on: z.boolean() })
export type SetOptionalCapabilityInput = z.infer<typeof SetOptionalCapabilityInput>

/** The declaration's type, for the parts of the admin that show it. */
export type { ModuleCapabilities }

/**
 * What an admin agrees to when installing a server package (decision 0011 point 12): the capabilities, each required one
 * and each new one named (optional ones `on` or off), and the actions its own actor may perform that the installed
 * version could not (`uses`, decision 0011 point 14, worded by `moduleUseText`).
 */
export const PackageConsentInput = z.strictObject({
  capabilities: AcceptedCapabilities.default({}),
  uses: z.array(z.string().min(1).max(200)).max(500).default([])
})
export type PackageConsentInput = z.input<typeof PackageConsentInput>

/**
 * Installing a server package (decision 0011): the admin agrees to trust it (`acceptTrusted`), with what the consent
 * screen listed (`accepted`). The service checks both, whoever calls it (review API 4).
 */
export const InstallModulePackageConsent = z.strictObject({
  acceptTrusted: z.custom<true>(value => value === true, { message: 'Agree to trust this plugin', params: { key: 'packages.errors.agreeTrust' } }),
  accepted: PackageConsentInput.optional()
})
export type InstallModulePackageConsent = z.input<typeof InstallModulePackageConsent>

/** How many server packages one upload installs at most, under one consent and one restart (batch UP2). */
export const MAX_PACKAGES_AT_ONCE = 5

/**
 * Installing several server packages at once (batch UP2): the admin agrees to trust them all (`acceptTrusted`), with
 * what the consent screen listed for each (`accepted`, by the package's place in `packages`). Each file is checked as
 * one installed alone is.
 */
export const InstallModulePackagesInput = z.strictObject({
  acceptTrusted: InstallModulePackageConsent.shape.acceptTrusted,
  packages: z.array(z.strictObject({ file: z.unknown(), accepted: PackageConsentInput.optional() })).min(1).max(MAX_PACKAGES_AT_ONCE)
})
export type InstallModulePackagesInput = z.input<typeof InstallModulePackagesInput>

/** Switching a module to the version it kept (batch UP2): what the consent screen listed, only when its states can't be restored as they were. */
export const SwitchKeptPackageInput = z.strictObject({ accepted: PackageConsentInput.optional() })
export type SwitchKeptPackageInput = z.input<typeof SwitchKeptPackageInput>

/** True for a data declaration (decision 0017), as a capability's `data` parameter holds it. */
export function isCapabilityData(value: unknown): value is CapabilityData {
  return CapabilityDataSchema.safeParse(value).success
}
