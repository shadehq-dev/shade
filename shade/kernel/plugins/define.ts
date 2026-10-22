import type { PgTable } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { Action, PluginActionName } from '../actions'
import type { GrantableRole } from '../actor'
import type { ContentSources } from '../content-sources'
import type { ServiceContext } from '../context'
import type { HookHandlers } from '../hooks'
import type { PluginProcess } from '../processes/supervisor'
import type { PluginCapabilities } from './capabilities'

/** Actions of plugin `N`: registered names (via `ActionRegistry` augmentation) in its namespace. */
export type PluginAction<N extends string> = Extract<Action, PluginActionName<N>>

/**
 * An action a plugin's own actor may be granted (decision 0008): a core action, a collection's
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
   * The signed-in visitor, on visitor routes only (`auth: 'visitor'` or `{ visitor: '<ability>' }`, decision 0011): their account's id, verified email address and visitor groups. Not an actor: `ctx.actor` is the plugin's
   * own and a visitor holds no permissions. Pass it to `ownedBy` to read only the visitor's own rows, and to `inScope`
   * for the rows of the scopes where their groups give an ability.
   */
  visitor?: PluginVisitor
}

/**
 * A signed-in visitor as a plugin's visitor route sees them (decision 0011). The email address is verified.
 * `groups` are read from the visitor's memberships on every request, never kept in the session, so a group taken
 * away counts at once.
 */
export interface PluginVisitor {
  id: string
  email: string
  /**
   * The visitor's groups this plugin can see (decision 0011): its own, by their short name (`staff`), and the shared
   * groups of the plugins it requires, as `<plugin>:<group>`. Each with its scope (the id of a row of the group's
   * scope table, or null for a group without a scope) and every ability it gives, those of the groups it includes
   * too, named the same way (`bookings.read`; `appointments:bookings.read`).
   */
  groups: readonly PluginVisitorGroup[]
}

/** One of a visitor's groups, as a plugin sees it (decision 0011); see `PluginVisitor.groups`. */
export interface PluginVisitorGroup {
  group: string
  scope: string | null
  abilities: readonly string[]
}

/**
 * Who may call a plugin route; see `PluginRoute.auth`. `{ visitor: '<ability>' }` is a visitor route that needs an
 * ability of the visitor's groups (decision 0011): one of the plugin's own (`bookings.manage`), or one a plugin it
 * requires gives through a shared group (`appointments:bookings.read`).
 */
export type PluginRouteAuth = 'session' | 'token' | 'public' | 'visitor' | { visitor: string }

/** How a route authenticates, whatever ability a visitor route needs. */
export type PluginRouteAuthKind = 'session' | 'token' | 'public' | 'visitor'

/** The plugin routes' auth modes, for the loader's check of a manifest written in plain JavaScript. */
export const PLUGIN_ROUTE_AUTHS: readonly PluginRouteAuthKind[] = ['session', 'token', 'public', 'visitor']

/**
 * How a route authenticates: its `auth`, `{ visitor: '<ability>' }` being a visitor route. An auth this SHADE does not
 * know comes back as it is (the loader refuses it), never read as another mode.
 */
export function routeAuthKind(route: Pick<PluginRoute, 'auth'>): PluginRouteAuthKind {
  const auth = route.auth ?? 'session'
  return (typeof auth === 'object' && auth !== null ? 'visitor' : auth) as PluginRouteAuthKind
}

/** The ability a visitor route needs (decision 0011), as the manifest names it; null for every other route. */
export function routeVisitorAbility(route: Pick<PluginRoute, 'auth'>): string | null {
  const auth = route.auth as unknown
  if (!auth || typeof auth !== 'object') return null
  const ability = (auth as { visitor?: unknown }).visitor
  return typeof ability === 'string' ? ability : null
}

/** A visitor route's rate limit when it declares none (decision 0011): 60 a minute per visitor. */
export const DEFAULT_VISITOR_RATE_LIMIT = { limit: 60, windowMs: 60_000, key: 'visitor' } as const

/**
 * Every visitor route's limit per IP, counted before the session is read and on top of the route's own limit
 * (decision 0011): 300 a minute, so callers without a session cannot make the API read sessions endlessly.
 */
export const VISITOR_ROUTE_IP_LIMIT = { limit: 300, windowMs: 60_000, key: 'ip' } as const

/**
 * A plugin's schedule (manifest part `schedules`, capability `schedule`; decision 0010 points 14 and 17): a short name
 * (`release-reservations`), when it runs, and the work. When it runs is one of:
 * - `intervalMs`: every so many milliseconds, due at the multiples of the interval since 1970 (`60_000` runs at the
 *   start of every minute);
 * - `cron`: five fields, minute, hour, day of month, month and day of week, with `*`, lists, ranges, steps and the
 *   names `jan`–`dec` and `sun`–`sat` (`'0 3 * * *'` is 03:00 every day, `'30 8-18 * * mon-fri'` half past every hour
 *   from 08:30 to 18:30 on weekdays); no seconds, no `@daily` aliases, no `L`, `W`, `#` or `?`. It runs in
 *   `timeZone` (an IANA name such as `'Europe/Amsterdam'`), or in the site's time zone (the site setting) when none is
 *   given. On the nights the clocks change, a time that occurs twice runs once (the first time), and a time that
 *   doesn't exist runs at the first minute after the jump.
 * Checked when the plugin loads.
 */
export type PluginSchedule = {
  name: string
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
} & (
  | { intervalMs: number, cron?: never, timeZone?: never }
  | { cron: string, timeZone?: string, intervalMs?: never }
)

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
   *   against spam itself. `ctx.actor` is the plugin's own actor, which may do what `uses` lists (decision 0008).
   *   Needs a `rateLimit`.
   * - `visitor`: a visitor signed in with a confirmed address (decision 0011), handed over as `request.visitor`;
   *   anyone else gets 401. `{ visitor: '<ability>' }` also needs one of the visitor's groups to give that ability
   *   (decision 0011): 403 otherwise, before the handler runs, read from the visitor's memberships on every request. The visitor is not an actor: `ctx.actor` is the plugin's own (decision 0008), as on
   *   public routes. Only trusted plugins (server packages); the site's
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
   * script they include (decision 0010). Otherwise the API's answers are same-origin.
   */
  crossOrigin?: boolean
  /**
   * How a public or visitor route appears in the API's OpenAPI document (decision 0011), so frontends get types for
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

/**
 * Manifest of an extension plugin. The core parts are declared here; the parts a feature owns (settings,
 * collections, blocks, data sources, publish checks, MCP tools, payments, retention, personal data, consent, the
 * admin's pages, sidebar, dashboard widgets, entry panels and settings sections) are
 * added by that feature's `manifest.ts` (module augmentation, decision 0004), which also checks and registers
 * them. See shade-docs: content/3.developers/3.plugins.md.
 */
export interface ShadePlugin<N extends string = string> {
  /** kebab-case, unique. Prefix of its tables (snake_case), actions, block types, routes and admin paths. */
  name: N
  /** Semver of the plugin. */
  version: string
  description: string
  /**
   * The SHADE versions it works with (decision 0007), e.g. `^0.1.0`: the loader refuses it on any other. Required for
   * server packages; plugins in the image may leave it out while they move with core.
   */
  shade?: string

  /**
   * Other plugins it builds on (decision 0009), by name, each with the versions it works with, within one major version
   * of it: an exact version (`1.2.0`), a caret (`^1.2.0`; for 0.x within the minor, as npm has it) or a tilde range
   * (`~1.2.0`), such as `{ website: '^1.0.0' }`; never `*`, an open end (`>=1.0.0`) or a range across major versions,
   * so a patch or minor release of `website` needs no new release of this plugin. The loader refuses it while one of them is missing or of another version, loads them
   * first, and refuses plugins that require each other in a cycle. It counts as off while one of them is off: it can
   * only be switched on after them, and they cannot be switched off or uninstalled while it is on. Its `uses` may then
   * list the collections they share (`shares`).
   */
  requires?: Readonly<Record<string, string>>

  /**
   * What it offers the plugins that require it (decision 0009). `collections`: its own collections whose actions
   * another plugin's `uses` may list, when that plugin requires this one; the rest of its collections stay its own.
   * `visitorGroups` (decision 0011): its own visitor groups whose abilities the visitor routes and `inScope` of a
   * plugin that requires it may check; giving and taking them stays with this plugin. Signed and shown on the consent
   * screen; an update that shares more asks again. Any other key is refused.
   */
  shares?: { collections?: readonly string[], visitorGroups?: readonly string[] }

  /** Runs after the plugin was switched on, with the admin's context. Errors are logged, not returned. */
  onEnable?: (ctx: ServiceContext) => Promise<void>
  /** Runs after the plugin was switched off. */
  onDisable?: (ctx: ServiceContext) => Promise<void>

  /**
   * Called when an admin uninstalls the plugin (decision 0007): after the backup, before its data and settings are
   * removed, inside the same transaction (`ctx.db` is it). For cleaning up what core doesn't know about (a webhook
   * at an outside service, files). Throwing stops the uninstall; nothing is removed then.
   */
  onUninstall?: (ctx: ServiceContext) => Promise<void>
  /**
   * Checks before the plugin is switched off (decision 0007): open business it knows about. `block` stops the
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

  permissions?: {
    /** Every action the plugin checks. Must also be declared in `ActionRegistry` (declaration merging). */
    actions: readonly PluginAction<N>[]
    /** Default grants for editors and AI accounts (admin gets all; a plugin's actor only what `uses` lists). */
    grants?: Partial<Record<GrantableRole, readonly PluginAction<N>[]>>
  }

  /**
   * What the plugin's own actor may do (decision 0008): the core actions, collections' actions (core's and its own,
   * never another plugin's) and its own actions its schedules, its public and visitor routes, its payment handlers and its
   * hooks for another plugin's work need, such as `collections.posts.read` or `media.read`. Nothing else, nothing by
   * default. The install consent lists them, and an update that asks for more asks again. Session routes, and hooks
   * an editor caused, keep the editor's own rights; these never add to them. Admins' actions (users, tokens, roles,
   * settings, theme, plugins, the audit and error logs), the forms collection (visitors' submissions) and everything
   * MCP never reaches (uploading media, publishing and deleting pages, redirects, releases, deploys) can never be
   * listed. Not for untrusted plugins.
   */
  uses?: readonly PluginUse<N>[]

  hooks?: HookHandlers

  /**
   * Set only for untrusted plugins (decision 0007), by the code that builds them from their sandbox package:
   * they run in the sandbox, with what the admin consented to.
   */
  sandbox?: { author: string | null, capabilities: readonly string[], hosts: readonly string[], installedAt: string, stoppedReason?: string | null, signedBy?: string | null }

  /**
   * Schedules: timed work (e.g. releasing expired stock reservations), each with a short name and an interval or a
   * cron expression (`PluginSchedule`). Trusted plugins only. Run by the worker container role only (decision 0002
   * point 3), on one worker per due time, never overlapping with itself; each run is one transaction with a
   * ServiceContext with `via: 'cli'` and the plugin's own actor, which may do what `uses` lists and nothing more
   * (decision 0008). `signal` aborts when the run's lease is lost (another worker may then run it): the run's
   * transaction is rolled back, so stop early and keep the work idempotent.
   */
  schedules?: PluginSchedule[]

  /**
   * Outside hosts the plugin's site parts (`site`) or admin screens (`admin`) load from, by kind: an embedded map's
   * `frame`, a video's `media`, an API's `connect`. Added to that side's Content-Security-Policy, the site's only
   * while the plugin is on. Each source is `https://` plus a host name (`https://*.example.com` for its subdomains).
   */
  allowedSources?: { site?: ContentSources, admin?: ContentSources }

  /**
   * What the plugin may do (decision 0008 point 1): each capability required (the default) or optional, with its
   * parameters, such as `{ http: {}, email: {}, network: { hosts: ['api.example.com'] } }`. Strict: a capability or
   * parameter SHADE doesn't know is refused. Each capability is allowed for trusted plugins, untrusted ones or both;
   * the loader refuses a required one the plugin's trust doesn't allow. `shade-plugin build` refuses a manifest whose
   * parts need a capability it doesn't declare (its routes `http`, its schedules `schedule`, its user roles `users`…) and
   * writes the declaration into the package, where the signature covers it; the install consent and the Plugins page
   * are generated from it, and an update that asks for more asks again. Needing email, payments or user accounts is a
   * capability too (`email`, `payments`, `users`; the manifest's `services` key is gone).
   */
  capabilities?: PluginCapabilities
  /*
   * The plugin platform's other core parts (decision 0010 points 16 and 23), typed ahead of being built. Not in
   * `CORE_PARTS` yet, so the loader still refuses a manifest that sets one as a part SHADE doesn't know: accepting
   * them before they do anything would let a plugin declare what SHADE ignores.
   */
  /**
   * Not loaded yet (plugin platform, supervisor). Long-running work on the worker container role, each in its own worker
   * thread (decision 0010 point 16); needs the `process` capability.
   */
  processes?: readonly PluginProcess[]
  /**
   * Not loaded yet (plugin platform, health). The plugin's own health check (decision 0010 point 23), for what only it
   * knows, such as an expired provider key: called every 5 minutes on the worker, as the plugin's own actor, with a
   * 10 s limit; no answer in time counts as unhealthy. Not a capability.
   */
  health?: PluginHealthCheck
}

/**
 * A plugin's own health check (decision 0010 point 23): `ok` and an optional note for the Plugins page. SHADE measures
 * the rest of a plugin's health itself; this is only what the plugin alone knows.
 */
export type PluginHealthCheck = (ctx: ServiceContext, signal: AbortSignal) => Promise<{ ok: boolean, note?: string }>

/**
 * How long a public `GET` route's answer may be cached (decision 0010 point 22): the dispatcher sets
 * `Cache-Control: public, max-age=…, stale-while-revalidate=…` from it on 200 answers and drops the plugin's own
 * header. Typed ahead of being built: not on `PluginRoute` yet, so no route declares a cache SHADE ignores.
 */
export interface PluginRouteCache {
  /** At most 86400. */
  maxAgeSeconds: number
  /** At most 86400. */
  staleWhileRevalidateSeconds?: number
}

/**
 * The core parts: the parts of a manifest the kernel itself handles; every other key is a feature part (`manifest-parts.ts`).
 * TODO: add `processes` and `health` as each is built (plugin platform design §6, §7.1 PRs 10 and 14), with their
 * contract entries (`plugin-sdk/contract.json`, manifest parts).
 */
export const CORE_PARTS: readonly string[] = [
  'name', 'version', 'description', 'shade', 'requires', 'shares', 'capabilities', 'onEnable', 'onDisable', 'onUninstall', 'guards',
  'db', 'server', 'permissions', 'uses', 'hooks', 'sandbox', 'schedules', 'allowedSources'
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
