import type { PgTable } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { Action, PluginActionName } from '../actions'
import type { GrantableRole } from '../actor'
import type { ContentSources } from '../content-sources'
import type { ServiceContext } from '../context'
import type { HookHandlers } from '../hooks'

/** Actions of plugin `N`: registered names (via `ActionRegistry` augmentation) in its namespace. */
export type PluginAction<N extends string> = Extract<Action, PluginActionName<N>>

/**
 * An action a plugin's own actor may be granted (decision 0055): a core action, a collection's
 * (`collections.posts.read`) or one of the plugin's own. The loader refuses an unknown one, and one that stays with
 * admins (`isForbiddenToPlugins`).
 */
export type PluginUse<N extends string = string> = Action | PluginAction<N> | `collections.${string}.${'read' | 'create' | 'update' | 'publish' | 'delete'}`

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
  /**
   * The signed-in visitor, on `auth: 'visitor'` routes only (decision 0053): their account's id and verified email
   * address. Not an actor: `ctx.actor` stays null and a visitor holds no permissions. Pass it to `ownedBy` to read
   * only the visitor's own rows.
   */
  visitor?: PluginVisitor
}

/** A signed-in visitor as a plugin's visitor route sees them (decision 0053). The email address is verified. */
export interface PluginVisitor {
  id: string
  email: string
}

/** Who may call a plugin route; see `PluginRoute.auth`. */
export type PluginRouteAuth = 'session' | 'token' | 'public' | 'visitor'

/** The plugin routes' auth modes, for the loader's check of a manifest written in plain JavaScript. */
export const PLUGIN_ROUTE_AUTHS: readonly PluginRouteAuth[] = ['session', 'token', 'public', 'visitor']

/** A visitor route's rate limit when it declares none (decision 0053): 60 a minute per visitor. */
export const DEFAULT_VISITOR_RATE_LIMIT = { limit: 60, windowMs: 60_000, key: 'visitor' } as const

/**
 * Every visitor route's limit per IP, counted before the session is read and on top of the route's own limit
 * (decision 0053): 300 a minute, so callers without a session cannot make the API read sessions endlessly.
 */
export const VISITOR_ROUTE_IP_LIMIT = { limit: 300, windowMs: 60_000, key: 'ip' } as const

export interface PluginRoute {
  method: HttpMethod
  /**
   * Path under the plugin's prefix, e.g. `/submissions/:id`. Prefix by auth mode:
   * `session`/`token` → `/api/plugins/<name>` (admin role), `public`/`visitor` → `/api/v1/visitor/<name>` (public
   * role).
   */
  path: string
  /**
   * - `session`: admin users (cookie), like core admin routes. The default.
   * - `token`: read-scope API token (the site build).
   * - `public`: no authentication (e.g. a contact form posted by visitors). The handler must validate and protect
   *   against spam itself. `ctx.actor` is the plugin's own actor, which may do what `uses` lists (decision 0055).
   *   Needs a `rateLimit`.
   * - `visitor`: a visitor signed in with a confirmed address (decision 0053), handed over as `request.visitor`;
   *   anyone else gets 401. The visitor is not an actor: `ctx.actor` is the plugin's own (decision 0055), as on
   *   public routes. Only plugins with full access (installed packages); the site's
   *   browser sends the session cookie, a request that changes something must come from the site's origin, and a
   *   request from another site (`Sec-Fetch-Site: cross-site`) is refused whatever its method. A visitor `GET` route
   *   must never change anything: the visitor's browser sends the cookie when another site links to it. Use `POST`,
   *   `PUT`, `PATCH` or `DELETE` for every change.
   */
  auth?: PluginRouteAuth
  /**
   * Per-route rate limit, applied by the dispatcher: `limit` requests (a whole number, at least 1) per `windowMs`
   * (a whole number of milliseconds, at least 1000). Public routes must declare one, counted per IP (`key: 'ip'`).
   * Visitor routes count per IP or per signed-in visitor (`key: 'visitor'`, for visitor routes only), and get 60 a
   * minute per visitor (`DEFAULT_VISITOR_RATE_LIMIT`) unless they declare their own; every visitor route is also
   * limited to 300 a minute per IP before the session is read (`VISITOR_ROUTE_IP_LIMIT`). Session and token routes
   * count per IP or per token. The loader refuses any other limit.
   */
  rateLimit?: { limit: number, windowMs: number, key: 'ip' | 'token' | 'visitor' }
  /** Require an `Idempotency-Key` header and replay stored responses for retries (checkout, payments). */
  idempotent?: boolean
  /**
   * Webhook signature check over the raw body before the handler runs. `secret` names the plugin's secret
   * setting holding the signing secret (`settings.secrets`); while it is empty every call is refused.
   */
  webhook?: { header: string, secret: string }
  /** Keep the raw request body in `request.rawBody` (form-encoded webhooks, signature checks). */
  rawBody?: boolean
  /**
   * Public routes only: other sites may load the answer (`Cross-Origin-Resource-Policy: cross-origin`), such as a
   * script they include (decision 0047). Otherwise the API's answers are same-origin.
   */
  crossOrigin?: boolean
  /**
   * How a public or visitor route appears in the API's OpenAPI document (decision 0053), so frontends get types for
   * it: a summary, and the schemas its handler parses the query and body with. Only described; the handler still
   * parses.
   */
  doc?: { summary: string, description?: string, query?: z.ZodObject, body?: z.ZodType }
  /**
   * Parse input with a schema, call the plugin's service, return. Same rules as core routes. The answer is sent as
   * JSON; a `Response` is sent as it is (a small HTML page, a file).
   */
  handler: (ctx: ServiceContext, request: PluginRequest) => Promise<unknown>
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
 * Manifest of an extension plugin. The kernel's parts are declared here; the parts a feature owns (settings,
 * collections, blocks, data sources, publish checks, MCP tools, payments, retention, personal data, consent) are
 * added by that feature's `plugin-slot.ts` (module augmentation, decision 0048), which also checks and registers
 * them. See shade-docs: content/3.developers/3.plugins.md.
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

  /**
   * Foundation services (decision 0012) that must be ready before this plugin can be switched on, and that stay on
   * while it is: any registered service (`email`, `payments`, `visitor-accounts`, …).
   */
  services?: readonly string[]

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
    /** Mounted under `/api/plugins/<name>` (session/token) or `/api/v1/visitor/<name>` (public/visitor). */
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
    /** Default grants for editors and AI accounts (admin gets all; a plugin's actor only what `uses` lists). */
    grants?: Partial<Record<GrantableRole, readonly PluginAction<N>[]>>
  }

  /**
   * What the plugin's own actor may do (decision 0055): the core actions, collections' actions (core's and its own,
   * never another plugin's) and its own actions its jobs, its public and visitor routes, its payment handlers and its
   * hooks for another plugin's work need, such as `collections.posts.read` or `media.read`. Nothing else, nothing by
   * default. The install consent lists them, and an update that asks for more asks again. Session routes, and hooks
   * an editor caused, keep the editor's own rights; these never add to them. Admins' actions (users, tokens, roles,
   * settings, theme, plugins, the audit and error logs), the forms collection (visitors' submissions) and everything
   * MCP never reaches (uploading media, publishing and deleting pages, redirects, releases, deploys) can never be
   * listed. Not for uploaded plugins.
   */
  uses?: readonly PluginUse<N>[]

  hooks?: HookHandlers

  /**
   * Set only for plugins an admin uploaded (decision 0034), by the code that builds them from the plugin file:
   * they run in the sandbox, with what the admin consented to.
   */
  sandbox?: { author: string | null, capabilities: readonly string[], hosts: readonly string[], installedAt: string, stoppedReason?: string | null, signedBy?: string | null }

  /**
   * Periodic background work (e.g. releasing expired stock reservations). Run by the API's admin role only,
   * one process, never overlapping with itself; each run gets a ServiceContext with `via: 'cli'` and the plugin's
   * own actor, which may do what `uses` lists and nothing more (decision 0055).
   */
  jobs?: { name: string, intervalMs: number, run: (ctx: ServiceContext) => Promise<void> }[]

  /**
   * Outside hosts the plugin's site parts (`site`) or admin screens (`admin`) load from, by kind: an embedded map's
   * `frame`, a video's `media`, an API's `connect`. Added to that side's Content-Security-Policy, the site's only
   * while the plugin is on. Each source is `https://` plus a host name (`https://*.example.com` for its subdomains).
   */
  contentSecurity?: { site?: ContentSources, admin?: ContentSources }
}

/** The parts of a manifest the kernel itself handles; every other key belongs to a feature's slot (`slots.ts`). */
export const KERNEL_PARTS: readonly string[] = [
  'name', 'version', 'description', 'shade', 'requires', 'services', 'onEnable', 'onDisable', 'onUninstall', 'guards',
  'db', 'server', 'admin', 'permissions', 'uses', 'hooks', 'sandbox', 'jobs', 'contentSecurity'
]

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
