import * as z from 'zod'
import type { ShadeModule } from '../define.ts'

/** Whether a module needs a capability to work (`required`, the default) or works without it (`optional`). */
export type CapabilityNeed = 'required' | 'optional'

/**
 * What an untrusted module (decision 0011) may have of a capability, the one place its trust is decided (decision 0011
 * point 11, batch B4a of decision 0002): `false`, nothing (trusted modules only); `true`, all of it; `'only'`, all of it,
 * and a trusted module nothing (a sandbox package's admin pages); or a function giving what in its parameters and lines
 * an untrusted module may not have (empty: it may), such as an account route or a wildcard host.
 */
export type CapabilityUntrusted<P = unknown> = boolean | 'only' | ((params: P, lines: readonly string[]) => string[])

/** What a data-storing capability keeps (decision 0017: EU retention, privacy export and erase). */
export interface CapabilityData {
  /** What is kept and why: a key of the module's own texts (labels.*), shown on the consent and privacy screens. */
  purpose: string
  /**
   * - 'none': nothing about a person.
   * - 'account': rows tied to an account account through the capability's account scope (kv.forAccount, files.forAccount): core finds,
   *   exports and erases them with the account.
   * - 'person': other personal data; the module's `personalData` manifest part must name a source covering it.
   */
  personal: 'none' | 'account' | 'person'
  /**
   * A retention kind of the module's own `retention` part, by its short key (prefixed with the module's name when
   * registered). Required unless personal is 'none'. The purge deletes what is older than the kind's period.
   */
  retention?: string
}

/**
 * `CapabilityData` as a schema (decision 0017), for the parameters of every capability that keeps something (kv,
 * queue, files, webhooks): what it keeps and why, whether it is about a person, and under which retention kind.
 */
export const CapabilityDataSchema = z.strictObject({
  purpose: z.string().min(1).max(200),
  personal: z.enum(['none', 'account', 'person']),
  retention: z.string().min(1).max(100).optional()
})

/** What every entry of the declaration has. */
export interface CapabilityEntry {
  /** Default `required`. */
  need?: CapabilityNeed
}

/** A process's parameters (the `process` capability, decision 0013 point 12). */
export interface ProcessParams {
  mode: 'singleton' | 'per-instance'
  /** 64..256, default 64: the worker thread's `resourceLimits.maxOldGenerationSizeMb` (SHADE's own code takes about 30 MB of it). */
  memoryMb?: number
  /** 1000..30000, default 10000: how long a stop waits before the thread is terminated. */
  stopTimeoutMs?: number
  /** 1..50, default 10: restarts before the process is marked `failed`. */
  maxRestarts?: number
}

/** A queue's parameters (the `queue` capability, decision 0013 point 15, decision 0007 point 8). */
export interface QueueParams {
  /** At most 20. */
  retries: number
  backoffMs: number
  /** At most 10. */
  concurrency: number
  /** 1000..55000, default 30000: how long one try may take. */
  timeoutMs?: number
}

/**
 * The manifest's `capabilities` (decision 0011 point 11), and a sandbox package's. Strict: a capability or parameter this
 * SHADE doesn't know is refused, never ignored.
 */
export interface ModuleCapabilities {
  // The capabilities settled on 21 October 2026 (decision 0011 point 11).
  /** Lines from `server.routes`: METHOD path, auth, rate limit, cache. */
  http?: CapabilityEntry
  /** Lines from `schedules`: name, interval or cron with time zone. Untrusted modules: at most 5, in the sandbox (decision 0011 point 20). */
  schedule?: CapabilityEntry
  /** The module's own key-value storage with atomic counters, in Postgres (decision 0007 point 4). */
  kv?: CapabilityEntry & { maxKeys?: number, maxValueBytes?: number, data: CapabilityData }
  /** Its own cache in Redis, cleared by content events (decision 0007 point 3). Trusted modules only. */
  cache?: CapabilityEntry & { maxKeys?: number, maxValueBytes?: number }
  queue?: CapabilityEntry & { queues: Record<string, QueueParams>, data: CapabilityData }
  process?: CapabilityEntry & { processes: Record<string, ProcessParams> }
  /**
   * `hosts`: public names it calls over https (`*.example.com` for trusted modules only); `fromSettings`: trusted
   * modules only; `streams`: long-lived connections out of a process (decision 0014 point 13), `wss://host` WebSockets
   * and `https://host` streams, trusted modules only (decision 0002 point 9.5). `callsPerMinute`: a lower limit than
   * the default for its calls to each host (`OUTBOUND_LIMIT_DEFAULT`, decision 0011 point 13); never a higher one.
   */
  network?: CapabilityEntry & { hosts?: string[], fromSettings?: string[], streams?: string[], callsPerMinute?: number }
  files?: CapabilityEntry & { maxBytes: number, data: CapabilityData }
  /**
   * Outgoing webhooks only, no parameters: the events it `emits` with an external view (decision 0014) are sent as
   * `<module>.<event>`. Where they go is the admins' (the Webhooks screen); the delivery log is core's.
   */
  webhooks?: CapabilityEntry
  /**
   * Messages to the team's chats (decision 0013): the kinds it sends, each with what it is about, each a line of the
   * consent. Which channels take a kind is the admins' (the Channels screen). Trusted modules only.
   */
  channels?: CapabilityEntry & { kinds: Record<string, string> }
  /**
   * Hears other modules' events (decision 0014 point 12, decision 0014): lines from the manifest part `on`. Trusted modules
   * only.
   */
  subscribe?: CapabilityEntry
  /**
   * Realtime (decision 0002 point 9.1), two channels kept apart on the consent: updates (its lines are the routes with
   * `realtime`, decision 0014 point 11) and sockets (a line per socket of the manifest part `realtime`, decision 0014
   * point 15). Was `live` until 15 November 2026.
   */
  realtime?: CapabilityEntry
  notify?: CapabilityEntry & { methods: string[] }
  /** Untrusted modules: to the instance's admins only. */
  email?: CapabilityEntry
  /** Lines from the `accounts` part and account routes: roles, scopes, can, accounts.roles.give, default, profile, tables, shared roles. */
  accounts?: CapabilityEntry
  /** Untrusted modules: reading only; trusted ones also read models and site data keys (lines from `read`). */
  content?: CapabilityEntry
  rebuild?: CapabilityEntry
  // Entries whose names are settled when built (decision 0011 point 11, second table).
  personalData?: CapabilityEntry
  /** The manifest part `allowedSources`. */
  allowedSources?: CapabilityEntry
  sharedCollections?: CapabilityEntry
  /** The team roles of `permissions.roles` (module roles): what each holds and manages. */
  teamRoles?: CapabilityEntry
  /** Information only: asks nothing again. */
  adminPlaces?: CapabilityEntry
  /** Its consent categories or its exemption (decision 0017 point 6), as lines; from the manifest's `consent`. */
  consent?: CapabilityEntry
  /** The client's programs it calls through the host (`callProgram`, decision 0006 point 2), by name. Trusted modules only. */
  programs?: CapabilityEntry & { names: string[] }
  /** Untrusted modules only: admin pages described with fields. */
  adminPages?: CapabilityEntry
}

/** A capability's name. */
export type CapabilityName = keyof ModuleCapabilities

/** Every capability, in the order the consent screen lists them. */
export const CAPABILITY_NAMES = [
  'http', 'schedule', 'kv', 'cache', 'queue', 'process', 'network', 'files', 'webhooks', 'channels', 'subscribe', 'realtime', 'notify', 'email',
  'accounts', 'content', 'rebuild', 'personalData', 'allowedSources', 'consent', 'sharedCollections', 'teamRoles', 'adminPlaces',
  'programs', 'adminPages'
] as const satisfies readonly CapabilityName[]

/** One capability as resolved: its need, its parameters normalised, and the lines the consent shows. */
export interface ResolvedCapability {
  need: CapabilityNeed
  /** The entry without `need`, normalised (sorted lists). */
  params: Record<string, unknown>
  /** What the consent shows and what the start check compares. */
  lines: string[]
}

/** What `shade-module build` writes into a server package, and a sandbox package carries: covered by signature or hash. */
export type ResolvedCapabilities = Partial<Record<CapabilityName, ResolvedCapability>>

/** What this instance offers, for `CapabilityDefinition.available` and `validateCapabilities`. */
export interface CapabilityEnvironment {
  /**
   * Whether accounts are on (provider settings, module platform design §3.4): the `accounts` capability is set
   * up only then. Unknown (left out) where nothing is read from the instance: at load and when a package is checked.
   */
  accountsOn?: boolean
}

/** How SHADE knows a capability. Each feature registers its own (from its feature part, its `manifest.ts`). */
export interface CapabilityDefinition<P = unknown> {
  name: CapabilityName
  /** What an untrusted module may have of it (`CapabilityUntrusted`). */
  untrusted: CapabilityUntrusted<P>
  /** Parameters, strict (unknown keys refused). */
  params: z.ZodType<P>
  /** Lines it shows, from params and from the manifest parts it covers (routes, schedules, feature parts). */
  lines: (plugin: ShadeModule, params: P) => string[]
  /** Whether it may be optional at all: derived kinds whose code always runs (personalData) may not; content may only while it serves nothing (lines). */
  canBeOptional: boolean | ((lines: readonly string[]) => boolean)
  /** Built in this SHADE? If not: required → refused "this SHADE does not offer X yet", optional → skipped 'unavailable'. */
  available: (env: CapabilityEnvironment) => boolean
  /**
   * Its parameters in words for the consent and the Modules page ("at most 10000 keys"): shown, never compared; what
   * is wider is `wider`'s to say.
   */
  words?: (params: P) => string[]
  /** What is wider in `next` than `prev`: a new host, more memory, a higher quota. Non-empty → asks again. */
  wider?: (prev: P, next: P) => string[]
  data?: (params: P) => CapabilityData | undefined
  /**
   * The capability setting it needs set up before a module that has it is switched on, and that cannot stop while a
   * module that is on needs it (provider settings, decision 0011 point 11): `email`, `accounts`.
   */
  settings?: string
  /** Its name in the sandbox's list, for an untrusted module that has it (`content:read`, `email:send`, `kv`). */
  sandboxName?: string
  /**
   * The core feature that gives it, when an admin can switch that feature off (decision 0003 point 20.5): while it is off, a
   * module's call into the capability is refused with NOT_FOUND (`requireCapability`).
   */
  feature?: string
}

/** Why an optional capability is skipped (stored in `module_capabilities.reason`). */
export type CapabilitySkipReason = 'admin' | 'trust' | 'unavailable' | 'invalid'

/** What `validateCapabilities` decides for one module (§3.5 of the module platform design). */
export interface CapabilityValidation {
  /** One plain sentence per refusal (`capabilityRefusal`); any refusal refuses the install. */
  refused: string[]
  skipped: { name: CapabilityName, reason: CapabilitySkipReason }[]
  active: CapabilityName[]
}

/** Why a capability is refused or skipped, for `capabilityRefusal`'s wording. */
export type CapabilityRefusalReason = 'trusted-only' | 'untrusted-only' | 'unavailable' | 'not-set-up'
