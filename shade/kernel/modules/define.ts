import type { PgTable } from 'drizzle-orm/pg-core'
import type * as z from 'zod'
import type { Action, ActionClass, ModuleActionName } from '../actions.ts'
import type { GrantableRole } from '../actor.ts'
import type { ContentSources } from '../content-sources.ts'
import type { ServiceContext } from '../context.ts'
import type { ModuleProcess } from '../processes/supervisor.ts'
import type { WebhookScheme } from '../protection/webhooks.ts'
import type { ModuleCapabilities } from './capabilities/index.ts'
import type { ModuleTeamRole } from './team-roles.ts'
import type { ModuleProvides } from './calls.ts'

/** Actions of module `N`: registered names (via `ActionRegistry` augmentation) in its namespace. */
export type InstalledModuleAction<N extends string> = Extract<Action, ModuleActionName<N>>

/**
 * An action a module's own actor may be granted (decision 0011): a core action, a collection's
 * (`collections.posts.read`) or one of the module's own. The loader refuses an unknown one, and one that stays with
 * admins (`CEILINGS.package`).
 */
export type InstalledModuleUse<N extends string = string> = Action | InstalledModuleAction<N> | `collections.${string}.${'read' | 'create' | 'update' | 'publish' | 'delete'}`

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** Framework-agnostic request passed to module route handlers. Everything here is untrusted input. */
export interface ModuleRequest {
  params: Record<string, string>
  query: Record<string, string | string[]>
  body: unknown
  /** The unparsed body, only for routes with `rawBody: true` or `webhook` (signature checks, form posts). */
  rawBody?: string
  headers: Record<string, string | undefined>
  ip: string | null
  /**
   * The account, on account routes only (`auth: 'account'` or `{ account: '<ability>' }`, decision 0009): their account's id,
   * verified email address and account roles. Not an actor: `ctx.actor` is the module's own and an account holds no
   * permissions. Pass it to `ownedBy` to read only the account's own rows, and to `inScope` for the rows of the scopes
   * where their roles give an ability.
   */
  account?: ModuleAccount
}

/**
 * An account as a module's account route sees them (decision 0009). The email address is verified. `roles` are read from
 * the account's memberships on every request, never kept in the session, so a role taken away counts at once.
 */
export interface ModuleAccount {
  id: string
  email: string
  /**
   * The account's roles this module can see (decision 0009): its own, by their short name (`host`), and the shared roles
   * of the modules it requires, as `<module>:<role>`. Each with its scope (the id of a row of the role's scope table,
   * or null for a role without a scope) and every ability it gives, those of the roles it includes too, named the
   * same way (`bookings.read`; `appointments:bookings.read`).
   */
  roles: readonly ModuleAccountRole[]
}

/** One of an account's roles, as a module sees it (decision 0009); see `ModuleAccount.roles`. */
export interface ModuleAccountRole {
  role: string
  scope: string | null
  abilities: readonly string[]
}

/**
 * Who may call a module route; see `ModuleRoute.auth`. `{ account: '<ability>' }` is an account route that needs an ability
 * of the account's roles (decision 0009): one of the module's own (`bookings.manage`), or one a module it requires gives
 * through a shared role (`appointments:bookings.read`).
 */
export type ModuleRouteAuth = 'session' | 'token' | 'public' | 'account' | { account: string }

/** How a route authenticates, whatever ability an account route needs. */
export type ModuleRouteAuthKind = 'session' | 'token' | 'public' | 'account'

/** The module routes' auth modes, for the loader's check of a manifest written in plain JavaScript. */
export const PLUGIN_ROUTE_AUTHS: readonly ModuleRouteAuthKind[] = ['session', 'token', 'public', 'account']

/** The actions a manifest declares (`permissions.actions`, each with its classes), by name. */
export function declaredActionsOf(permissions: { actions: Readonly<Record<string, unknown>> } | undefined): string[] {
  return Object.keys(permissions?.actions ?? {})
}

/**
 * How a route authenticates: its `auth`, `{ account: '<ability>' }` being an account route. An auth this SHADE does not know
 * comes back as it is (the loader refuses it), never read as another mode.
 */
export function routeAuthKind(route: Pick<ModuleRoute, 'auth'>): ModuleRouteAuthKind {
  const auth = route.auth ?? 'session'
  return (typeof auth === 'object' && auth !== null ? 'account' : auth) as ModuleRouteAuthKind
}

/** The ability an account route needs (decision 0009), as the manifest names it; null for every other route. */
export function routeAccountAbility(route: Pick<ModuleRoute, 'auth'>): string | null {
  const auth = route.auth as unknown
  if (!auth || typeof auth !== 'object') return null
  const ability = (auth as { account?: unknown }).account
  return typeof ability === 'string' ? ability : null
}

/** An account route's rate limit when it declares none (decision 0009): 60 a minute per account. */
export const DEFAULT_USER_RATE_LIMIT = { limit: 60, windowMs: 60_000, key: 'account' } as const

/**
 * Every account route's limit per IP, counted before the session is read and on top of the route's own limit
 * (decision 0009): 300 a minute, so callers without a session cannot make the API read sessions endlessly.
 */
export const ACCOUNT_ROUTE_IP_LIMIT = { limit: 300, windowMs: 60_000, key: 'ip' } as const

/**
 * A module's schedule (manifest part `schedules`, capability `schedule`; decision 0013 points 10 and 13): a short name
 * (`release-reservations`), when it runs, and the work. When it runs is one of:
 * - `intervalMs`: every so many milliseconds, due at the multiples of the interval since 1970 (`60_000` runs at the
 *   start of every minute);
 * - `cron`: five fields, minute, hour, day of month, month and day of week, with `*`, lists, ranges, steps and the
 *   names `jan`–`dec` and `sun`–`sat` (`'0 3 * * *'` is 03:00 every day, `'30 8-18 * * mon-fri'` half past every hour
 *   from 08:30 to 18:30 on weekdays); no seconds, no `@daily` aliases, no `L`, `W`, `#` or `?`. It runs in
 *   `timeZone` (an IANA name such as `'Europe/Amsterdam'`), or in the site's time zone (the site setting) when none is
 *   given. On the nights the clocks change, a time that occurs twice runs once (the first time), and a time that
 *   doesn't exist runs at the first minute after the jump.
 * Checked when the module loads.
 */
export type ModuleSchedule = {
  name: string
  run: (ctx: ServiceContext, signal: AbortSignal) => Promise<void>
} & (
  | { intervalMs: number, cron?: never, timeZone?: never }
  | { cron: string, timeZone?: string, intervalMs?: never }
)

export interface ModuleRoute {
  method: HttpMethod
  /**
   * Path under the module's prefix, e.g. `/submissions/:id`. Prefix by auth mode:
   * `session`/`token` → `/api/packages/<name>` (admin role), `public`/`account` → `/api/v1/account/<name>` (public
   * role).
   */
  path: string
  /**
   * - `session`: team members (cookie), like core admin routes. The default.
   * - `token`: read-scope API token (the site build).
   * - `public`: no authentication (e.g. a contact form posted by visitors). The handler must validate and protect
   *   against spam itself. `ctx.actor` is the module's own actor, which may do what `uses` lists (decision 0011).
   *   Needs a `rateLimit`.
   * - `account`: an account, signed in with a confirmed address (decision 0009), handed over as `request.account`; anyone else
   *   gets 401. `{ account: '<ability>' }` also needs one of the account's roles to give that ability (decision 0009): 403
   *   otherwise, before the handler runs, read from the account's memberships on every request. The account is not an
   *   actor: `ctx.actor` is the module's own (decision 0011), as on public routes. Only trusted modules (server
   *   packages); the site's browser sends the session cookie, a request that changes something must come from the
   *   site's origin, and a request from another site (`Sec-Fetch-Site: cross-site`) is refused whatever its method. A
   *   account `GET` route must never change anything: the account's browser sends the cookie when another site links to it.
   *   Use `POST`, `PUT`, `PATCH` or `DELETE` for every change.
   */
  auth?: ModuleRouteAuth
  /**
   * Per-route rate limit, applied by the dispatcher: `limit` requests (a whole number, at least 1) per `windowMs`
   * (a whole number of milliseconds, at least 1000). Public routes must declare one, counted per IP (`key: 'ip'`).
   * Account routes count per IP or per account (`key: 'account'`, for account routes only), and get 60 a minute per account
   * (`DEFAULT_USER_RATE_LIMIT`) unless they declare their own; every account route is also limited to 300 a minute per
   * IP before the session is read (`ACCOUNT_ROUTE_IP_LIMIT`). Session and token routes count per IP or per token. The
   * loader refuses any other limit.
   */
  rateLimit?: { limit: number, windowMs: number, key: 'ip' | 'token' | 'account' }
  /**
   * Session routes only, experimental (decision 0008 point 15; the import module's file): the largest request body in
   * bytes, a whole number up to `PLUGIN_ROUTE_MAX_BODY` (10 MB), instead of the API's default (`BODY_LIMIT_BYTES`, 1 MB).
   * A larger body is refused (413) before the handler runs.
   */
  bodyLimit?: number
  /** Require an `Idempotency-Key` header and replay stored responses for retries (a checkout). */
  idempotent?: boolean
  /**
   * An incoming webhook (experimental, decision 0002 point 9.9): checked before the handler runs, over the raw body
   * (also in `request.rawBody`). See `ModuleRouteWebhook`.
   */
  webhook?: ModuleRouteWebhook
  /** Keep the raw request body in `request.rawBody` (form-encoded webhooks, verifying by fetching back). */
  rawBody?: boolean
  /**
   * Session routes only (experimental, decision 0002 point 8, D7): a signed-in team member's session, never an
   * automation token, as core's own `personal` routes (decision 0010 point 14): a bulk export of personal data, such
   * as a form's submissions as CSV. A request with an `Authorization` header gets 401.
   */
  personal?: true
  /**
   * Public routes only: other sites may load the answer (`Cross-Origin-Resource-Policy: cross-origin`), such as a
   * script they include (decision 0013). Otherwise the API's answers are same-origin.
   */
  crossOrigin?: boolean
  /**
   * Public `GET` routes only: how long caches (the browser, a CDN, a proxy) may keep a 200 answer (decision 0013 point
   * 22). SHADE sets `Cache-Control` on every module route's answer, replacing the handler's own: `public,
   * max-age=<maxAgeSeconds>` (with `, stale-while-revalidate=<staleWhileRevalidateSeconds>` when given) on a 200 answer
   * that sets no cookie, `no-store` on everything else: other statuses, answers that set a cookie, and every route
   * without `cache`. Account, session and token routes are always `no-store`; the loader refuses `cache` on them and on
   * any other method. Shown in the route's `http` line (`GET /card.svg (public, cached 300 s, stale 60 s)`), so
   * changing it asks again.
   */
  cache?: ModuleRouteCache
  /**
   * How a public or account route appears in the API's OpenAPI document (decision 0009), so frontends get types for
   * it: a summary, and the schemas its handler parses the query and body with. Only described; the handler still
   * parses.
   */
  doc?: { summary: string, description?: string, query?: z.ZodObject, body?: z.ZodType }
  /**
   * Public and account routes only: what the route answers, as a schema of what a page can show (objects, lists, text,
   * URLs, numbers, on/off, each maybe nothing; `answers.ts`). A client island may then keep the answer in an answer
   * state, its bindings checked when the page is saved and offered by the website editor (decision 0015). SHADE checks
   * every answer against it before sending it, and sends what it parsed (an object's unknown keys left out); an answer
   * that doesn't fit is an error (500, in the error log), never sent. Times and prices go out written in the visitor's
   * language.
   */
  answer?: z.ZodType
  /**
   * Public and account `GET` routes with an `answer` only (decision 0014 point 11): the topic of this request's answer
   * (`order:<id>`), or nothing when it has none. A page that keeps the answer (a client island's call with
   * `repeat.realtime`) listens at the route's own address for server-sent events, and asks again as soon as the module
   * says the topic changed (`sendRealtimeUpdate`). Before a stream opens the route runs as for any call (its rate limit,
   * auth and handler), so only someone who may read the answer listens; an update says only "ask again", never what
   * changed. A topic is 1 to 200 letters, digits and `:._-`. Not with `cache`. Gives the module the `realtime`
   * capability (its updates channel; decision 0002 point 9.1).
   */
  realtime?: (request: ModuleRequest) => string | null | undefined
  /**
   * Parse input with a schema, call the module's service, return. Same rules as core routes. The answer is sent as
   * JSON; a `Response` is sent as it is (a small HTML page, a file).
   */
  handler: (ctx: ServiceContext, request: ModuleRequest) => Promise<unknown>
}

/**
 * Manifest of an extension module. The core parts are declared here; the parts a feature owns (settings,
 * collections, data sources, publish checks, MCP tools, retention, personal data, consent, the
 * admin's pages, sidebar, dashboard widgets, entry panels and settings sections) are
 * added by that feature's `manifest.ts` (module augmentation, decision 0003), which also checks and registers
 * them. See shade-docs: content/4.developers/3.plugins/2.manifest.md.
 */
export interface ShadeModule<N extends string = string> {
  /** kebab-case, unique. Prefix of its tables (snake_case), actions, routes and admin paths. */
  name: N
  /** Semver of the module. */
  version: string
  description: string
  /**
   * The SHADE versions it works with (decision 0011), e.g. `^0.1.0`: the loader refuses it on any other. Required for
   * server packages; modules in the image may leave it out while they move with core.
   */
  shade?: string

  /**
   * Other modules it builds on (decision 0012), by name, each with the versions it works with, within one major version
   * of it: an exact version (`1.2.0`), a caret (`^1.2.0`; for 0.x within the minor, as npm has it) or a tilde range
   * (`~1.2.0`), such as `{ website: '^1.0.0' }`; never `*`, an open end (`>=1.0.0`) or a range across major versions,
   * so a patch or minor release of `website` needs no new release of this module. The loader refuses it while one of them is missing or of another version, loads them
   * first, and refuses modules that require each other in a cycle. It counts as off while one of them is off: it can
   * only be switched on after them, and they cannot be switched off or uninstalled while it is on. Its `uses` may then
   * list the collections they share (`shares`).
   */
  requires?: Readonly<Record<string, string>>

  /**
   * What it offers the modules that require it (decision 0012). `collections`: its own collections whose actions
   * another module's `uses` may list, when that module requires this one; the rest of its collections stay its own.
   * `accountRoles` (shared roles, decision 0009): its own account roles whose abilities the account routes and `inScope` of a
   * module that requires it may check; giving and taking them stays with this module. Signed and shown on the consent
   * screen; an update that shares more asks again. Any other key is refused.
   */
  shares?: { collections?: readonly string[], accountRoles?: readonly string[] }
  /**
   * Calls it offers the modules that require it (decision 0012 point 25, D8; experimental): typed functions by name,
   * each with a Zod input and answer (`defineModuleCalls`). A caller reaches them with `callModule`; trusted modules
   * only. Its contract (the schemas) is published from a browser-safe entry of its package, for the callers.
   */
  provides?: ModuleProvides
  /**
   * What it hands other modules, by their name and the key they accept (decision 0012, `contributions.ts`): plain JSON,
   * such as `{ website: { starters: [...] } }`, the components it gives the website editor. Counted only while the
   * other module is installed and on, and checked against that module's `accepts` when read; never a requirement. At
   * most 256 KB in all. Untrusted modules may contribute too.
   */
  contributes?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /**
   * What other modules may hand it (trusted modules only): each key's schema. It reads them with
   * `moduleContributions(name, key)`; what doesn't fit its schema is left out (`contributionIssues`).
   */
  accepts?: Readonly<Record<string, z.ZodType>>

  /**
   * Runs after the module was switched on, with the admin's context made for the module (`forModule`): the admin's
   * rights, and `ctx.db`, kv and settings its own. Errors are logged, not returned.
   */
  onEnable?: (ctx: ServiceContext) => Promise<void>
  /** Runs after the module was switched off, with the context `onEnable` gets. */
  onDisable?: (ctx: ServiceContext) => Promise<void>

  /**
   * Called when an admin uninstalls the module (decision 0011): after the backup, before its data and settings are
   * removed, inside the same transaction (`ctx.db` is it, running as the module). For cleaning up what core doesn't know about (a webhook
   * at an outside service, files). Throwing stops the uninstall; nothing is removed then.
   */
  onUninstall?: (ctx: ServiceContext) => Promise<void>
  /**
   * Seals the module's own sealed values again when the operator rotates APP_SECRET (`rotate-secrets`, decision 0007
   * point 12); trusted modules only. For what it keeps in its own tables with `ctx.vault.seal`: `ctx.vault.isCurrent(value)`
   * says whether a value is sealed with the current key, and `ctx.vault.reseal(value)` gives it sealed with that key (the
   * same string when it already is). Runs as the module, whether it is on or off, and again on every run of the
   * command, so it must leave current values alone. Resolves to how many values it sealed again. Its settings marked
   * secret are core's to seal again.
   */
  onSecretsRotated?: (ctx: ServiceContext) => Promise<number>
  /**
   * Checks before the module is switched off (decision 0011): open business it knows about. `block` stops the
   * switch (bookings in the next 24 hours), `warn` is shown in the impact report (unpaid orders). They get the admin's
   * context made for the module (`forModule`), a second time inside the switch's transaction.
   */
  guards?: (ctx: ServiceContext) => Promise<ModuleGuard[]>

  db?: {
    /** Drizzle tables. Every table name must start with `<name in snake_case>_`. */
    tables: Record<string, PgTable>
    /**
     * The module's drizzle-kit migrations folder, relative to the module's own folder (`plugins/<name>/`), e.g.
     * `migrations`. Resolved against the server's modules directory (`PLUGINS_DIR`), never through
     * `import.meta.url`, which points into the bundle once the server is built.
     */
    migrationsFolder: string
    /**
     * Its collections' tables: the `collectionTables` of `server/collections.generated.sql.ts`, which
     * `shade-module collections` writes from `collections` (their tables are in its migrations too). Required with
     * collections.
     */
    collectionTables?: Record<string, unknown>
  }

  server?: {
    /** Mounted under `/api/packages/<name>` (session/token) or `/api/v1/account/<name>` (public/account). */
    routes: ModuleRoute[]
  }

  permissions?: {
    /**
     * Every action the module checks, with its classes (decision 0010 point 4): what may never hold it (`admin`,
     * `in-person`, `reauth`, `never-module`, `never-ai`; `[]` for none). Each must also be declared in
     * `ActionRegistry` (declaration merging).
     */
    actions: Readonly<Partial<Record<InstalledModuleAction<N>, readonly ActionClass[]>>>
    /** Default grants for editors and AI team members (admin gets all; a module's actor only what `uses` lists). */
    grants?: Partial<Record<GrantableRole, readonly InstalledModuleAction<N>[]>>
    /**
     * The module's team roles, by short name (`shop-manager`): custom roles of the module, given to editors on the Team
     * screen. Each names only the module's own actions (`required`, always held; `actions`, held by default) and its
     * own roles (`{ action: 'team.roles.give', roles }` in `required`: a holder may invite, create, remove and move
     * members of these roles). Anything else is refused at load.
     */
    roles?: Readonly<Record<string, ModuleTeamRole<InstalledModuleAction<N>>>>
  }

  /**
   * What the module's own actor may do (decision 0011): the core actions, collections' actions (core's and its own,
   * never another module's) and its own actions its schedules, its public and account routes and the
   * events it hears (`on`) need, such as `collections.posts.read` or `media.read`. Nothing else, nothing by default.
   * The install consent lists them, and an update that asks for more asks again. Session routes keep the editor's own
   * rights; these never add to them. Admins' actions (accounts, tokens, roles,
   * settings, theme, modules, the audit and error logs) and everything
   * MCP never reaches (uploading media, publishing and deleting pages, redirects, releases, rebuilds) can never be
   * listed. Not for untrusted modules.
   */
  uses?: readonly InstalledModuleUse<N>[]

  /**
   * Set only for untrusted modules (decision 0011), by the code that builds them from their sandbox package:
   * they run in the sandbox, with what the admin consented to. `validateModule` refuses it on a trusted module.
   */
  sandbox?: { author: string | null, capabilities: readonly string[], hosts: readonly string[], installedAt: string, stoppedReason?: string | null, signedBy?: string | null }

  /**
   * Schedules: timed work (e.g. releasing expired stock reservations), each with a short name and an interval or a
   * cron expression (`ModuleSchedule`). Trusted modules only. Run by the worker container role only (decision 0004
   * point 3), on one worker per due time, never overlapping with itself; each run is one transaction with a
   * ServiceContext with `via: 'cli'` and the module's own actor, which may do what `uses` lists and nothing more
   * (decision 0011). `signal` aborts when the run's lease is lost (another worker may then run it): the run's
   * transaction is rolled back, so stop early and keep the work idempotent.
   */
  schedules?: ModuleSchedule[]

  /**
   * Outside hosts the module's site parts (`site`) or admin screens (`admin`) load from, by kind: an embedded map's
   * `frame`, a video's `media`, an API's `connect`. Added to that side's Content-Security-Policy, the site's only
   * while the module is on. Each source is `https://` plus a host name (`https://*.example.com` for its subdomains, but
   * never for `script`, where a wildcard could span a shared host).
   */
  allowedSources?: { site?: ContentSources, admin?: ContentSources }

  /**
   * What the module may do (decision 0011 point 11): each capability required (the default) or optional, with its
   * parameters, such as `{ http: {}, email: {}, network: { hosts: ['api.example.com'] } }`. Strict: a capability or
   * parameter SHADE doesn't know is refused. Each capability is allowed for trusted modules, untrusted ones or both;
   * the loader refuses a required one the module's trust doesn't allow. `shade-module build` refuses a manifest whose
   * parts need a capability it doesn't declare (its routes `http`, its schedules `schedule`, its account roles `accounts`…) and
   * writes the declaration into the package, where the signature covers it; the install consent and the Modules page
   * are generated from it, and an update that asks for more asks again. Needing email or accounts is a
   * capability too (`email`, `accounts`; the manifest's `services` key is gone).
   */
  capabilities?: ModuleCapabilities
  /**
   * Processes (decision 0013 point 12): long-running work, such as a connection the module keeps open. Trusted modules
   * only. Each `{ name, run(ctx, signal) }` runs on the worker container role only, in a worker thread of its own with
   * a heap limit, as the module's own actor (what `uses` lists, nothing more), until `signal` aborts; ending or
   * throwing before that is a crash: it starts again with backoff (1 s doubling to 5 min), and is marked failed after
   * its maximum restarts until an admin restarts it. Each needs its parameters under its name in the `process`
   * capability: `capabilities: { process: { processes: { presence: { mode: 'singleton' } } } }` (`mode` `singleton`,
   * one copy per instance on a lease, or `per-instance`, one on every worker; `memoryMb` 64–256, default 64;
   * `stopTimeoutMs` 1000–30000, default 10000; `maxRestarts` 1–50, default 10). Its state shows on the Modules page.
   */
  processes?: readonly ModuleProcess[]
  /**
   * Thread tasks (decision 0013 point 21): work a trusted module runs in a worker thread with a time and a memory
   * budget, so it never holds up the API (the website's accessibility check). Trusted modules only. Each is a function
   * of plain data that returns plain data (both cross to the thread and back as structured clones), started with
   * `runThreadTask(ctx, name, input, { timeoutMs, memoryMb })`: the thread loads the module's entry, runs the task and
   * ends; it gets no database, no context and no environment.
   */
  threadTasks?: Readonly<Record<string, ModuleThreadTask>>
  /**
   * The module's own health check (decision 0013 point 19), for what only it knows, such as an expired provider key:
   * `(ctx, signal) => Promise<{ ok, note? }>`. The worker calls it every 5 minutes as the module's own actor, with a
   * 10 s limit (`signal` aborts then); no answer in time, or throwing, counts as unhealthy. The Modules page shows it
   * beside what SHADE measures itself (its processes, schedules and errors). Not a capability. An untrusted module
   * declares `health: true` in its sandbox package and answers `GET /__shade/health`.
   */
  health?: ModuleHealthCheck
}

/**
 * A module's own health check (decision 0013 point 19): `ok` and an optional note for the Modules page. SHADE measures
 * the rest of a module's health itself; this is only what the module alone knows.
 */
export type ModuleHealthCheck = (ctx: ServiceContext, signal: AbortSignal) => Promise<{ ok: boolean, note?: string }>

/**
 * A module's thread task (decision 0013 point 21): its input as plain data, and what it returns (or resolves to) as
 * plain data. It runs in a worker thread of its own, without SHADE's context: what it needs comes in its input.
 */
export type ModuleThreadTask = (input: unknown) => unknown

/**
 * How long a public `GET` route's answer may be cached (`ModuleRoute.cache`, decision 0013 point 18): SHADE sets
 * `Cache-Control: public, max-age=…, stale-while-revalidate=…` from it on 200 answers that set no cookie, and drops
 * the module's own cache headers.
 */
/**
 * How an incoming webhook route is checked (experimental, decision 0002 point 9.9; `kernel/protection/webhooks.ts`): the
 * scheme (`hmac` with its `header` and maybe `deliveryIdHeader`, Stripe's `stripe`, or Standard Webhooks' `standard`),
 * the timestamp within five minutes for the schemes that sign one, then the signature with `secret` or, while the
 * provider rotates, `previousSecret`: each names one of the module's secret settings (`settings.secrets`, sealed in the
 * vault). While both are empty every call is refused. A delivery whose id was handled before gets the first answer
 * again, without running the handler. Every refusal is 401 "Invalid signature", audited once a minute per route.
 */
export type ModuleRouteWebhook = WebhookScheme & { secret: string, previousSecret?: string }

export interface ModuleRouteCache {
  /** Seconds a cache may serve the answer as fresh: a whole number from 1 to 86400 (a day). */
  maxAgeSeconds: number
  /** Seconds more a cache may serve it while it fetches a new one: a whole number from 1 to 86400. */
  staleWhileRevalidateSeconds?: number
}

/** The longest a route's `cache` may keep an answer, fresh or stale: a day (decision 0013 point 18). */
export const MAX_ROUTE_CACHE_SECONDS = 86_400

/**
 * What is wrong with a route's `cache` (decision 0013 point 18): only on public `GET` routes, as
 * `{ maxAgeSeconds, staleWhileRevalidateSeconds? }`, each a whole number of seconds from 1 to a day. One check for
 * trusted modules (the loader) and untrusted ones (the sandbox package's schema).
 */
export function routeCacheProblems(route: { method: string, auth?: unknown }, cache: unknown): string[] {
  if (cache === undefined) return []
  const problems: string[] = []
  const auth = routeAuthKind(route as Pick<ModuleRoute, 'auth'>)
  if (auth !== 'public' || route.method !== 'GET') {
    problems.push('only public GET routes may be cached: account, session and token answers are never kept (no-store)')
  }
  const seconds = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ROUTE_CACHE_SECONDS
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) return [...problems, 'cache must be { maxAgeSeconds, staleWhileRevalidateSeconds? }']
  const { maxAgeSeconds, staleWhileRevalidateSeconds, ...rest } = cache as Record<string, unknown>
  if (Object.keys(rest).length) problems.push(`cache has keys SHADE does not know: ${Object.keys(rest).join(', ')} (only maxAgeSeconds and staleWhileRevalidateSeconds)`)
  if (!seconds(maxAgeSeconds)) problems.push(`cache.maxAgeSeconds must be a whole number of seconds from 1 to ${MAX_ROUTE_CACHE_SECONDS}`)
  if (staleWhileRevalidateSeconds !== undefined && !seconds(staleWhileRevalidateSeconds)) problems.push(`cache.staleWhileRevalidateSeconds must be a whole number of seconds from 1 to ${MAX_ROUTE_CACHE_SECONDS}`)
  return problems
}

/** A realtime topic (`ModuleRoute.realtime`, `sendRealtimeUpdate`, a socket's topics): 1 to 200 letters, digits and `:._-`. */
export const REALTIME_TOPIC = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/

/** What is wrong with a route's `realtime` (decision 0014 point 11): a function, on a public or account GET route with an answer and no cache. */
export function routeRealtimeProblems(route: { method: string, auth?: unknown, answer?: unknown, cache?: unknown }, realtime: unknown): string[] {
  if (realtime === undefined) return []
  if (typeof realtime !== 'function') return ['realtime must be a function of the request that gives its topic']
  const auth = routeAuthKind(route as Pick<ModuleRoute, 'auth'>)
  const problems: string[] = []
  if ((auth !== 'public' && auth !== 'account') || route.method !== 'GET') problems.push('only public and account GET routes have realtime updates')
  if (route.answer === undefined) problems.push('a realtime route says what it answers (answer)')
  if (route.cache !== undefined) problems.push('a realtime route is never cached')
  return problems
}

/** The core parts: the parts of a manifest the kernel itself handles; every other key is a feature part (`manifest-parts.ts`). */
export const CORE_PARTS: readonly string[] = [
  'name', 'version', 'description', 'shade', 'requires', 'provides', 'shares', 'contributes', 'accepts', 'capabilities', 'onEnable', 'onDisable', 'onUninstall', 'onSecretsRotated', 'guards',
  'db', 'server', 'permissions', 'uses', 'sandbox', 'schedules', 'processes', 'threadTasks', 'allowedSources', 'health'
]

/** One finding of a module's `guards`. `message` is shown to the admin as is (a translation key also works). */
export interface ModuleGuard {
  level: 'block' | 'warn'
  message: string
}

/** Identity helper that type-checks a manifest against its own name. */
export function defineModule<const N extends string>(plugin: ShadeModule<N>): ShadeModule<N> {
  return plugin
}

/** Any module, whatever its name (catalog lists, the loader). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyModule = ShadeModule<any>
