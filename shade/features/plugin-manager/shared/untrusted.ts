import * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'
import { MAX_ROUTE_CACHE_SECONDS, routeCacheProblems } from '../../../kernel/plugins/define.ts'
import { EVENT_NAME } from '../../events/shared/index.ts'
import { PluginChangelog, type PluginChangelogEntry } from './changelog.ts'
import { AcceptedCapabilities, PluginCapabilitiesShape, type CapabilityConsent } from './capabilities.ts'

/*
 * Untrusted plugins (decision 0007): a sandbox package, one JSON file with the manifest and the code, run in the
 * sandbox. Browser-safe: the Plugins screen checks a file with the same schema before it is sent.
 */

/**
 * The sandbox's names for what an untrusted plugin's declaration gives it beyond kv (decision 0008), as the consent,
 * the Plugins screen and the audit list them (each definition's `sandboxName`). Its settings need no capability.
 */
export const SANDBOX_CAPABILITIES = ['content:read', 'email:send', 'kv', 'network:request'] as const
export const SandboxCapability = z.enum(SANDBOX_CAPABILITIES)
export type SandboxCapability = z.infer<typeof SandboxCapability>

/**
 * The sandbox package's format version (decision 0051): 2 hears events by name in `on`. A file of another version, or
 * none, is refused. The version is part of the signed file.
 */
export const SANDBOX_FORMAT_VERSION = 2

/** The most events a sandbox package hears, as a trusted plugin's subscriptions (`PLUGIN_SUBSCRIPTION_MAX`). */
export const MAX_SANDBOX_EVENTS = 50

/** The largest sandbox package SHADE accepts (manifest and code). */
export const MAX_SANDBOX_PACKAGE_BYTES = 1024 * 1024

const Name = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)
const Text = (max: number) => z.string().trim().min(1).max(max)

/** Settings an untrusted plugin may declare: simple fields, edited on the Plugins screen. */
const SettingBase = {
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, 'Use letters and digits, starting with a letter'),
  label: Text(80),
  help: Text(300).optional(),
  required: z.boolean().optional()
}
export const SandboxSettingField = z.discriminatedUnion('kind', [
  z.object({ ...SettingBase, kind: z.literal('text'), maxLength: z.number().int().min(1).max(2000).optional(), defaultValue: z.string().max(2000).optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('textarea'), maxLength: z.number().int().min(1).max(10_000).optional(), defaultValue: z.string().max(10_000).optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('email'), defaultValue: z.email().optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('url'), defaultValue: z.url().optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('number'), min: z.number().optional(), max: z.number().optional(), defaultValue: z.number().optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('money'), min: z.number().int().optional(), max: z.number().int().optional(), defaultValue: z.number().int().optional() }).strict(),
  z.object({ ...SettingBase, kind: z.literal('toggle'), defaultValue: z.boolean().optional() }).strict(),
  z.object({
    ...SettingBase,
    kind: z.literal('select'),
    options: z.array(z.object({ label: Text(80), value: Text(80) }).strict()).min(1).max(50),
    defaultValue: z.string().optional()
  }).strict()
])
export type SandboxSettingField = z.infer<typeof SandboxSettingField>

/** A text in the admin's languages: English always, Dutch when given (English otherwise). */
const AdminText = (max: number) => z.object({ en: Text(max), nl: Text(max).optional() }).strict()

/**
 * An admin page described with fields (decision 0007): a form SHADE renders in the admin, for admins. What is saved
 * is kept in the plugin's own kv under `admin:<slug>`, where its code reads it.
 */
export const SandboxAdminPage = z.object({
  slug: Name,
  title: AdminText(60),
  description: AdminText(300).optional(),
  icon: z.string().regex(/^i-lucide-[a-z0-9-]+$/, 'Use a Lucide icon such as i-lucide-star').optional(),
  fields: z.array(SandboxSettingField).min(1).max(30)
}).strict()
export type SandboxAdminPage = z.infer<typeof SandboxAdminPage>

/** The kv key an admin page's values are kept under. */
export const adminPageKey = (slug: string) => `admin:${slug}`

export const SandboxRoute = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().regex(/^\/(?:[a-z0-9_-]+|:[a-zA-Z][a-zA-Z0-9]*)(?:\/(?:[a-z0-9_-]+|:[a-zA-Z][a-zA-Z0-9]*))*$|^\/$/, 'Use a path such as /forecast or /items/:id').max(200),
  /** `public`: visitors (public role, /api/v1/account/<name>/…). `session`: signed-in editors (/api/plugins/<name>/…). */
  auth: z.enum(['public', 'session']),
  rateLimit: z.object({ limit: z.number().int().min(1).max(10_000), windowMs: z.number().int().min(1000).max(24 * 60 * 60_000) }).strict().optional(),
  /**
   * Public `GET` routes only: how long caches may keep a 200 answer that sets no cookie (decision 0010 point 22), as a
   * trusted plugin's route's `cache`. SHADE sets the header; the plugin's own answer headers are never passed on.
   */
  cache: z.object({
    maxAgeSeconds: z.number().int().min(1).max(MAX_ROUTE_CACHE_SECONDS),
    staleWhileRevalidateSeconds: z.number().int().min(1).max(MAX_ROUTE_CACHE_SECONDS).optional()
  }).strict().optional(),
  /**
   * `GET` routes only, with the `realtime` capability (decision 0008 point 12): the realtime topic of its answer, with
   * the route's `:params` as `{name}` (`order:{id}`). A page reading it asks again when the plugin says the topic
   * changed (`realtime.send` on the bridge).
   */
  realtime: z.string().regex(/^(?:[A-Za-z0-9:._-]|\{[a-zA-Z][a-zA-Z0-9]*\})+$/, 'A realtime topic is letters, digits, :._- and {param}').max(200).optional()
}).strict()
export type SandboxRoute = z.infer<typeof SandboxRoute>

/** The `{name}` placeholders of a sandbox route's realtime topic. */
export const realtimeTopicParams = (topic: string): string[] => [...topic.matchAll(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g)].map(match => match[1]!)

/** The shortest time between two runs of an untrusted plugin's schedule, by interval or cron (decision 0008 point 11.3). */
export const MIN_SANDBOX_SCHEDULE_MINUTES = 15
/** The most schedules an untrusted plugin may have (decision 0008 point 11.3). */
export const MAX_SANDBOX_SCHEDULES = 5
/** The longest interval: a week; anything rarer is a cron expression. */
const MAX_SANDBOX_INTERVAL_MINUTES = 7 * 24 * 60

/**
 * A schedule of an untrusted plugin (decision 0008 point 11): its name, and every so many minutes or a five-field cron
 * expression, in `timeZone` or the site's. SHADE's worker posts to `/__shade/schedules/<name>` in the sandbox at
 * each due time. A cron expression's own check, that it never runs more often than every 15 minutes, is the server's
 * (`sandboxScheduleProblems`), so the admin's screens need no cron parser.
 */
export const SandboxSchedule = z.union([
  z.object({ name: Name, intervalMinutes: z.number().int().min(MIN_SANDBOX_SCHEDULE_MINUTES, `At most every ${MIN_SANDBOX_SCHEDULE_MINUTES} minutes`).max(MAX_SANDBOX_INTERVAL_MINUTES) }).strict(),
  z.object({ name: Name, cron: z.string().max(200), timeZone: z.string().max(100).optional() }).strict()
])
export type SandboxSchedule = z.infer<typeof SandboxSchedule>

/** The sandbox package (format 1), `<name>.shade-plugin.json`. */
export const SandboxPackageFile = z.object({
  format: z.literal(1),
  /** Version 2 (`SANDBOX_FORMAT_VERSION`), the only one SHADE reads. */
  formatVersion: z.literal(SANDBOX_FORMAT_VERSION, { error: `Only a sandbox package of formatVersion ${SANDBOX_FORMAT_VERSION} is read: build it again, with the events it hears in on` }),
  name: Name,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'Use a version such as 1.0.0').max(40),
  description: Text(300),
  author: Text(100).optional(),
  /** What changed in each version, newest first (`shared/changelog.ts`); covered by the signature. */
  changelog: PluginChangelog.optional(),
  /**
   * What it may do (decision 0008): the capabilities declaration, as a manifest's (`{ http: {}, kv: { data: … },
   * network: { hosts: [...] } }`), each checked against untrusted trust when installed.
   */
  capabilities: PluginCapabilitiesShape,
  settings: z.object({
    fields: z.array(SandboxSettingField).max(30),
    secrets: z.array(z.string()).max(30).default([])
  }).strict().optional(),
  routes: z.array(SandboxRoute).max(30).default([]),
  /**
   * The catalog events it hears (decision 0051), each by its full name, with the `subscribe` capability.
   * SHADE posts each, in its ids view (`{ id, name, subject, at, … }`, never its data), to `POST /__shade/events/<name>`
   * on the worker, again until the plugin answers 2xx.
   */
  on: z.array(z.string().regex(EVENT_NAME, 'Use an event\'s full name, such as entries.entry.published').max(200)).max(MAX_SANDBOX_EVENTS).default([]),
  /**
   * Whether it has its own health check (decision 0010 point 23): the worker asks `GET /__shade/health` every 5
   * minutes, with a 10-second limit, and expects `{ ok, note? }`. Left out, it has none.
   */
  health: z.boolean().optional(),
  /**
   * Its schedules (decision 0008 point 11), with the `schedule` capability: at most 5, none more often than every 15
   * minutes. The worker posts to `POST /__shade/schedules/<name>` at each due time, one run of each at a time, with
   * the sandbox's 10-second limit.
   */
  schedules: z.array(SandboxSchedule).max(MAX_SANDBOX_SCHEDULES, `At most ${MAX_SANDBOX_SCHEDULES} schedules`).default([]),
  /** Admin pages described with fields (decision 0007). */
  adminPages: z.array(SandboxAdminPage).max(5).default([]),
  /**
   * What it hands other plugins by name and key (decision 0009, a manifest's `contributes`): plain JSON, such as
   * components for the website editor; the loader checks its shape and the receiver its content.
   */
  contributes: z.record(z.string().max(64), z.record(z.string().max(64), z.json())).optional(),
  code: z.string().min(1).max(MAX_SANDBOX_PACKAGE_BYTES),
  /** Ed25519 over the file without this field, as canonical JSON, with the key named here (decision 0007). */
  signature: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use the key\'s name, such as rg-digital'),
    value: z.base64().max(200)
  }).strict().optional()
}).strict().superRefine((file, issue) => {
  const unique = (values: readonly string[], path: string) => {
    if (new Set(values).size !== values.length) issue.addIssue({ code: 'custom', path: [path], message: 'Listed twice', params: { key: 'pluginManager.errors.listedTwice' } })
  }
  unique(file.on, 'on')
  file.on.forEach((event, index) => {
    if (event.startsWith(`${file.name}.`)) issue.addIssue({ code: 'custom', path: ['on', index], message: `${event} is an event of the plugin itself` })
  })
  const fields = file.settings?.fields ?? []
  unique(fields.map(field => field.name), 'settings')
  for (const secret of file.settings?.secrets ?? []) {
    if (fields.find(field => field.name === secret)?.kind !== 'text') issue.addIssue({ code: 'custom', path: ['settings', 'secrets'], message: `"${secret}" must be a text setting` })
  }
  unique(file.adminPages.map(page => page.slug), 'adminPages')
  unique(file.schedules.map(schedule => schedule.name), 'schedules')
  file.adminPages.forEach((page, index) => unique(page.fields.map(field => field.name), `adminPages.${index}.fields`))
  const routes = file.routes.map(route => `${route.method} ${route.auth} ${route.path}`)
  unique(routes, 'routes')
  file.routes.forEach((route, index) => {
    if (route.auth === 'public' && !route.rateLimit) issue.addIssue({ code: 'custom', path: ['routes', index, 'rateLimit'], message: 'A public route needs a rate limit', params: { key: 'pluginManager.errors.publicRateLimit' } })
    // The same rule as a trusted plugin's routes: only public GET routes may be cached (decision 0010 point 22).
    for (const message of routeCacheProblems(route, route.cache)) issue.addIssue({ code: 'custom', path: ['routes', index, 'cache'], message })
    if (route.realtime !== undefined) {
      if (route.method !== 'GET' || route.auth !== 'public') issue.addIssue({ code: 'custom', path: ['routes', index, 'realtime'], message: 'Only a public GET route has realtime updates', params: { key: 'pluginManager.errors.realtimePublicGet' } })
      if (route.cache) issue.addIssue({ code: 'custom', path: ['routes', index, 'realtime'], message: 'A realtime route is never cached', params: { key: 'pluginManager.errors.realtimeNotCached' } })
      const params = route.path.split('/').filter(part => part.startsWith(':')).map(part => part.slice(1))
      for (const name of realtimeTopicParams(route.realtime)) {
        if (!params.includes(name)) issue.addIssue({ code: 'custom', path: ['routes', index, 'realtime'], message: `{${name}} is not one of the route's :params` })
      }
    }
  })
})
export type SandboxPackageFile = z.infer<typeof SandboxPackageFile>

/**
 * Who signed a sandbox package (decision 0007): a key this instance trusts, a key it does not know (counted as
 * unsigned), or nobody.
 */
export interface PluginSignatureStatus {
  status: 'trusted' | 'unknown' | 'unsigned'
  key: string | null
}

/** What the consent screen shows: what the plugin asks for, and what changed since the installed version. */
export interface PluginConsent {
  name: string
  version: string
  description: string
  author: string | null
  capabilities: SandboxCapability[]
  hosts: string[]
  routes: { method: string, path: string, auth: 'public' | 'session' }[]
  /** The events it hears. */
  on: string[]
  /** Admin pages it adds, by their English title. */
  adminPages: string[]
  /** The version installed now, if any. */
  installed: { version: string, capabilities: SandboxCapability[], hosts: string[], adminPages: string[] } | null
  /** Asks for more than the installed version: the admin consents again. */
  asksForMore: boolean
  /** The consent generated from its capabilities declaration (decision 0008), what the screen shows. */
  consent: CapabilityConsent
  signature: PluginSignatureStatus
  /** The installed version was signed with a trusted key and this one is not (or by another key): warned about. */
  losesSignature: boolean
  /** What changed since the installed version, newest first (`changelogBetween`). */
  changelog: PluginChangelogEntry[]
}

/** An untrusted plugin as the Plugins screen sees it, next to the catalog's `PluginInfo`. */
export interface UntrustedPluginInfo {
  author: string | null
  capabilities: SandboxCapability[]
  hosts: string[]
  installedAt: string
  /** Why the sandbox stopped it and switched it off: it used too much CPU or memory (decision 0007). */
  stoppedReason: string | null
  /** The trusted key it was signed with when it was installed, if any (decision 0007). */
  signedBy: string | null
}

export const InstallPluginInput = z.object({
  file: z.unknown(),
  /** The plugin's name, typed by the admin: the consent, to its required capabilities among the rest. */
  confirm: z.string().max(40),
  /** Its optional capabilities the admin switched on (or off) on the consent (decision 0008); off when not named. */
  accepted: AcceptedCapabilities.optional()
})
export type InstallPluginInput = z.infer<typeof InstallPluginInput>

export const RemoveUntrustedPluginInput = z.object({ confirm: z.string().max(40) })
export type RemoveUntrustedPluginInput = z.infer<typeof RemoveUntrustedPluginInput>

/** An untrusted plugin's admin page in the sidebar (plugins that are on). */
export interface UntrustedPluginPageLink {
  plugin: string
  slug: string
  title: { en: string, nl?: string }
  icon: string
}

/** An admin page with its fields and what was saved. */
export interface UntrustedPluginPage extends UntrustedPluginPageLink {
  description: { en: string, nl?: string } | null
  fields: SandboxSettingField[]
  values: Record<string, unknown>
  /** When the values were last written, null before the first save: the page sends it back with its save. */
  updatedAt: string | null
}

/** An admin page's values, with the `updatedAt` the page loaded: a save on a page someone else saved since is refused. */
export const SaveUntrustedPluginPageInput = z.object({ values: z.record(z.string(), z.unknown()), baseUpdatedAt: BaseUpdatedAt })
export type SaveUntrustedPluginPageInput = z.infer<typeof SaveUntrustedPluginPageInput>

export const UntrustedPluginSettings = z.object({ allowUntrusted: z.boolean() })
export type UntrustedPluginSettings = z.infer<typeof UntrustedPluginSettings>

/** Whether untrusted plugins are allowed, as the Plugins screen sees it: with the names of the keys this instance trusts. */
export interface UntrustedPluginSettingsInfo extends UntrustedPluginSettings {
  /** Sandbox packages signed with one of these install even while untrusted plugins are not allowed (decision 0007). */
  trustedKeys: string[]
}
