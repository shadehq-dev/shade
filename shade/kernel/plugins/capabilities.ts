import type * as z from 'zod'
import type { ShadePlugin } from './define'
import type { PluginTrustLevel } from './trust'

/*
 * One `capabilities` declaration (decision 0008): what a plugin may do, each capability required or optional, with
 * its parameters, and for each one whether untrusted plugins, trusted plugins or both may have it. Each feature
 * registers the definition of the capabilities it gives (`registerCapability`), so the list grows with the features.
 *
 * Scaffold (plugin platform, Phase 3): the types and the registry's signatures. Nothing reads a plugin's
 * `capabilities` yet: the loader still checks the signed `abilities` and a sandbox package's three capabilities, and
 * refuses a manifest with a `capabilities` key as a part it doesn't know. Browser-safe: types and pure functions only.
 */

/** Whether a plugin needs a capability to work (`required`, the default) or works without it (`optional`). */
export type CapabilityNeed = 'required' | 'optional'

/** Which plugins SHADE lets have a capability (decision 0008 point 1). */
export type CapabilityAllowedFor = 'untrusted' | 'trusted' | 'both'

/** What a data-storing capability keeps (decision 0018: EU retention, privacy export and erase). */
export interface CapabilityData {
  /** What is kept and why: a key of the plugin's own texts (labels.*), shown on the consent and privacy screens. */
  purpose: string
  /**
   * - 'none': nothing about a person.
   * - 'user': rows tied to a user account through the capability's user scope (kv.forUser, files.forUser): core finds,
   *   exports and erases them with the account.
   * - 'person': other personal data; the plugin's `personalData` manifest part must name a source covering it.
   */
  personal: 'none' | 'user' | 'person'
  /**
   * A retention kind of the plugin's own `retention` part, by its short key (prefixed with the plugin's name when
   * registered). Required unless personal is 'none'. The purge deletes what is older than the kind's period.
   */
  retention?: string
}

/** What every entry of the declaration has. */
export interface CapabilityEntry {
  /** Default `required`. */
  need?: CapabilityNeed
}

/** A process's parameters (the `process` capability, decision 0010 point 16). */
export interface ProcessParams {
  mode: 'singleton' | 'per-instance'
  /** 16..256, default 64: the worker thread's `resourceLimits.maxOldGenerationSizeMb`. */
  memoryMb?: number
  /** 1000..30000, default 10000: how long a stop waits before the thread is terminated. */
  stopTimeoutMs?: number
  /** 1..50, default 10: restarts before the process is marked `failed`. */
  maxRestarts?: number
}

/** A queue's parameters (the `queue` capability, decision 0010 point 19). */
export interface QueueParams {
  /** At most 20. */
  retries: number
  backoffMs: number
  /** At most 10. */
  concurrency: number
}

/** A side container's parameters (the `sideContainer` entry, decision 0002 point 9). */
export interface SideContainerParams {
  /** Pinned by digest: `image@sha256:…`. */
  image: string
  memoryMb: number
  cpus: number
  ports?: number[]
}

/**
 * The manifest's `capabilities` (decision 0008 point 1), and a sandbox package's. Strict: a capability or parameter this
 * SHADE doesn't know is refused, never ignored.
 */
export interface PluginCapabilities {
  // The capabilities settled on 21 October 2026 (decision 0008 point 1).
  /** Lines from `server.routes`: METHOD path, auth, rate limit, cache. */
  http?: CapabilityEntry
  /** Lines from `schedules`: name, interval or cron with time zone. Trusted plugins only. */
  schedule?: CapabilityEntry
  /** The plugin's own key-value storage with atomic counters, in Postgres (decision 0003 point 4). */
  kv?: CapabilityEntry & { maxKeys?: number, maxValueBytes?: number, data: CapabilityData }
  queue?: CapabilityEntry & { queues: Record<string, QueueParams>, data: CapabilityData }
  process?: CapabilityEntry & { processes: Record<string, ProcessParams> }
  /** `hosts`: public names (`*.example.com` for trusted plugins only); `fromSettings`: trusted plugins only. */
  network?: CapabilityEntry & { hosts: string[], fromSettings?: string[] }
  files?: CapabilityEntry & { maxBytes: number, data: CapabilityData }
  /** Outgoing webhooks only. */
  webhooks?: CapabilityEntry & { hosts?: string[], fromSettings?: string[], data: CapabilityData }
  live?: CapabilityEntry & { streams: Record<string, { audience: 'team' | 'users' }> }
  notify?: CapabilityEntry & { channels: string[] }
  /** Untrusted plugins: to the instance's admins only. */
  email?: CapabilityEntry
  payments?: CapabilityEntry
  /** Lines from the `users` part and user routes: roles, scopes, can, canGive, default, profile, tables, shared roles. */
  users?: CapabilityEntry
  /** Untrusted plugins: reading only; trusted ones also read models and site data keys (lines from `read`). */
  content?: CapabilityEntry
  rebuild?: CapabilityEntry
  /** Lines from `forms.onSubmission`. */
  forms?: CapabilityEntry
  // Entries whose names are settled when built (decision 0008 point 1, second table).
  personalData?: CapabilityEntry
  /** The manifest part `allowedSources`. */
  allowedSources?: CapabilityEntry
  sharedCollections?: CapabilityEntry
  /** Information only: asks nothing again. */
  adminPlaces?: CapabilityEntry
  sideContainer?: CapabilityEntry & { containers: Record<string, SideContainerParams> }
  /** Untrusted plugins only: blocks built from existing blocks. */
  blocks?: CapabilityEntry
  /** Untrusted plugins only: admin pages described with fields. */
  adminPages?: CapabilityEntry
}

/** A capability's name. */
export type CapabilityName = keyof PluginCapabilities

/** Every capability, in the order the consent screen lists them. */
export const CAPABILITY_NAMES = [
  'http', 'schedule', 'kv', 'queue', 'process', 'network', 'files', 'webhooks', 'live', 'notify', 'email', 'payments',
  'users', 'content', 'rebuild', 'forms', 'personalData', 'allowedSources', 'sharedCollections', 'adminPlaces',
  'sideContainer', 'blocks', 'adminPages'
] as const satisfies readonly CapabilityName[]

/** One capability as resolved: its need, its parameters normalised, and the lines the consent shows. */
export interface ResolvedCapability {
  need: CapabilityNeed
  /** The entry without `need`, normalised (sorted lists). */
  params: Record<string, unknown>
  /** What the consent shows and what the start check compares. */
  lines: string[]
}

/** What `shade-plugin build` writes into a server package, and a sandbox package carries: covered by signature or hash. */
export type ResolvedCapabilities = Partial<Record<CapabilityName, ResolvedCapability>>

/** The orchestrator a side container would run on (`SHADE_ORCHESTRATOR`, to be built). */
export type CapabilityOrchestrator = 'none' | 'compose' | 'coolify'

/** What this instance offers, for `CapabilityDefinition.available` and `validateCapabilities`. */
export interface CapabilityEnvironment {
  orchestrator: CapabilityOrchestrator
}

/** How SHADE knows a capability. Each feature registers its own (from its feature part, its `manifest.ts`). */
export interface CapabilityDefinition<P = unknown> {
  name: CapabilityName
  allowedFor: CapabilityAllowedFor
  /** Parameters, strict (unknown keys refused). */
  params: z.ZodType<P>
  /** Lines it shows, from params and from the manifest parts it covers (routes, schedules, feature parts). */
  lines: (plugin: ShadePlugin, params: P) => string[]
  /** Problems with params for this trust (http: user and token routes need trusted; content: untrusted reads only). */
  trustProblems?: (params: P, lines: readonly string[], trust: PluginTrustLevel) => string[]
  /** Whether it may be optional at all: derived kinds whose code always runs (personalData) may not. */
  canBeOptional: boolean
  /** Built in this SHADE? If not: required → refused "this SHADE does not offer X yet", optional → skipped 'unavailable'. */
  available: (env: CapabilityEnvironment) => boolean
  /** What is wider in `next` than `prev`: a new host, more memory, a higher quota. Non-empty → asks again. */
  wider?: (prev: P, next: P) => string[]
  data?: (params: P) => CapabilityData | undefined
}

/** Why an optional capability is skipped (stored in `plugin_capabilities.reason`). */
export type CapabilitySkipReason = 'admin' | 'trust' | 'unavailable' | 'invalid'

/** What `validateCapabilities` decides for one plugin (§3.5 of the plugin platform design). */
export interface CapabilityValidation {
  /** One plain sentence per refusal (`capabilityRefusal`); any refusal refuses the install. */
  refused: string[]
  skipped: { name: CapabilityName, reason: CapabilitySkipReason }[]
  active: CapabilityName[]
}

/** Why a capability is refused or skipped, for `capabilityRefusal`'s wording. */
export type CapabilityRefusalReason = 'trusted-only' | 'untrusted-only' | 'unavailable' | 'run-by-hand'

/** The two languages of the refusal sentences (decision 0018). */
export type CapabilityLocale = 'en' | 'nl'

/**
 * Adds a capability's definition to the registry. Each feature registers the capabilities it gives, from its
 * `manifest.ts`; registering a name again replaces it (a module evaluated again in development).
 */
export function registerCapability<P>(definition: CapabilityDefinition<P>): void {
  void definition
  // TODO(Dimitri): Registry as `manifest-parts.ts`; replace on re-register (plugin platform design §3.3, §6).
  throw new Error('Not built yet: registerCapability')
}

/** Every registered capability definition, in the order the features registered them. */
export function capabilityDefinitions(): readonly CapabilityDefinition[] {
  // TODO(Dimitri): Registry as `manifest-parts.ts`; replace on re-register (plugin platform design §3.3, §6).
  throw new Error('Not built yet: capabilityDefinitions')
}

/** A plugin's declaration resolved: each entry parsed by its definition, with its lines, normalised. */
export function resolveCapabilities(plugin: ShadePlugin): ResolvedCapabilities {
  void plugin
  // TODO(Dimitri): Parse each entry with its definition's schema (strict); lines from `def.lines`; normalise
  // (plugin platform design §3.1, §3.3).
  throw new Error('Not built yet: resolveCapabilities')
}

/** What the manifest's parts need, as capabilities with their lines, for the build and start checks. */
export function derivedCapabilities(plugin: ShadePlugin): ResolvedCapabilities {
  void plugin
  // TODO(Dimitri): Lines the manifest's parts need (routes, schedules, feature parts), for build and start checks
  // (plugin platform design §3.3; replaces `pluginAbilities`).
  throw new Error('Not built yet: derivedCapabilities')
}

/** What `derived` has that `declared` leaves out: capabilities, and lines of capabilities both have. */
export function capabilitiesBeyond(derived: ResolvedCapabilities, declared: ResolvedCapabilities): ResolvedCapabilities {
  void [derived, declared]
  // TODO(Dimitri): Lines and capabilities in derived but not declared (plugin platform design §3.3, §3.4; replaces
  // `abilitiesBeyond`).
  throw new Error('Not built yet: capabilitiesBeyond')
}

/** Checks a declaration against the plugin's trust and this instance: what is refused, skipped and active. */
export function validateCapabilities(resolved: ResolvedCapabilities, trust: PluginTrustLevel, env: CapabilityEnvironment): CapabilityValidation {
  void [resolved, trust, env]
  // TODO(Dimitri): §3.5 rules; return refused, skipped and active; wording through `capabilityRefusal` (plugin
  // platform design §3.5).
  throw new Error('Not built yet: validateCapabilities')
}

/** What an update asks for beyond what was agreed to; empty when it asks nothing again. */
export function asksForMore(prev: ResolvedCapabilities, next: ResolvedCapabilities): string[] {
  void [prev, next]
  // TODO(Dimitri): New capability, new line, optional to required, `def.wider` (plugin platform design §3.4).
  throw new Error('Not built yet: asksForMore')
}

/** The plain sentence that refuses (or explains skipping) a capability, in English or Dutch. */
export function capabilityRefusal(plugin: string, capability: CapabilityName, why: CapabilityRefusalReason, locale: CapabilityLocale): string {
  void [plugin, capability, why, locale]
  // TODO(Dimitri): English and Dutch sentences of §3.5 (plugin platform design §3.5).
  throw new Error('Not built yet: capabilityRefusal')
}

/** An old server package's signed `abilities` (by kind) read as capabilities. */
export function capabilitiesFromAbilities(abilities: Readonly<Record<string, readonly string[] | undefined>>): ResolvedCapabilities {
  void abilities
  // TODO(Dimitri): §3.3 and §3.8 mappings (plugin platform design §3.3: publicRoutes → http, jobs → schedule, …).
  throw new Error('Not built yet: capabilitiesFromAbilities')
}

/** An old sandbox package's capabilities (`content:read`, `email:send`, `network:request`) read as capabilities. */
export function capabilitiesFromLegacyFile(file: { capabilities: readonly string[], network?: { hosts: readonly string[] } }): ResolvedCapabilities {
  void file
  // TODO(Dimitri): §3.3 and §3.8 mappings (plugin platform design §3.8: content:read → content, email:send → email,
  // network:request with network.hosts → network.hosts, kv always added as required with today's limits).
  throw new Error('Not built yet: capabilitiesFromLegacyFile')
}
