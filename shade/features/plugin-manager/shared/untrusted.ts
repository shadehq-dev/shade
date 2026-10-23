import * as z from 'zod'
import { MAX_ROUTE_CACHE_SECONDS, routeCacheProblems } from '../../../kernel/plugins/define'
import { AcceptedCapabilities, PluginCapabilitiesShape, type CapabilityConsent } from './capabilities'

/*
 * Untrusted plugins (decision 0007): a sandbox package, one JSON file with the manifest and the code, run in the
 * sandbox. Browser-safe: the Plugins screen checks a file with the same schema before it is sent.
 */

/**
 * What an untrusted plugin could ask for before the capabilities declaration (decision 0008): a sandbox package's list,
 * still read (`capabilitiesFromLegacyFile`), with its kv always there. Its settings need no capability.
 */
export const SANDBOX_CAPABILITIES = ['content:read', 'email:send', 'network:request'] as const
export const SandboxCapability = z.enum(SANDBOX_CAPABILITIES)
export type SandboxCapability = z.infer<typeof SandboxCapability>

/** Core events an untrusted plugin may hear: only about content that is public. */
export const SANDBOX_HOOKS = ['onEntryPublish', 'onEntryUnpublish', 'onPublish', 'onUnpublish'] as const
export const SandboxHook = z.enum(SANDBOX_HOOKS)
export type SandboxHook = z.infer<typeof SandboxHook>

/** The largest sandbox package SHADE accepts (manifest and code). */
export const MAX_SANDBOX_PACKAGE_BYTES = 1024 * 1024

const Name = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)
const Host = z.string().max(253).regex(/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/, 'Use a host name such as api.example.com')
  // A public name only: no IP address (its last part would be a number) and no names of the local network.
  .refine(host => !/\.\d+$/.test(host) && !/\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host), 'Use a public host name such as api.example.com, not an IP address or a local name')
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
  z.object({ ...SettingBase, kind: z.literal('toggle'), defaultValue: z.boolean().optional() }).strict(),
  z.object({
    ...SettingBase,
    kind: z.literal('select'),
    options: z.array(z.object({ label: Text(80), value: Text(80) }).strict()).min(1).max(50),
    defaultValue: z.string().optional()
  }).strict()
])
export type SandboxSettingField = z.infer<typeof SandboxSettingField>

/**
 * A field of a block built from existing blocks (decision 0007): what editors fill in. Text-like values can go into
 * the template's text as `{{name}}`; any value as a whole with `{ "$field": "name" }`.
 */
const BlockFieldBase = { ...SettingBase }
export const SandboxBlockField = z.discriminatedUnion('kind', [
  z.object({ ...BlockFieldBase, kind: z.literal('text'), maxLength: z.number().int().min(1).max(500).optional(), defaultValue: z.string().max(500).optional() }).strict(),
  z.object({ ...BlockFieldBase, kind: z.literal('textarea'), maxLength: z.number().int().min(1).max(5000).optional(), defaultValue: z.string().max(5000).optional() }).strict(),
  z.object({ ...BlockFieldBase, kind: z.literal('number'), min: z.number().optional(), max: z.number().optional(), defaultValue: z.number().optional() }).strict(),
  z.object({ ...BlockFieldBase, kind: z.literal('toggle'), defaultValue: z.boolean().optional() }).strict(),
  z.object({
    ...BlockFieldBase,
    kind: z.literal('select'),
    options: z.array(z.object({ label: Text(80), value: Text(80) }).strict()).min(1).max(50),
    defaultValue: z.string().optional()
  }).strict(),
  z.object({ ...BlockFieldBase, kind: z.literal('image') }).strict(),
  z.object({ ...BlockFieldBase, kind: z.literal('link') }).strict()
])
export type SandboxBlockField = z.infer<typeof SandboxBlockField>

/** A block built from existing blocks: its fields and its template, a tree of built-in blocks (checked on upload). */
export const SandboxBlock = z.object({
  name: Name,
  label: Text(60),
  description: Text(200).optional(),
  icon: z.string().regex(/^i-lucide-[a-z0-9-]+$/, 'Use a Lucide icon such as i-lucide-star').optional(),
  fields: z.array(SandboxBlockField).max(20).default([]),
  template: z.array(z.unknown()).min(1).max(20)
}).strict()
export type SandboxBlock = z.infer<typeof SandboxBlock>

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
  /** `public`: visitors (public role, /api/v1/user/<name>/…). `session`: signed-in editors (/api/plugins/<name>/…). */
  auth: z.enum(['public', 'session']),
  rateLimit: z.object({ limit: z.number().int().min(1).max(10_000), windowMs: z.number().int().min(1000).max(24 * 60 * 60_000) }).strict().optional(),
  /**
   * Public `GET` routes only: how long caches may keep a 200 answer that sets no cookie (decision 0010 point 22), as a
   * trusted plugin's route's `cache`. SHADE sets the header; the plugin's own answer headers are never passed on.
   */
  cache: z.object({
    maxAgeSeconds: z.number().int().min(1).max(MAX_ROUTE_CACHE_SECONDS),
    staleWhileRevalidateSeconds: z.number().int().min(1).max(MAX_ROUTE_CACHE_SECONDS).optional()
  }).strict().optional()
}).strict()
export type SandboxRoute = z.infer<typeof SandboxRoute>

/** The sandbox package (format 1), `<name>.shade-plugin.json`. */
export const SandboxPackageFile = z.object({
  format: z.literal(1),
  name: Name,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'Use a version such as 1.0.0').max(40),
  description: Text(300),
  author: Text(100).optional(),
  /**
   * What it may do (decision 0008): the capabilities declaration, as a manifest's (`{ http: {}, kv: { data: … },
   * network: { hosts: [...] } }`), each checked against untrusted trust when installed; or, in a package built before,
   * a list of `content:read`, `email:send` and `network:request` (with `network.hosts`).
   */
  capabilities: z.union([z.array(SandboxCapability).max(SANDBOX_CAPABILITIES.length), PluginCapabilitiesShape]).default([]),
  network: z.object({ hosts: z.array(Host).min(1).max(20) }).strict().optional(),
  settings: z.object({
    fields: z.array(SandboxSettingField).max(30),
    secrets: z.array(z.string()).max(30).default([])
  }).strict().optional(),
  routes: z.array(SandboxRoute).max(30).default([]),
  hooks: z.array(SandboxHook).max(SANDBOX_HOOKS.length).default([]),
  /**
   * Whether it has its own health check (decision 0010 point 23): the worker asks `GET /__shade/health` every 5
   * minutes, with a 10-second limit, and expects `{ ok, note? }`. Left out, it has none.
   */
  health: z.boolean().optional(),
  /** Blocks built from existing blocks, registered as `<name>.<block>` (decision 0007). */
  blocks: z.array(SandboxBlock).max(10).default([]),
  /** Admin pages described with fields (decision 0007). */
  adminPages: z.array(SandboxAdminPage).max(5).default([]),
  code: z.string().min(1).max(MAX_SANDBOX_PACKAGE_BYTES),
  /** Ed25519 over the file without this field, as canonical JSON, with the key named here (decision 0007). */
  signature: z.object({
    key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use the key\'s name, such as rg-digital'),
    value: z.base64().max(200)
  }).strict().optional()
}).strict().superRefine((file, issue) => {
  const unique = (values: readonly string[], path: string) => {
    if (new Set(values).size !== values.length) issue.addIssue({ code: 'custom', path: [path], message: 'Listed twice' })
  }
  unique(file.hooks, 'hooks')
  if (Array.isArray(file.capabilities)) {
    unique(file.capabilities, 'capabilities')
    if (file.capabilities.includes('network:request') && !file.network) {
      issue.addIssue({ code: 'custom', path: ['network'], message: 'network:request needs the hosts it may call' })
    }
    if (file.network && !file.capabilities.includes('network:request')) {
      issue.addIssue({ code: 'custom', path: ['capabilities'], message: 'Hosts are listed but network:request is not asked for' })
    }
  } else if (file.network) {
    // The declaration names its hosts itself: capabilities.network.hosts.
    issue.addIssue({ code: 'custom', path: ['network'], message: 'List the hosts in capabilities.network.hosts' })
  }
  const fields = file.settings?.fields ?? []
  unique(fields.map(field => field.name), 'settings')
  for (const secret of file.settings?.secrets ?? []) {
    if (fields.find(field => field.name === secret)?.kind !== 'text') issue.addIssue({ code: 'custom', path: ['settings', 'secrets'], message: `"${secret}" must be a text setting` })
  }
  unique(file.blocks.map(block => block.name), 'blocks')
  unique(file.adminPages.map(page => page.slug), 'adminPages')
  file.adminPages.forEach((page, index) => unique(page.fields.map(field => field.name), `adminPages.${index}.fields`))
  file.blocks.forEach((block, index) => unique(block.fields.map(field => field.name), `blocks.${index}.fields`))
  const routes = file.routes.map(route => `${route.method} ${route.auth} ${route.path}`)
  unique(routes, 'routes')
  file.routes.forEach((route, index) => {
    if (route.auth === 'public' && !route.rateLimit) issue.addIssue({ code: 'custom', path: ['routes', index, 'rateLimit'], message: 'A public route needs a rate limit' })
    // The same rule as a trusted plugin's routes: only public GET routes may be cached (decision 0010 point 22).
    for (const message of routeCacheProblems(route, route.cache)) issue.addIssue({ code: 'custom', path: ['routes', index, 'cache'], message })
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
  hooks: SandboxHook[]
  /** Blocks it adds for editors (built from existing blocks), by label. */
  blocks: string[]
  /** Admin pages it adds, by their English title. */
  adminPages: string[]
  /** The version installed now, if any. */
  installed: { version: string, capabilities: SandboxCapability[], hosts: string[], blocks: string[], adminPages: string[] } | null
  /** Asks for more than the installed version: the admin consents again. */
  asksForMore: boolean
  /** The consent generated from its capabilities declaration (decision 0008), what the screen shows. */
  consent: CapabilityConsent
  signature: PluginSignatureStatus
  /** The installed version was signed with a trusted key and this one is not (or by another key): warned about. */
  losesSignature: boolean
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
  confirmName: z.string().max(40),
  /** Its optional capabilities the admin switched on (or off) on the consent (decision 0008); off when not named. */
  accepted: AcceptedCapabilities.optional()
})
export type InstallPluginInput = z.infer<typeof InstallPluginInput>

export const RemoveUntrustedPluginInput = z.object({ confirmName: z.string().max(40) })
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
}

export const SaveUntrustedPluginPageInput = z.object({ values: z.record(z.string(), z.unknown()) })
export type SaveUntrustedPluginPageInput = z.infer<typeof SaveUntrustedPluginPageInput>

export const UntrustedPluginSettings = z.object({ allowUntrusted: z.boolean() })
export type UntrustedPluginSettings = z.infer<typeof UntrustedPluginSettings>

/** Whether untrusted plugins are allowed, as the Plugins screen sees it: with the names of the keys this instance trusts. */
export interface UntrustedPluginSettingsInfo extends UntrustedPluginSettings {
  /** Sandbox packages signed with one of these install even while untrusted plugins are not allowed (decision 0007). */
  trustedKeys: string[]
}
