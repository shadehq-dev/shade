import * as z from 'zod'
import { CAPABILITY_NAMES, CapabilityDataSchema, withCapabilityAliases, type CapabilityData, type CapabilityName, type CapabilitySkipReason, type PluginCapabilities } from '../../../kernel/plugins/capabilities/index.ts'

/*
 * The capabilities declaration as data (decision 0008): its schemas, what a package carries once resolved, the
 * states the Plugins page shows and the consent's view model, and each capability's parameters, which the features
 * that give a capability use in its definition (`registerCapability`). Browser-safe.
 */

export const CapabilityNameSchema = z.enum(CAPABILITY_NAMES)
export const CapabilityNeedSchema = z.enum(['required', 'optional'])

/** `CapabilityData` (decision 0018): what a data-storing capability keeps. The kernel's, which kv's own definition uses too. */
export { CapabilityDataSchema }

/** The least a process's heap may be: SHADE's own server code takes about 30 MB of it. */
export const PROCESS_MIN_MEMORY_MB = 64
/** The most a process's heap may be. */
export const PROCESS_MAX_MEMORY_MB = 256

/**
 * `ProcessParams`, with the limits of the plugin platform design §3.1; `memoryMb` 64–256 (default 64), since a thread
 * needs about 30 MB for SHADE's own code before the plugin's (decided 23 October 2026).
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
/** A declaration's shape, with an earlier capability name read as the current one (`CAPABILITY_ALIASES`): a signed sandbox package keeps working. */
export const PluginCapabilitiesShape = z.preprocess(withCapabilityAliases, z.partialRecord(CapabilityNameSchema, z.looseObject({ need: CapabilityNeedSchema.optional() })))

/** A short name of the plugin's own: a queue, a process, a stream, a side container. */
const ShortName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').max(40)
/** A setting of the plugin's own, by its name. */
const SettingName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, 'Use the setting\'s name')
/** A public host name, or `*.example.com` for its subdomains (trusted plugins only: `trustProblems`). */
const HostPattern = z.string().max(253).regex(/^(?:\*\.)?(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/, 'Use a host name such as api.example.com')
  .refine(host => !/\.\d+$/.test(host) && !/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host), 'Use a public host name such as api.example.com, not an IP address or a local name')

/** A capability without parameters: `{}` (and `need`). */
export const NoCapabilityParams = z.strictObject({})

/** `network` (decision 0008 point 3): the hosts it calls over https, and settings whose host is allowed at call time. */
export const NetworkParamsSchema = z.strictObject({
  hosts: z.array(HostPattern).max(50),
  fromSettings: z.array(SettingName).max(20).optional()
})

/**
 * `connections` (decision 0010 point 28.1): each host with its protocol, `wss://stream.example.com` for a WebSocket or
 * `https://events.example.com` for a stream (`*.example.com` for any name under it), on the default port.
 */
const CONNECTION_SCHEME = /^(?:wss|https):\/\//
export const ConnectionsParamsSchema = z.strictObject({
  hosts: z.array(z.string().max(260)
    .regex(CONNECTION_SCHEME, 'Start with wss:// or https://')
    .refine(entry => HostPattern.safeParse(entry.replace(CONNECTION_SCHEME, '')).success, 'Use a host name such as wss://stream.example.com')).min(1).max(20)
})

/** `process` (decision 0010 point 16): each process with its mode and limits. */
export const ProcessCapabilityParamsSchema = z.strictObject({ processes: z.record(ShortName, ProcessParamsSchema) })

// Their own features' (each gives the capability, review foundation 3); here too for the plugin manager's screens.
export { FilesParamsSchema } from '../../files/shared/index.ts'
export { NotifyParamsSchema } from '../../notify/shared/index.ts'
export { QueueParamsSchema } from '../../queue/shared/index.ts'
export { WebhookEventName, WebhooksParamsSchema } from '../../webhooks/shared/index.ts'

/** `sideContainer` (decision 0002 point 9): each container pinned by digest, with its memory, CPUs and ports. */
export const SideContainerParamsSchema = z.strictObject({
  containers: z.record(ShortName, z.strictObject({
    image: z.string().max(300).regex(/^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/, 'Pin the image by its digest: image@sha256:…'),
    memoryMb: z.number().int().min(16).max(16_384),
    cpus: z.number().positive().max(16),
    ports: z.array(z.number().int().min(1).max(65_535)).max(10).optional()
  }))
})

/**
 * What a package carries (`ResolvedCapabilities`): per capability its need, its normalised parameters and its lines.
 * The signature covers the file as it was built, so an earlier capability name (`capabilities.live`) is read as the
 * current one (`CAPABILITY_ALIASES`, decision 0049 point 9.1).
 */
export const ResolvedCapabilitiesSchema = z.preprocess(withCapabilityAliases, z.partialRecord(CapabilityNameSchema, z.strictObject({
  need: CapabilityNeedSchema,
  params: z.record(z.string(), z.unknown()),
  lines: z.array(z.string().min(1).max(300)).max(500)
})))

/** A capability's state on an instance (a row of `plugin_capabilities`). */
export const CapabilityState = z.enum(['active', 'skipped'])
export type CapabilityState = z.infer<typeof CapabilityState>

/** One capability of one plugin as the Plugins page shows it (`GET /api/plugins/capabilities/:name`). */
export interface PluginCapabilityView {
  name: CapabilityName
  need: 'required' | 'optional'
  state: CapabilityState
  reason: CapabilitySkipReason | null
  /** Skipped only because its settings are not set up here (users' accounts off): it becomes active once they are. */
  needsSetup: boolean
  /** What the consent showed: its lines. */
  lines: string[]
  /** Its parameters in words ("at most 10000 keys"). */
  words: string[]
  /** What it keeps (decision 0018), or null for a capability that keeps nothing. */
  data: CapabilityData | null
  /** When an admin last agreed to it or switched it, or null (installed before states were kept, or a development folder). */
  agreedAt: string | null
}

/** A plugin's capabilities on the Plugins page. */
export interface PluginCapabilitiesView {
  plugin: string
  trust: 'trusted' | 'untrusted'
  capabilities: PluginCapabilityView[]
}

/**
 * The translation keys a capability is described with on the consent and the Plugins page: one, or for `realtime` one
 * per channel it uses (decision 0049 point 9.1), since updates and sockets are trusted differently: updates for its
 * routes' lines (or when it has no lines), sockets for its `socket …` lines.
 */
export function capabilityDescriptionKeys(name: CapabilityName, lines: readonly string[]): string[] {
  const key = (word: string) => `pluginManager.capabilities.describe.${word}`
  if (name !== 'realtime') return [key(name)]
  const sockets = lines.filter(line => line.startsWith('socket ')).length
  return [...(sockets < lines.length || !lines.length ? [key('realtime')] : []), ...(sockets ? [key('realtimeSockets')] : [])]
}

/** One capability on the consent screen (`PluginConsentModal`, `PluginPackagesPanel`: both kinds of plugin). */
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
  /** What asks again, in words (`asksForMore`: "users: role staff", "kv: maxKeys 10000 → 20000"). */
  more: string[]
  /** Refused before asking (its trust, not offered by this SHADE): the sentence why. Any refusal refuses the install. */
  refusal: string | null
  /** Skipped before asking (an optional one its trust or this SHADE doesn't allow), and why; it gets no switch. */
  skipped: Exclude<CapabilitySkipReason, 'admin'> | null
  /** For an optional one: whether it is on now (an update keeps what the admin chose; a new one starts off). */
  on: boolean
}

/** The consent's view model, generated from the declaration (plugin platform design §3.4). */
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

/** `PUT /api/plugins/capabilities/:name/:capability`: an optional capability switched on or off. */
export const SetOptionalCapabilityInput = z.strictObject({ on: z.boolean() })
export type SetOptionalCapabilityInput = z.infer<typeof SetOptionalCapabilityInput>

/** The declaration's type, for the parts of the admin that show it. */
export type { PluginCapabilities }

/**
 * What an admin agrees to when installing a server package (decision 0008 point 2): the capabilities, each required one
 * and each new one named (optional ones `on` or off), and the actions its own actor may perform that the installed
 * version could not (`uses`, decision 0008 point 4, worded by `pluginUseText`).
 */
export const PackageConsentInput = z.strictObject({
  capabilities: AcceptedCapabilities.default({}),
  uses: z.array(z.string().min(1).max(200)).max(500).default([])
})
export type PackageConsentInput = z.input<typeof PackageConsentInput>

/**
 * Installing a server package (decision 0007): the admin agrees to trust it (`acceptTrusted`), with what the consent
 * screen listed (`accepted`). The service checks both, whoever calls it (review API 4).
 */
export const InstallPluginPackageConsent = z.strictObject({
  acceptTrusted: z.custom<true>(value => value === true, { message: 'Agree to trust this plugin', params: { key: 'pluginManager.errors.agreeTrust' } }),
  accepted: PackageConsentInput.optional()
})
export type InstallPluginPackageConsent = z.input<typeof InstallPluginPackageConsent>

/** True for a data declaration (decision 0018), as a capability's `data` parameter holds it. */
export function isCapabilityData(value: unknown): value is CapabilityData {
  return CapabilityDataSchema.safeParse(value).success
}
