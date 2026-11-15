import * as z from 'zod'
import type { ShadePlugin } from '../define.ts'
import type { PluginTrustLevel } from '../trust.ts'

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

/**
 * `CapabilityData` as a schema (decision 0018), for the parameters of every capability that keeps something (kv,
 * queue, files, webhooks): what it keeps and why, whether it is about a person, and under which retention kind.
 */
export const CapabilityDataSchema = z.strictObject({
  purpose: z.string().min(1).max(200),
  personal: z.enum(['none', 'user', 'person']),
  retention: z.string().min(1).max(100).optional()
})

/** What every entry of the declaration has. */
export interface CapabilityEntry {
  /** Default `required`. */
  need?: CapabilityNeed
}

/** A process's parameters (the `process` capability, decision 0010 point 16). */
export interface ProcessParams {
  mode: 'singleton' | 'per-instance'
  /** 64..256, default 64: the worker thread's `resourceLimits.maxOldGenerationSizeMb` (SHADE's own code takes about 30 MB of it). */
  memoryMb?: number
  /** 1000..30000, default 10000: how long a stop waits before the thread is terminated. */
  stopTimeoutMs?: number
  /** 1..50, default 10: restarts before the process is marked `failed`. */
  maxRestarts?: number
}

/** A queue's parameters (the `queue` capability, decision 0010 point 19, decision 0003 point 8). */
export interface QueueParams {
  /** At most 20. */
  retries: number
  backoffMs: number
  /** At most 10. */
  concurrency: number
  /** 1000..55000, default 30000: how long one try may take. */
  timeoutMs?: number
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
  /** Its own cache in Redis, cleared by content events (decision 0003 point 3). Trusted plugins only. */
  cache?: CapabilityEntry & { maxKeys?: number, maxValueBytes?: number }
  queue?: CapabilityEntry & { queues: Record<string, QueueParams>, data: CapabilityData }
  process?: CapabilityEntry & { processes: Record<string, ProcessParams> }
  /** `hosts`: public names (`*.example.com` for trusted plugins only); `fromSettings`: trusted plugins only. */
  network?: CapabilityEntry & { hosts: string[], fromSettings?: string[] }
  /** Long-lived connections out of a process (decision 0010 point 28): `wss://host` WebSockets and `https://host` streams. Trusted plugins only. */
  connections?: CapabilityEntry & { hosts: string[] }
  files?: CapabilityEntry & { maxBytes: number, data: CapabilityData }
  /**
   * Outgoing webhooks only: the events it sends, each with what it means (English), sent as `<plugin>.<event>`. Where
   * they go is the admins' (the Webhooks screen); the delivery log is core's.
   */
  webhooks?: CapabilityEntry & { events: Record<string, string> }
  /** Hears other plugins' webhook events (decision 0010 point 27): lines from the manifest part `on`. Trusted plugins only. */
  events?: CapabilityEntry
  /**
   * Realtime (decision 0049 point 9.1), two channels kept apart on the consent: updates (its lines are the routes with
   * `realtime`, decision 0010 point 24) and sockets (a line per socket of the manifest part `realtime`, decision 0011
   * point 21). Was `live`: `CAPABILITY_ALIASES`.
   */
  realtime?: CapabilityEntry
  notify?: CapabilityEntry & { channels: string[] }
  /** Untrusted plugins: to the instance's admins only. */
  email?: CapabilityEntry
  payments?: CapabilityEntry
  /** The plugin's own calendars and bookings (decision 0010 point 8). Trusted plugins only. */
  calendars?: CapabilityEntry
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
  /** The team roles of `permissions.roles` (plugin roles): what each holds and manages. */
  teamRoles?: CapabilityEntry
  /** Information only: asks nothing again. */
  adminPlaces?: CapabilityEntry
  sideContainer?: CapabilityEntry & { containers: Record<string, SideContainerParams> }
  /** The client's services it calls through the host (`callService`, decision 0002 point 14), by name. Trusted plugins only. */
  services?: CapabilityEntry & { names: string[] }
  /** Untrusted plugins only: admin pages described with fields. */
  adminPages?: CapabilityEntry
}

/** A capability's name. */
export type CapabilityName = keyof PluginCapabilities

/** Every capability, in the order the consent screen lists them. */
export const CAPABILITY_NAMES = [
  'http', 'schedule', 'kv', 'cache', 'queue', 'process', 'network', 'connections', 'files', 'webhooks', 'events', 'realtime', 'notify', 'email', 'payments',
  'calendars', 'users', 'content', 'rebuild', 'forms', 'personalData', 'allowedSources', 'sharedCollections', 'teamRoles', 'adminPlaces',
  'sideContainer', 'services', 'adminPages'
] as const satisfies readonly CapabilityName[]

/**
 * Earlier names of capabilities that stored and signed declarations may still hold (decision 0049 point 9.1): a
 * package signed before a rename keeps its signature, so its declaration is read under the new name.
 */
export const CAPABILITY_ALIASES: Readonly<Record<string, CapabilityName>> = { live: 'realtime' }

/**
 * A declaration (a manifest's `capabilities`, or a package's resolved ones) with each earlier name read as the current
 * one; anything that is not an object, or names both, is given back as it is, for its own check to refuse.
 */
export function withCapabilityAliases(declaration: unknown): unknown {
  if (typeof declaration !== 'object' || declaration === null || Array.isArray(declaration)) return declaration
  const entries = Object.entries(declaration)
  if (!entries.some(([name]) => Object.hasOwn(CAPABILITY_ALIASES, name))) return declaration
  const names = new Set(entries.map(([name]) => name))
  return Object.fromEntries(entries.map(([name, entry]) => {
    const current = Object.hasOwn(CAPABILITY_ALIASES, name) ? CAPABILITY_ALIASES[name]! : name
    return [current !== name && names.has(current) ? name : current, entry]
  }))
}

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

/**
 * The orchestrator a side container would run on (`SHADE_ORCHESTRATOR`, to be built): `none`, or the name of an
 * adapter (`apps/api/src/orchestrators/`), which core never lists (review kernel 19).
 */
export type CapabilityOrchestrator = 'none' | (string & {})

/** What this instance offers, for `CapabilityDefinition.available` and `validateCapabilities`. */
export interface CapabilityEnvironment {
  orchestrator: CapabilityOrchestrator
  /**
   * Whether user accounts are on (provider settings, plugin platform design §3.4): the `users` capability is set
   * up only then. Unknown (left out) where nothing is read from the instance: at load and when a package is checked.
   */
  usersOn?: boolean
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
  /** Whether it may be optional at all: derived kinds whose code always runs (personalData) may not; content may only while it serves nothing (lines). */
  canBeOptional: boolean | ((lines: readonly string[]) => boolean)
  /** Built in this SHADE? If not: required → refused "this SHADE does not offer X yet", optional → skipped 'unavailable'. */
  available: (env: CapabilityEnvironment) => boolean
  /**
   * Its parameters in words for the consent and the Plugins page ("at most 10000 keys"): shown, never compared; what
   * is wider is `wider`'s to say.
   */
  words?: (params: P) => string[]
  /** What is wider in `next` than `prev`: a new host, more memory, a higher quota. Non-empty → asks again. */
  wider?: (prev: P, next: P) => string[]
  data?: (params: P) => CapabilityData | undefined
  /**
   * The capability setting it needs set up before a plugin that has it is switched on, and that cannot stop while a
   * plugin that is on needs it (provider settings, decision 0008 point 1): `email`, `payments`, `user-accounts`.
   */
  settings?: string
  /** Its name in the sandbox's list, for an untrusted plugin that has it (`content:read`, `email:send`, `kv`). */
  sandboxName?: string
  /**
   * The core feature that gives it, when an admin can switch that feature off (decision 0004 point 20.5): while it is off, a
   * plugin's call into the capability is refused with NOT_FOUND (`requireCapability`).
   */
  feature?: string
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
export type CapabilityRefusalReason = 'trusted-only' | 'untrusted-only' | 'unavailable' | 'run-by-hand' | 'not-set-up'
