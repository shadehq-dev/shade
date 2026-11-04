import * as z from 'zod'
import type { OutboundRefusalReason } from '../outbound'
import { pluginOfContext, type ServiceContext } from '../context'
import { routeAuthKind, routeUserAbility, type ShadePlugin } from './define'
import { manifestParts } from './manifest-parts'
import type { PluginTrustLevel } from './trust'
import { isPlainObject, sharedUserRolesOf } from './user-roles'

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
 * - Packages built before keep loading: `capabilitiesFromAbilities` reads a server package's signed `abilities`,
 *   `capabilitiesFromLegacyFile` a sandbox package's list (`content:read`, `email:send`, `network:request`).
 * Browser-safe: no server imports; the definitions' schemas come from the features that register them.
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
  /**
   * Outgoing webhooks only: the events it sends, each with what it means (English), sent as `<plugin>.<event>`. Where
   * they go is the admins' (the Webhooks screen); the delivery log is core's.
   */
  webhooks?: CapabilityEntry & { events: Record<string, string> }
  /** Its lines are the routes with `live` (decision 0010 point 24). */
  live?: CapabilityEntry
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
  /** Information only: asks nothing again. */
  adminPlaces?: CapabilityEntry
  sideContainer?: CapabilityEntry & { containers: Record<string, SideContainerParams> }
  /** Untrusted plugins only: admin pages described with fields. */
  adminPages?: CapabilityEntry
}

/** A capability's name. */
export type CapabilityName = keyof PluginCapabilities

/** Every capability, in the order the consent screen lists them. */
export const CAPABILITY_NAMES = [
  'http', 'schedule', 'kv', 'queue', 'process', 'network', 'files', 'webhooks', 'live', 'notify', 'email', 'payments',
  'calendars', 'users', 'content', 'rebuild', 'forms', 'personalData', 'allowedSources', 'sharedCollections', 'adminPlaces',
  'sideContainer', 'adminPages'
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
  /**
   * Whether user accounts are on (capability settings, plugin platform design §3.4): the `users` capability is set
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

/** The two languages of the refusal sentences (decision 0018). */
export type CapabilityLocale = 'en' | 'nl'

// ── The registry ────────────────────────────────────────────────────────────────────────────────────────────────

const definitions = new Map<string, CapabilityDefinition<never>>()

/**
 * Adds a capability's definition to the registry. Each feature registers the capabilities it gives, from its
 * `manifest.ts`; registering a name again replaces it (a module evaluated again in development).
 */
export function registerCapability<P>(definition: CapabilityDefinition<P>): void {
  definitions.set(definition.name, definition as unknown as CapabilityDefinition<never>)
}

/** Every registered capability definition, in the order the features registered them. */
export function capabilityDefinitions(): readonly CapabilityDefinition[] {
  return [...definitions.values()] as unknown as readonly CapabilityDefinition[]
}

/** One capability's definition, or undefined when this SHADE does not know it. */
export function capabilityDefinition(name: string): CapabilityDefinition | undefined {
  return definitions.get(name) as unknown as CapabilityDefinition | undefined
}

const isCapabilityName = (name: string): name is CapabilityName => (CAPABILITY_NAMES as readonly string[]).includes(name)

// ── Lines ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A route as an `http` line: `GET /hello (public)`, `GET /mine (user)`, `GET /tasks (user: tasks.read)`,
 * `POST /notes (session)` or `GET /export (token)`. A public route's cache is part of its line (decision 0010 point
 * 22): `GET /card.svg (public, cached 300 s)` or `GET /card.svg (public, cached 300 s, stale 60 s)`, so a changed cache
 * is a new line and asks again.
 */
export function routeLine(route: { method: string, path: string, auth?: unknown, cache?: unknown }): string {
  const kind = routeAuthKind(route as never)
  if (kind === 'user') {
    const ability = routeUserAbility(route as never)
    return `${route.method} ${route.path} (user${ability ? `: ${ability}` : ''})`
  }
  return `${route.method} ${route.path} (${kind}${cacheWords(route.cache)})`
}

/** A route's cache in a line's words: `, cached 300 s, stale 60 s`; nothing without one. */
function cacheWords(cache: unknown): string {
  if (!isPlainObject(cache) || typeof cache.maxAgeSeconds !== 'number') return ''
  const stale = typeof cache.staleWhileRevalidateSeconds === 'number' ? `, stale ${cache.staleWhileRevalidateSeconds} s` : ''
  return `, cached ${cache.maxAgeSeconds} s${stale}`
}

/** A user route as a `users` line: `route GET /tasks (tasks.read)`. */
function userRouteLine(route: { method: string, path: string, auth?: unknown }): string {
  const ability = routeUserAbility(route as never)
  return `route ${route.method} ${route.path}${ability ? ` (${ability})` : ''}`
}

/**
 * A schedule as a `schedule` line: its name and when it runs, as the manifest declares it: `tidy (every 60 s)`,
 * `report (cron 0 3 * * * in Europe/Amsterdam)` or, without a time zone, `report (cron 0 3 * * * in the site's time
 * zone)`. A changed interval, expression or time zone is a new line, so an update asks again.
 */
export function scheduleLine(schedule: { name: string, intervalMs?: number | undefined, cron?: string | undefined, timeZone?: string | undefined }): string {
  if (schedule.cron !== undefined) {
    return `${schedule.name} (cron ${schedule.cron.trim().split(/\s+/).join(' ')} in ${schedule.timeZone ?? 'the site\'s time zone'})`
  }
  const intervalMs = schedule.intervalMs ?? 0
  const every = intervalMs % 1000 === 0 ? `${intervalMs / 1000} s` : `${intervalMs} ms`
  return `${schedule.name} (every ${every})`
}

/** The same lines, sorted and once each. */
const normalLines = (lines: readonly string[]): string[] => [...new Set(lines)].sort()

/** A value with its lists of texts sorted and its keys in order, so two equal declarations compare equal. */
function normalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(normalValue)
    return items.every(item => typeof item === 'string') ? normalLines(items as string[]) : items
  }
  if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalValue(value[key])]))
  return value
}

/**
 * The lines the manifest's own parts need, by capability (decision 0008): its routes (`http`, and `users` for user
 * routes), schedules, allowed sources, shared collections and shared user roles (the core parts), and what each
 * feature part adds (`ManifestPart.capabilityLines`: personal data, user roles and tables, read models, rebuilds, form
 * submissions, payments, admin places). A feature part may name a capability with no lines: it is needed all the same
 * (a payments handler).
 */
function derivedLines(plugin: ShadePlugin): Partial<Record<CapabilityName, string[]>> {
  const routes = plugin.server?.routes ?? []
  const found: Partial<Record<CapabilityName, string[]>> = {}
  const add = (name: CapabilityName, lines: readonly string[], always = false) => {
    if (!lines.length && !always) return
    found[name] = [...(found[name] ?? []), ...lines]
  }
  add('http', routes.map(routeLine))
  add('users', routes.filter(route => routeAuthKind(route) === 'user').map(userRouteLine))
  add('live', routes.filter(route => route.live !== undefined).map(route => `${route.method} ${route.path}`))
  add('users', sharedUserRolesOf(plugin).map(role => `shared role ${role}`))
  add('schedule', (plugin.schedules ?? []).map(scheduleLine))
  add('process', (plugin.processes ?? []).map(process => process.name))
  add('allowedSources', (['site', 'admin'] as const).flatMap(side => Object.entries(plugin.allowedSources?.[side] ?? {})
    .flatMap(([kind, sources]) => (sources as readonly string[] | undefined ?? []).map(source => `${side} ${kind} ${source}`))))
  add('sharedCollections', [...(plugin.shares?.collections ?? [])])
  for (const part of manifestParts()) {
    for (const [name, lines] of Object.entries(part.capabilityLines?.(plugin) ?? {}) as [CapabilityName, string[] | undefined][]) {
      if (lines) add(name, lines, true)
    }
  }
  return found
}

/** What the manifest's parts need, as capabilities with their lines (each required), for the build and start checks. */
export function derivedCapabilities(plugin: ShadePlugin): ResolvedCapabilities {
  const derived: ResolvedCapabilities = {}
  const found = derivedLines(plugin)
  for (const name of CAPABILITY_NAMES) {
    const lines = found[name]
    if (lines) derived[name] = { need: 'required', params: {}, lines: normalLines(lines) }
  }
  return derived
}

/** The lines the manifest's parts give one capability: a definition's `lines` starts from them. */
export function derivedLinesOf(plugin: ShadePlugin, name: CapabilityName): string[] {
  return normalLines(derivedLines(plugin)[name] ?? [])
}

// ── Resolving a declaration ─────────────────────────────────────────────────────────────────────────────────────

/**
 * What is wrong with a declaration's shape, before trust: not an object, a capability this SHADE doesn't know, a
 * `need` that is neither `required` nor `optional`, one that cannot be optional, or parameters its definition refuses
 * (strict: unknown parameters are refused, never ignored).
 */
export function capabilityDeclarationProblems(declaration: unknown): string[] {
  if (declaration === undefined) return []
  if (!isPlainObject(declaration)) return ['capabilities must be { <capability>: { need, …parameters } }']
  const problems: string[] = []
  for (const [name, entry] of Object.entries(declaration)) {
    const definition = capabilityDefinition(name)
    if (!definition) {
      problems.push(`capabilities.${name} is not a capability this SHADE knows`)
      continue
    }
    if (!isPlainObject(entry)) {
      problems.push(`capabilities.${name} must be an object ({} when it has no parameters)`)
      continue
    }
    const { need, ...params } = entry
    if (need !== undefined && need !== 'required' && need !== 'optional') problems.push(`capabilities.${name}.need must be required or optional`)
    if (need === 'optional' && definition.canBeOptional === false) problems.push(`capabilities.${name} cannot be optional: what needs it always runs`)
    const parsed = definition.params.safeParse(params)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`capabilities.${name}${issue.path.length ? `.${issue.path.join('.')}` : ''}: ${issue.message}`)
    }
  }
  return problems
}

/**
 * A declaration resolved: each entry parsed by its definition's schema (strict), with its lines from `def.lines`,
 * normalised. Throws an Error listing every problem (`capabilityDeclarationProblems`). Defaults to the manifest's own
 * `capabilities`; the plugin is what the lines are read from.
 */
export function resolveCapabilities(plugin: ShadePlugin, declaration: unknown = plugin.capabilities): ResolvedCapabilities {
  const problems = capabilityDeclarationProblems(declaration)
  if (problems.length) throw new Error(`Plugin "${plugin.name}" has an invalid capabilities declaration:\n- ${problems.join('\n- ')}`)
  const resolved: ResolvedCapabilities = {}
  const entries = (declaration ?? {}) as Record<string, Record<string, unknown> | undefined>
  for (const name of CAPABILITY_NAMES) {
    const entry = entries[name]
    if (!entry) continue
    const definition = capabilityDefinition(name)!
    const { need, ...rest } = entry
    const params = definition.params.parse(rest) as never
    resolved[name] = {
      need: need === 'optional' ? 'optional' : 'required',
      params: normalValue(params) as Record<string, unknown>,
      lines: normalLines(definition.lines(plugin, params))
    }
  }
  return resolved
}

/** What `derived` has that `declared` leaves out: capabilities, and lines of capabilities both have. */
export function capabilitiesBeyond(derived: ResolvedCapabilities, declared: ResolvedCapabilities | null | undefined): ResolvedCapabilities {
  const beyond: ResolvedCapabilities = {}
  for (const name of CAPABILITY_NAMES) {
    const needed = derived[name]
    if (!needed) continue
    const have = declared?.[name]
    if (!have) {
      beyond[name] = { ...needed, lines: [...needed.lines] }
      continue
    }
    const known = new Set(have.lines)
    const lines = needed.lines.filter(line => !known.has(line))
    if (lines.length) beyond[name] = { ...needed, lines }
  }
  return beyond
}

/** True when there is any capability in the list. */
export const hasCapabilities = (capabilities: ResolvedCapabilities): boolean => CAPABILITY_NAMES.some(name => capabilities[name])

/** Capabilities in one line, for errors and logs: `http GET /hello (public); users route GET /mine`. */
export const describeCapabilities = (capabilities: ResolvedCapabilities): string =>
  CAPABILITY_NAMES.filter(name => capabilities[name]).map(name => capabilities[name]!.lines.length ? `${name} ${capabilities[name]!.lines.join(', ')}` : name).join('; ')

/** What a build needs added to the declaration, a sentence each: "its manifest needs the http capability for …: add capabilities.http". */
export function missingCapabilityMessages(missing: ResolvedCapabilities): string[] {
  return CAPABILITY_NAMES.filter(name => missing[name]).map((name) => {
    const lines = missing[name]!.lines
    return lines.length
      ? `its manifest needs the ${name} capability for ${lines.join(', ')}: add capabilities.${name}`
      : `its manifest needs the ${name} capability: add capabilities.${name}`
  })
}

// ── Trust and this SHADE ────────────────────────────────────────────────────────────────────────────────────────

/** This instance as `validateCapabilities` sees it when nothing else is known: no orchestrator. */
export const DEFAULT_CAPABILITY_ENVIRONMENT: CapabilityEnvironment = { orchestrator: 'none' }

/** What `judgeCapability` decides for one capability: active, skipped (optional) or refused (required), and why. */
export type CapabilityVerdict
  = | { state: 'active' }
    | { state: 'skipped', reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[] }
    | { state: 'refused', reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[] }

/**
 * One capability against the plugin's trust and this instance (plugin platform design §3.5):
 * - a capability or parameter this SHADE doesn't know, or an optional one that cannot be: refused (`invalid`);
 * - its "allowed for" excludes the trust: refused when required, in one sentence (`capabilityRefusal`), else skipped
 *   (`trust`);
 * - its definition's `trustProblems` are not empty: refused with them when required, else skipped (`invalid`);
 * - this SHADE does not offer it yet: refused when required, else skipped (`unavailable`);
 * - otherwise active. Whether an admin left an optional one off is the instance's record (`plugin_capabilities`).
 * `plugin` names the plugin in the sentences.
 */
export function judgeCapability(name: string, entry: ResolvedCapability, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT, plugin = 'The plugin'): CapabilityVerdict {
  const definition = capabilityDefinition(name)
  if (!definition || !isCapabilityName(name)) return { state: 'refused', reason: 'invalid', sentences: [`${plugin} asks for "${name}", a capability this SHADE does not know`] }
  const parsed = definition.params.safeParse(entry.params)
  if (!parsed.success) {
    return { state: 'refused', reason: 'invalid', sentences: [`${plugin} declares the ${name} capability with parameters this SHADE does not know: ${parsed.error.issues.map(issue => issue.message).join('; ')}`] }
  }
  const optional = entry.need === 'optional'
  const mayBeOptional = typeof definition.canBeOptional === 'function' ? definition.canBeOptional(entry.lines) : definition.canBeOptional
  if (optional && !mayBeOptional) return { state: 'refused', reason: 'invalid', sentences: [`${plugin} declares the ${name} capability as optional, and it cannot be`] }
  const verdict = (reason: Exclude<CapabilitySkipReason, 'admin'>, sentences: string[]): CapabilityVerdict =>
    optional ? { state: 'skipped', reason, sentences } : { state: 'refused', reason, sentences }
  if (definition.allowedFor !== 'both' && definition.allowedFor !== trust) {
    return verdict('trust', [capabilityRefusal(plugin, name, definition.allowedFor === 'trusted' ? 'trusted-only' : 'untrusted-only', 'en')])
  }
  const problems = definition.trustProblems?.(parsed.data as never, entry.lines, trust) ?? []
  if (problems.length) return verdict('invalid', problems.map(problem => `${plugin}: ${problem}`))
  if (!definition.available(env)) {
    if (name === 'sideContainer' && env.orchestrator === 'none') {
      const containers = (parsed.data as { containers?: Record<string, { image: string }> }).containers ?? {}
      return verdict('unavailable', [`${capabilityRefusal(plugin, name, 'run-by-hand', 'en')}: ${Object.values(containers).map(container => container.image).join(', ')}`])
    }
    return verdict('unavailable', [capabilityRefusal(plugin, name, 'unavailable', 'en')])
  }
  // Capability settings (§3.4): users needs user accounts on, as email needs email and payments payments set up.
  if (name === 'users' && env.usersOn === false) return verdict('unavailable', [capabilityRefusal(plugin, name, 'not-set-up', 'en')])
  return { state: 'active' }
}

/**
 * Checks a declaration against the plugin's trust and this instance, each capability as `judgeCapability` does: the
 * sentences that refuse it (any refuses the install), what is skipped and why, and what is active.
 */
export function validateCapabilities(resolved: ResolvedCapabilities, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT, plugin = 'The plugin'): CapabilityValidation {
  const result: CapabilityValidation = { refused: [], skipped: [], active: [] }
  for (const [name, entry] of Object.entries(resolved) as [CapabilityName, ResolvedCapability | undefined][]) {
    if (!entry) continue
    const verdict = judgeCapability(name, entry, trust, env, plugin)
    if (verdict.state === 'refused') result.refused.push(...verdict.sentences)
    else if (verdict.state === 'skipped') result.skipped.push({ name, reason: verdict.reason })
    else result.active.push(name)
  }
  return result
}

/**
 * The problems of a manifest's `capabilities` for a plugin of this trust, as `validatePlugin` reports them: its shape
 * (`capabilityDeclarationProblems`), what `validateCapabilities` refuses, and its data declarations (`dataProblems`).
 */
export function capabilityProblems(plugin: ShadePlugin, trust: PluginTrustLevel, env: CapabilityEnvironment = DEFAULT_CAPABILITY_ENVIRONMENT): string[] {
  if (plugin.capabilities === undefined) return []
  const shape = capabilityDeclarationProblems(plugin.capabilities)
  if (shape.length) return shape
  const resolved = resolveCapabilities(plugin)
  return [...validateCapabilities(resolved, trust, env, plugin.name).refused, ...dataProblems(plugin, resolved)]
}

/**
 * The data declarations' problems (§3.6): a capability that keeps something about a person names a retention kind,
 * every retention kind named is one of the plugin's own (`retention`), and one that keeps other personal data
 * (`personal: 'person'`) has a personal data source of the plugin's named after the capability (`personalData`).
 */
export function dataProblems(plugin: ShadePlugin, resolved: ResolvedCapabilities): string[] {
  const parts = plugin as unknown as { retention?: unknown, personalData?: unknown }
  const keys = (list: unknown) => new Set((Array.isArray(list) ? list : []).map(item => (isPlainObject(item) ? item.key : undefined)))
  const kinds = keys(parts.retention)
  const sources = keys(parts.personalData)
  const problems: string[] = []
  for (const name of CAPABILITY_NAMES) {
    const entry = resolved[name]
    const data = entry ? capabilityDefinition(name)?.data?.(entry.params as never) : undefined
    if (!data) continue
    if (data.personal !== 'none' && !data.retention) problems.push(`capabilities.${name}.data keeps something about a person: name one of the plugin's own retention kinds`)
    if (data.retention && !kinds.has(data.retention)) problems.push(`capabilities.${name}.data.retention "${data.retention}" is not one of the plugin's own retention kinds`)
    if (data.personal === 'person' && !sources.has(name)) problems.push(`capabilities.${name}.data keeps personal data: the plugin's personalData needs a source named "${name}"`)
  }
  return problems
}

// ── Updates ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What an update asks for beyond what was agreed to (decision 0008 point 2), as `<capability>: <what>`; empty when it
 * asks nothing again: a new capability, a new line (route, host, schedule, role, ability, table…), an optional one made
 * required, and what the definition calls wider (more memory, a higher quota). Taking something away asks nothing, and
 * neither does the entry for information (`adminPlaces`).
 */
export function asksForMore(prev: ResolvedCapabilities, next: ResolvedCapabilities): string[] {
  const more: string[] = []
  for (const name of CAPABILITY_NAMES) {
    const after = next[name]
    if (!after || name === 'adminPlaces') continue
    const before = prev[name]
    if (!before) {
      more.push(`${name}: new`)
      continue
    }
    const known = new Set(before.lines)
    for (const line of after.lines) if (!known.has(line)) more.push(`${name}: ${line}`)
    if (before.need === 'optional' && after.need === 'required') more.push(`${name}: now required`)
    for (const wider of capabilityDefinition(name)?.wider?.(before.params as never, after.params as never) ?? []) more.push(`${name}: ${wider}`)
  }
  return more
}

/**
 * What is wider in a data declaration (§3.4): keeping something about a person where nothing was kept, other personal
 * data where only users' rows were, or another retention kind. Each data-keeping capability's `wider` adds it.
 */
export function widerCapabilityData(prev: CapabilityData | undefined, next: CapabilityData | undefined): string[] {
  if (!prev || !next) return []
  const more: string[] = []
  if (prev.personal === 'none' && next.personal !== 'none') more.push(`keeps data about a person (${next.personal})`)
  if (prev.personal === 'user' && next.personal === 'person') more.push('keeps other personal data')
  if (next.retention !== prev.retention) more.push(`kept under the retention kind ${next.retention ?? 'none'}`)
  return more
}

/** The capabilities an update asks again for (`asksForMore`), by name, in the consent's order. */
export function capabilitiesAskingAgain(prev: ResolvedCapabilities, next: ResolvedCapabilities): CapabilityName[] {
  const names = new Set(asksForMore(prev, next).map(item => item.slice(0, item.indexOf(':'))))
  return CAPABILITY_NAMES.filter(name => names.has(name))
}

/** The plain sentence that refuses (or explains skipping) a capability, in English or Dutch (§3.5). */
export function capabilityRefusal(plugin: string, capability: CapabilityName, why: CapabilityRefusalReason, locale: CapabilityLocale): string {
  if (locale === 'nl') {
    switch (why) {
      case 'trusted-only': return `${plugin} vraagt de mogelijkheid ${capability}, die alleen een vertrouwde plugin krijgt`
      case 'untrusted-only': return `${plugin} vraagt de mogelijkheid ${capability}, die alleen niet-vertrouwde plugins krijgen`
      case 'unavailable': return `${plugin} vraagt de mogelijkheid ${capability}, die deze SHADE nog niet biedt`
      case 'run-by-hand': return `${plugin} vraagt de mogelijkheid ${capability}, die deze SHADE nog niet biedt: start de container zelf`
      case 'not-set-up': return `${plugin} vraagt de mogelijkheid ${capability}, die eerst ingesteld moet zijn: zet gebruikersaccounts aan`
    }
  }
  switch (why) {
    case 'trusted-only': return `${plugin} requires the ${capability} capability, which needs a trusted plugin`
    case 'untrusted-only': return `${plugin} requires the ${capability} capability, which only untrusted plugins have`
    case 'unavailable': return `${plugin} requires ${capability}, which this SHADE does not offer yet`
    case 'run-by-hand': return `${plugin} requires ${capability}, which this SHADE does not offer yet: run its container by hand`
    case 'not-set-up': return `${plugin} requires the ${capability} capability, which needs setting up first: switch user accounts on`
  }
}

/** Why the `network` capability doesn't cover a call: the kernel's own refusal reasons (`kernel/outbound.ts`). */
export type NetworkRefusalReason = OutboundRefusalReason

const NETWORK_WHY: Record<NetworkRefusalReason, Record<CapabilityLocale, string>> = {
  address: { en: 'not an address it may call', nl: 'geen adres dat hij mag aanroepen' },
  scheme: { en: 'https only', nl: 'alleen https' },
  port: { en: 'only the default port of a declared host', nl: 'alleen de standaardpoort van een opgegeven host' },
  host: { en: 'not a declared host', nl: 'geen opgegeven host' },
  internal: { en: 'it points into the server\'s own network', nl: 'die wijst naar het eigen netwerk van de server' },
  redirects: { en: 'more than 5 redirects, or one it may not follow', nl: 'meer dan 5 doorverwijzingen, of een die hij niet mag volgen' }
}

/**
 * The plain sentence that refuses one outgoing call, the run-time refusal's words with the address (scheme and host
 * only): "The website plugin does not have the network capability for https://evil.example (not a declared host)".
 * Dutch: "De plugin website heeft de mogelijkheid network niet voor https://evil.example (geen opgegeven host)".
 */
export function networkRefusal(plugin: string, target: string, why: NetworkRefusalReason, locale: CapabilityLocale): string {
  return locale === 'nl'
    ? `De plugin ${plugin} heeft de mogelijkheid network niet voor ${target} (${NETWORK_WHY[why].nl})`
    : `The ${plugin} plugin does not have the network capability for ${target} (${NETWORK_WHY[why].en})`
}

// ── Packages built before ───────────────────────────────────────────────────────────────────────────────────────

/** The kinds of a server package's signed `abilities` (decision 0008, before the declaration), in their old order. */
export const LEGACY_ABILITY_KINDS = ['visitorRoutes', 'visitorGroups', 'visitorTables', 'personalData', 'formSubmissions', 'publicRoutes', 'readRoutes', 'rebuilds', 'outsideSources', 'jobs', 'uses', 'sharedCollections', 'sharedVisitorGroups'] as const
export type LegacyAbilityKind = (typeof LEGACY_ABILITY_KINDS)[number]

/** How one name of an old kind becomes capability lines (§3.3). */
const FROM_ABILITY: Record<Exclude<LegacyAbilityKind, 'uses'>, (name: string) => [CapabilityName, string][]> = {
  publicRoutes: name => [['http', `${name} (public)`]],
  visitorRoutes: (name) => {
    const match = /^(\S+ \S+)(?: \((.+)\))?$/.exec(name)
    const route = match?.[1] ?? name
    const ability = match?.[2]
    return [['http', `${route} (user${ability ? `: ${ability}` : ''})`], ['users', `route ${name}`]]
  },
  // Signed before the rename: a role's line `manager assigns staff` is today's `manager can give staff` (decision 0011).
  visitorGroups: name => [['users', `role ${name.replace(/^([^ ]+) assigns ([^ ]+)$/, '$1 can give $2')}`]],
  visitorTables: name => [['users', `table ${name}`]],
  sharedVisitorGroups: name => [['users', `shared role ${name}`]],
  personalData: name => [['personalData', name]],
  formSubmissions: name => [['forms', name]],
  readRoutes: name => [['content', name]],
  rebuilds: name => [['rebuild', name]],
  outsideSources: name => [['allowedSources', name]],
  jobs: name => [['schedule', name]],
  sharedCollections: name => [['sharedCollections', name]]
}

/**
 * An old server package's signed `abilities` (by kind) read as capabilities (§3.3), each required: `publicRoutes` →
 * `http`; `visitorRoutes`, `visitorGroups`, `visitorTables` and `sharedVisitorGroups` → `users` (user routes also as
 * `http` lines); `jobs` → `schedule`; `readRoutes` → `content`; `rebuilds` → `rebuild`; `formSubmissions` → `forms`;
 * `outsideSources` → `allowedSources`; `personalData` and `sharedCollections` keep their names. `uses` is no
 * capability: a package's uses are read beside it.
 */
export function capabilitiesFromAbilities(abilities: Readonly<Record<string, readonly string[] | undefined>>): ResolvedCapabilities {
  const lines: Partial<Record<CapabilityName, string[]>> = {}
  for (const kind of LEGACY_ABILITY_KINDS) {
    if (kind === 'uses') continue
    for (const name of abilities[kind] ?? []) {
      for (const [capability, line] of FROM_ABILITY[kind](name)) lines[capability] = [...(lines[capability] ?? []), line]
    }
  }
  const resolved: ResolvedCapabilities = {}
  for (const name of CAPABILITY_NAMES) {
    const found = lines[name]
    if (found) resolved[name] = { need: 'required', params: {}, lines: normalLines(found) }
  }
  return resolved
}

/**
 * The old kind and name a capability's line was in (`capabilitiesFromAbilities` backwards), or null for what the old
 * list never said (session and token routes, admin places, payments): a package built before the declaration is
 * compared in its own terms, so it loads while its manifest does nothing its list leaves out.
 */
export function legacyAbilityOf(capability: CapabilityName, line: string): [LegacyAbilityKind, string] | null {
  switch (capability) {
    case 'http': {
      const match = /^(\S+ \S+) \((public|user|user: .+)\)$/.exec(line)
      if (!match) return null
      if (match[2] === 'public') return ['publicRoutes', match[1]!]
      return ['visitorRoutes', match[2] === 'user' ? match[1]! : `${match[1]} (${match[2]!.slice('user: '.length)})`]
    }
    case 'users': {
      for (const [prefix, kind] of [['shared role ', 'sharedVisitorGroups'], ['route ', 'visitorRoutes'], ['role ', 'visitorGroups'], ['table ', 'visitorTables']] as const) {
        if (line.startsWith(prefix)) return [kind, kind === 'visitorGroups' ? line.slice(prefix.length).replace(/^([^ ]+) can give ([^ ]+)$/, '$1 assigns $2') : line.slice(prefix.length)]
      }
      return null
    }
    case 'schedule': return ['jobs', line.replace(/ \((?:every|cron) [^)]+\)$/, '')]
    case 'personalData': return ['personalData', line]
    case 'forms': return ['formSubmissions', line]
    case 'content': return ['readRoutes', line]
    case 'rebuild': return ['rebuilds', line]
    case 'allowedSources': return ['outsideSources', line]
    case 'sharedCollections': return ['sharedCollections', line]
    default: return null
  }
}

/** Capabilities in the old kinds (`legacyAbilityOf` for each line), each list sorted and once, empty kinds left out. */
export function abilitiesOfCapabilities(capabilities: ResolvedCapabilities): Partial<Record<LegacyAbilityKind, string[]>> {
  const found: Partial<Record<LegacyAbilityKind, string[]>> = {}
  for (const name of CAPABILITY_NAMES) {
    for (const line of capabilities[name]?.lines ?? []) {
      const legacy = legacyAbilityOf(name, line)
      if (legacy) found[legacy[0]] = [...(found[legacy[0]] ?? []), legacy[1]]
    }
  }
  const normal: Partial<Record<LegacyAbilityKind, string[]>> = {}
  for (const kind of LEGACY_ABILITY_KINDS) {
    const names = found[kind]
    if (names?.length) normal[kind] = normalLines(names)
  }
  return normal
}

/** The sandbox's own kv before the declaration (§3.8): 10 000 keys of at most 256 KB each, nothing about a person. */
export const LEGACY_KV_PARAMS = { data: { personal: 'none' as const, purpose: 'Its own data' }, maxKeys: 10_000, maxValueBytes: 256 * 1024 }

/** The `kv` capability's limits in words, for the consent (a higher quota asks again through its `wider`). */
export const kvWords = (params: { maxKeys?: number, maxValueBytes?: number }): string[] => [
  `at most ${params.maxKeys ?? LEGACY_KV_PARAMS.maxKeys} keys`,
  `values of at most ${Math.round((params.maxValueBytes ?? LEGACY_KV_PARAMS.maxValueBytes) / 1024)} KB`
]

/** What an old sandbox package carried beside its list: its routes and admin pages (on its consent before). */
export interface LegacySandboxFile {
  capabilities: readonly string[]
  network?: { hosts: readonly string[] }
  routes?: readonly { method: string, path: string, auth: string, cache?: unknown }[]
  adminPages?: readonly { title: { en: string } }[]
}

/**
 * An old sandbox package's capabilities (`content:read`, `email:send`, `network:request`) read as capabilities (§3.8),
 * each required: `content:read` → `content`, `email:send` → `email`, `network:request` with `network.hosts` →
 * `network.hosts`, and `kv` always, with today's limits, so old packages keep their kv. Its routes and admin pages,
 * which its consent always listed, become `http` and `adminPages`.
 */
export function capabilitiesFromLegacyFile(file: LegacySandboxFile): ResolvedCapabilities {
  const found: ResolvedCapabilities = {}
  const routes = file.routes ?? []
  if (routes.length) found.http = { need: 'required', params: {}, lines: normalLines(routes.map(routeLine)) }
  found.kv = { need: 'required', params: normalValue(LEGACY_KV_PARAMS) as Record<string, unknown>, lines: [] }
  if (file.capabilities.includes('network:request')) {
    const hosts = normalLines(file.network?.hosts ?? [])
    found.network = { need: 'required', params: { hosts }, lines: hosts }
  }
  if (file.capabilities.includes('email:send')) found.email = { need: 'required', params: {}, lines: [] }
  if (file.capabilities.includes('content:read')) found.content = { need: 'required', params: {}, lines: [] }
  if (file.adminPages?.length) found.adminPages = { need: 'required', params: {}, lines: normalLines(file.adminPages.map(page => page.title.en)) }
  const ordered: ResolvedCapabilities = {}
  for (const name of CAPABILITY_NAMES) if (found[name]) ordered[name] = found[name]
  return ordered
}

/** The sandbox bridge's names for the capabilities it checks, as old sandbox packages list them. */
export const SANDBOX_CAPABILITY_OF: Partial<Record<CapabilityName, string>> = { content: 'content:read', email: 'email:send', network: 'network:request' }

/**
 * The capability settings each capability needs set up before a plugin that has it is switched on, and that cannot stop
 * while a plugin that is on needs it (capability settings, decision 0008 point 1, plugin platform design §3.4): email,
 * payments, and user accounts (`user-accounts`) for `users`. A plugin that
 * declares `users` optional works without them, the capability skipped until they are on.
 */
export const CAPABILITY_SETTINGS: Partial<Record<CapabilityName, string>> = { email: 'email', payments: 'payments', users: 'user-accounts' }

/**
 * The capability settings a declaration needs (decision 0008 point 1): those of its required
 * capabilities, and of optional ones only while they are active.
 */
export function settingsOfCapabilities(capabilities: PluginCapabilities | ResolvedCapabilities | undefined, active: readonly string[] = []): string[] {
  if (!capabilities) return []
  return CAPABILITY_NAMES.filter((name) => {
    const entry = (capabilities as Readonly<Record<string, { need?: CapabilityNeed } | undefined>>)[name]
    return !!entry && !!CAPABILITY_SETTINGS[name] && (entry.need !== 'optional' || active.includes(name))
  }).map(name => CAPABILITY_SETTINGS[name]!)
}

// ── At run time ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How a capability is checked at run time for the plugin a context was made for; the plugin manager sets it. It
 * refuses (FORBIDDEN) a plugin that does not have the capability active, and otherwise gives the parameters the plugin
 * declared for it (normalised, as resolved), or null for core's own contexts.
 */
export type CapabilityCheck = (ctx: ServiceContext, capability: CapabilityName) => Promise<Record<string, unknown> | null>

let capabilityCheck: CapabilityCheck | null = null

/**
 * Sets the run-time check (the plugin manager's `activeCapabilityParams`, which reads each plugin's states and
 * declaration). The providers behind a capability sit in lower layers than the plugin manager, so they call
 * `requireCapability` here.
 */
export function setCapabilityCheck(check: CapabilityCheck | null): void {
  capabilityCheck = check
}

/**
 * Refuses (FORBIDDEN) a plugin's context the capability it does not have (decision 0008): every provider behind a
 * capability starts with it (email, payments, kv). Resolves to the parameters the plugin declared for it, which a
 * provider with quotas reads them from (kv's `maxKeys`), or null for core's own contexts. Deny by default: without the
 * plugin manager's check (`setCapabilityCheck`, at import of `features/plugin-manager/server/capabilities`), a plugin's
 * context is refused, never let through; core's own contexts pass (scripts).
 */
export async function requireCapability(ctx: ServiceContext, capability: CapabilityName): Promise<Record<string, unknown> | null> {
  if (capabilityCheck) return capabilityCheck(ctx, capability)
  if (pluginOfContext(ctx)) throw new Error(`No capability check is installed, so the ${capability} capability can't be checked: load the plugin manager's capabilities (shade/exports/core)`)
  return null
}

/** A capability's parameters in words (`CapabilityDefinition.words`), or none when they don't parse. */
export function capabilityWords(name: string, params: Record<string, unknown>): string[] {
  const definition = capabilityDefinition(name)
  const parsed = definition?.params.safeParse(params)
  return definition?.words && parsed?.success ? definition.words(parsed.data as never) : []
}
