import type { BlockDefinition } from '../../blocks'
import type { CollectionConfig } from '../../features/entries/shared'
import type { FieldDescriptor } from '../../features/entries/shared/fields'
import type { DataSource } from '../../features/data/server/sources'
import type { Payment } from '../../features/payments/shared/payments'
import type { RetentionTarget } from '../../features/retention/server/retention'
import type { ConsentCategory } from '../../features/consent/shared/consent'
import type { ContentSources } from '../content-sources'
import type { PublishCheck } from '../../features/entries/server/publish-checks'
import type { PersonalDataSource } from '../../features/privacy/server/privacy'
import type { ServiceContext } from '../context'
import type { HookHandlers } from '../hooks'
import type { McpToolSpec } from '../../features/ai/server/mcp'
import type { Role } from '../../features/users/shared/auth'
import type { Action, PluginActionName } from '../actions'
import type { PgTable } from 'drizzle-orm/pg-core'

/** Actions of plugin `N`: registered names (via `ActionRegistry` augmentation) in its namespace. */
export type PluginAction<N extends string> = Extract<Action, PluginActionName<N>>

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** Framework-agnostic request passed to plugin route handlers. Everything here is untrusted input. */
export interface PluginRequest {
  params: Record<string, string>
  query: Record<string, string | string[]>
  body: unknown
  /** The unparsed body, only for routes with `rawBody: true` or `webhook` (signature checks, form posts). */
  rawBody?: string
  headers: Record<string, string | undefined>
  ip: string | null
}

export interface PluginRoute {
  method: HttpMethod
  /**
   * Path under the plugin's prefix, e.g. `/submissions/:id`. Prefix by auth mode:
   * `session`/`token` → `/api/plugins/<name>` (admin role), `public` → `/api/visitor/<name>` (public role).
   */
  path: string
  /**
   * - `session`: admin users (cookie), like core admin routes. The default.
   * - `token`: read-scope API token (the site build).
   * - `public`: no authentication (e.g. a contact form posted by visitors). The handler must validate,
   *   rate limit and protect against spam itself; `ctx.actor` is null.
   */
  auth?: 'session' | 'token' | 'public'
  /** Per-route rate limit (visitor routes should always set one). Applied by the dispatcher. */
  rateLimit?: { limit: number, windowMs: number, key: 'ip' | 'token' }
  /** Require an `Idempotency-Key` header and replay stored responses for retries (checkout, payments). */
  idempotent?: boolean
  /**
   * Webhook signature check over the raw body before the handler runs. `secret` names the plugin's secret
   * setting holding the signing secret (`settings.secrets`); while it is empty every call is refused.
   */
  webhook?: { header: string, secret: string }
  /** Keep the raw request body in `request.rawBody` (form-encoded webhooks, signature checks). */
  rawBody?: boolean
  /** Parse input with a schema, call the plugin's service, return JSON. Same rules as core routes. */
  /** Its answer is sent as JSON; a `Response` is sent as it is (a small HTML page, a file). */
  handler: (ctx: ServiceContext, request: PluginRequest) => Promise<unknown>
}

export interface PluginMcpTool {
  spec: McpToolSpec
  /**
   * `safe-for-ai`: registered on the MCP server (its action must be granted to `ai` and not be a
   * forbidden kind of action). `admin-only`: never exposed over MCP; kept for a future admin MCP surface.
   */
  exposure: 'safe-for-ai' | 'admin-only'
}

export interface PluginSidebarEntry<N extends string = string> {
  /** Translation key from the plugin's admin texts (`appointments.sidebar`); plain text also works. */
  label: string
  /** Iconify name, e.g. `i-lucide-inbox`. */
  icon: string
  /** Admin route, under `/plugins/<name>/`. */
  to: string
  /** Hidden unless the user can perform this action. */
  requires: PluginAction<N> | Action
  /** Badge endpoint (plugin route path) returning `{ count }`, e.g. unread submissions. */
  badge?: string
}

/**
 * Manifest of an extension plugin. Everything a plugin adds to SHADE is declared here; the loader
 * wires it up. See shade-docs: content/3.developers/3.plugins.md and plugins/appointments.
 */
export interface ShadePlugin<N extends string = string> {
  /** kebab-case, unique. Prefix of its tables (snake_case), actions, block types, routes and admin paths. */
  name: N
  /** Semver of the plugin. */
  version: string
  description: string
  /**
   * The SHADE versions it works with (decision 0044), e.g. `^0.1.0`: the loader refuses it on any other. Required for
   * installed packages; plugins in the image may leave it out while they move with core.
   */
  shade?: string

  /** Plugins that must be on (and set up) before this one can be switched on; they cannot be switched off first. */
  requires?: readonly string[]

  /** Foundation services (decision 0012) that must be set up before this plugin can be switched on. */
  services?: readonly ('email' | 'payments')[]

  /**
   * Payments the plugin started (`createCheckout` with `source: <plugin name>`): `onStatus` runs for every change
   * the provider reports (paid, failed, expired…). Throwing makes the provider retry the webhook (decision 0012).
   */
  payments?: { onStatus: (ctx: ServiceContext, payment: Payment) => Promise<void> }

  /**
   * Settings edited on the Plugins page with the standard field components (decision 0011). A plugin whose
   * required settings are empty "needs setup" and cannot be switched on. Its server code reads them with
   * `getPluginSettings`.
   */
  settings?: {
    fields: FieldDescriptor[]
    /**
     * Names of top-level text fields that hold secrets (API keys, webhook signing secrets): encrypted in the
     * database and never sent back to the browser.
     */
    secrets?: readonly string[]
  }

  /** Runs after the plugin was switched on, with the admin's context. Errors are logged, not returned. */
  onEnable?: (ctx: ServiceContext) => Promise<void>
  /** Runs after the plugin was switched off. */
  onDisable?: (ctx: ServiceContext) => Promise<void>

  /**
   * Called when an admin uninstalls the plugin (decision 0011): after the backup, before its data and settings are
   * removed, inside the same transaction (`ctx.db` is it). For cleaning up what core doesn't know about (a webhook
   * at an outside service, files). Throwing stops the uninstall; nothing is removed then.
   */
  onUninstall?: (ctx: ServiceContext) => Promise<void>
  /**
   * Checks before the plugin is switched off (decision 0011): open business it knows about. `block` stops the
   * switch (bookings in the next 24 hours), `warn` is shown in the impact report (unpaid orders).
   */
  guards?: (ctx: ServiceContext) => Promise<PluginGuard[]>

  db?: {
    /** Drizzle tables. Every table name must start with `<name in snake_case>_`. */
    tables: Record<string, PgTable>
    /**
     * The plugin's drizzle-kit migrations folder, relative to the plugin's own folder (`plugins/<name>/`), e.g.
     * `migrations`. Resolved against the server's plugins directory (`PLUGINS_DIR`), never through
     * `import.meta.url`, which points into the bundle once the server is built.
     */
    migrationsFolder: string
    /**
     * Its collections' tables: the `collectionTables` of `server/collections.generated.sql.ts`, which
     * `shade-plugin collections` writes from `collections` (their tables are in its migrations too). Required with
     * collections.
     */
    collectionTables?: Record<string, unknown>
  }

  server?: {
    /** Mounted under `/api/plugins/<name>` (session/token) or `/api/visitor/<name>` (public). */
    routes: PluginRoute[]
  }

  admin?: {
    /** Admin pages, mounted at `path` (must start with `/plugins/<name>/`). `file` = path of a .vue page relative to the plugin's folder (`plugins/<name>/`), e.g. `src/admin/InboxPage.vue`. */
    pages: { path: string, file: string, name?: string }[]
    /**
     * Folder with the plugin's admin texts, one `<language>.json` per admin language (`en.json`, `nl.json`),
     * relative to the plugin's folder, e.g. `src/admin/locales`. Keys start with the plugin name.
     */
    locales?: string
    sidebar?: PluginSidebarEntry<N>[]
  }

  permissions?: {
    /** Every action the plugin checks. Must also be declared in `ActionRegistry` (declaration merging). */
    actions: readonly PluginAction<N>[]
    /** Default grants for non-admin roles (admin gets all). */
    grants?: Partial<Record<Exclude<Role, 'admin'>, readonly PluginAction<N>[]>>
  }

  /**
   * Content types the plugin adds (e.g. products for commerce). Slugs must start with `<name>-`. They get
   * generated tables, versions, permissions and admin screens like any collection; transactional records
   * (orders, submissions) belong in `db.tables` instead.
   */
  collections?: CollectionConfig[]

  /** Data sources for data blocks (decision 0013); names are `<plugin>.<name>`. */
  dataSources?: DataSource[]

  /**
   * Checks before an entry of one of the plugin's collections is published, by collection slug: rules across
   * entries (the shop: a SKU belongs to one product). Issues refuse the publish with VALIDATION.
   */
  publishChecks?: Record<string, PublishCheck>

  blocks?: {
    /** Block definitions; types must be `<name>.<block>`. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    definitions: BlockDefinition<any, any>[]
  }

  mcp?: {
    tools: PluginMcpTool[]
  }

  hooks?: HookHandlers

  /**
   * Set only for plugins an admin uploaded (decision 0034), by the code that builds them from the plugin file:
   * they run in the sandbox, with what the admin consented to.
   */
  sandbox?: { author: string | null, capabilities: readonly string[], hosts: readonly string[], installedAt: string, stoppedReason?: string | null, signedBy?: string | null }

  /**
   * Periodic background work (e.g. releasing expired stock reservations). Run by the API's admin role only,
   * one process, never overlapping with itself; each run gets a ServiceContext with `via: 'cli'` and the
   * system actor.
   */
  jobs?: { name: string, intervalMs: number, run: (ctx: ServiceContext) => Promise<void> }[]

  /**
   * Personal data the plugin keeps, and how long (decision 0026). Each kind gets a period in Settings (its default,
   * never below `minDays`); the core retention job calls `purge` with the cut-off, also while the plugin is off.
   * Keys are prefixed with the plugin name (`messages` → `appointments.appointments`); labels are admin translation keys.
   */
  retention?: RetentionTarget[]

  /**
   * What the plugin's site parts need the visitor's consent for (decision 0027): an embedded map, a video, a
   * tracking pixel. While a plugin with categories is on, the site shows its consent banner; the plugin's scripts
   * check `window.shadeConsent.has('<plugin>.<key>')` and listen for the `shade:consent` event before loading
   * anything. Texts in Dutch and English.
   */
  consent?: { categories: ConsentCategory[] }

  /**
   * Outside hosts the plugin's site parts (`site`) or admin screens (`admin`) load from, by kind: an embedded map's
   * `frame`, a video's `media`, an API's `connect`. Added to that side's Content-Security-Policy, the site's only
   * while the plugin is on. Each source is `https://` plus a host name (`https://*.example.com` for its subdomains).
   */
  contentSecurity?: { site?: ContentSources, admin?: ContentSources }

  /**
   * Personal data the plugin keeps about people, by email address (decision 0019): what to show and export when
   * someone asks, and how to erase it, or why the law keeps it (`keepReason`). Used also while the plugin is off.
   * Keys are prefixed with the plugin name; labels are admin translation keys.
   */
  personalData?: PersonalDataSource[]
}

/** One finding of a plugin's `guards`. `message` is shown to the admin as is (a translation key also works). */
export interface PluginGuard {
  level: 'block' | 'warn'
  message: string
}

/** Identity helper that type-checks a manifest against its own name. */
export function definePlugin<const N extends string>(plugin: ShadePlugin<N>): ShadePlugin<N> {
  return plugin
}

/** Any plugin, whatever its name (catalog lists, the loader). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPlugin = ShadePlugin<any>
