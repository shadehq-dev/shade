import { SHADE_VERSION } from '../version'
import { isVersionRange, satisfiesVersion } from './compat'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getTableName, sql } from 'drizzle-orm'
import { CORE_ACTIONS } from '../actions'
import { asPluginItself, type ServiceContext } from '../context'
import type { Database } from '../db'
import { runMigrations } from '../db/migrate'
import { createHookRunner, type HookRunner } from '../hooks'
import { clearPluginGrants, listActions, pluginUseProblem, registerActions, setPluginGrants, unregisterActions } from '../permissions'
import { CORE_PARTS, PLUGIN_ROUTE_AUTHS, routeAuthKind, type AnyPlugin, type PluginRoute, type PluginRouteAuthKind, type ShadePlugin } from './define'
import { namespaceProblem, pluginKey, repeatProblems, shortKeyProblem, snakeName } from './names'
import { manifestParts } from './manifest-parts'
import { capabilityProblems, servicesOfCapabilities } from './capabilities'
import { trustClaimProblems, TRUST_CLAIM_KEYS, type PluginTrustLevel } from './trust'
import { orderByRequirements, requiredPlugins, requirementProblems, requiresShapeProblems } from './requires'
import { isPluginOn, setPluginRequirements, setPluginServices } from './switch'
import { ContentSources, mergeContentSources } from '../content-sources'
import { isPlainObject, visitorAbilityRef } from './visitor-groups'

export interface LoadedPlugins {
  plugins: readonly ShadePlugin[]
  /** Route table keyed by `<METHOD> /<plugin-name><path>`, matched by the API's dispatcher. */
  routes: ReadonlyMap<string, { plugin: string, route: PluginRoute }>
  hooks: HookRunner
  /** Schedules of every plugin, prefixed with the plugin name (`commerce.release-reservations`). */
  schedules: readonly BackgroundSchedule[]
}

/**
 * Periodic work: a plugin's schedule or one of core's own jobs (retention, email retries, …). A plugin's schedule names
 * its plugin and skips its ticks while it is off; core's jobs have none.
 */
export interface BackgroundSchedule {
  name: string
  plugin?: string
  intervalMs: number
  run: (ctx: ServiceContext) => Promise<void>
}

/** The plugins loaded at start (packages, development folders; on or off), for the plugins service. Empty until `loadPlugins` ran. */
let startPlugins: readonly ShadePlugin[] = []
/** Untrusted plugins (decision 0007), set at start and after every change by `setUntrustedPlugins`. */
let untrusted: readonly ShadePlugin[] = []
/** The route table of the last `loadPlugins`, which `setUntrustedPlugins` adds the untrusted plugins' routes to. */
let routeTable: Map<string, { plugin: string, route: PluginRoute }> | undefined
let untrustedHooks: HookRunner = { run: async () => {} }
/** The actions the last load registered, forgotten before the plugins load again (like every feature part's registrations). */
let loadedActions: string[] = []

/** Every installed plugin: those loaded at start (server packages, development folders), then the untrusted ones. */
export function installedPlugins(): readonly ShadePlugin[] {
  return [...startPlugins, ...untrusted]
}

/** True for an untrusted plugin (it runs in the sandbox). */
export function isUntrustedPlugin(name: string): boolean {
  return untrusted.some(plugin => plugin.name === name)
}

/**
 * What an untrusted plugin may have (decision 0007): these core parts, and the feature parts that accept untrusted
 * plugins (settings, blocks built from existing blocks). An allowlist, so a part added to plugins later stays closed
 * to untrusted ones until it is allowed.
 */
const UNTRUSTED_CORE_PARTS = ['name', 'version', 'description', 'shade', 'capabilities', 'server', 'hooks', 'sandbox']
const untrustedParts = () => new Set([...UNTRUSTED_CORE_PARTS, ...manifestParts().filter(part => part.untrusted).map(part => part.key)])

/**
 * Replaces the untrusted plugins (decision 0007): they join the plugins loaded at start (the Plugins screen, the switch, settings),
 * the route table and the hooks, without a restart. They may only have what an untrusted plugin can have
 * (`untrustedParts`): settings, routes, hooks, email and blocks built from existing blocks. A name a plugin loaded at start has, or one that fails
 * `validatePlugin`, is refused (Error) and nothing changes.
 */
export function setUntrustedPlugins(plugins: readonly ShadePlugin[], onHookError: (pluginName: string, hook: string, error: unknown) => void = (pluginName, hook, error) => console.error(`[plugins] ${pluginName} hook ${hook} failed`, error)): void {
  for (const plugin of plugins) {
    if (startPlugins.some(other => other.name === plugin.name)) throw new Error(`Untrusted plugin "${plugin.name}" has the name of a trusted plugin`)
    const allowed = untrustedParts()
    const other = partsOf(plugin).filter(key => !allowed.has(key))
    if (other.length) {
      throw new Error(`Untrusted plugin "${plugin.name}" may only have settings, routes, hooks, email and blocks built from existing blocks`)
    }
    // Visitor identity is for trusted plugins only (decision 0011; 0007 unchanged).
    if (plugin.server?.routes.some(route => route.auth !== 'public' && route.auth !== 'session')) {
      throw new Error(`Untrusted plugin "${plugin.name}" may only have public and session routes`)
    }
    // Its capabilities against its trust (decision 0008): a sandbox package asking for one only trusted plugins have is
    // refused at install already; this is the second wall.
    validatePlugin(plugin, 'untrusted')
  }
  // All or nothing: the feature parts first, back to the plugins before when one throws; the route table only after.
  try {
    for (const part of manifestParts()) part.untrusted?.(plugins)
  } catch (error) {
    for (const part of manifestParts()) part.untrusted?.(untrusted)
    throw error
  }
  if (routeTable) {
    for (const [key, entry] of routeTable) if (untrusted.some(plugin => plugin.name === entry.plugin)) routeTable.delete(key)
    for (const plugin of plugins) {
      for (const route of plugin.server?.routes ?? []) routeTable.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    }
  }
  untrusted = plugins
  setPluginServices(installedPlugins().map(plugin => [plugin.name, servicesOfCapabilities(plugin.capabilities)] as const))
  untrustedHooks = createHookRunner(plugins, onHookError)
}

/**
 * Runs plugins' schedules, and core jobs such as retention, on their intervals (admin role only).
 * - One timer per schedule (`setInterval(...).unref()`); a tick is skipped while the previous run is still going.
 * - Each run gets a fresh ServiceContext from `contextFactory(name)` (the caller uses `via: 'cli'` and the
 *   system actor, for core's jobs). A plugin's schedule runs as the plugin's own actor instead, whatever the factory
 *   gives: it may do what the plugin's `uses` lists and nothing more (decision 0008), never what an admin may.
 * - With several admin replicas only one runs a schedule at a time: each run holds `pg_try_advisory_lock` on its
 *   name and skips when another process has it.
 * - Errors are reported with the schedule's name and never crash the process.
 * - Schedules of plugins that are switched off skip their ticks.
 * @returns a stop function for graceful shutdown.
 */
export function startSchedules(
  schedules: readonly BackgroundSchedule[],
  contextFactory: (name: string) => ServiceContext,
  onError: (name: string, error: unknown) => void = (name, error) => console.error(`[plugins] schedule ${name} failed`, error)
): () => void {
  const timers = schedules.map((schedule) => {
    let running = false
    const tick = async () => {
      if (running || (schedule.plugin && !isPluginOn(schedule.plugin))) return
      running = true
      const ctx = contextFactory(schedule.name)
      // A transaction pins one connection, so the session lock and its release happen on the same one.
      try {
        await ctx.db.transaction(async (tx) => {
          const [row] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${schedule.name})) as locked`)
          if (!row?.locked) return
          const run: ServiceContext = { ...ctx, db: tx as unknown as Database }
          // A plugin's schedule: a context core made for the plugin, acting as itself (so `actAsPlugin` takes it too).
          await schedule.run(schedule.plugin ? asPluginItself(run, schedule.plugin) : run)
        })
      } catch (error) {
        onError(schedule.name, error)
      } finally {
        running = false
      }
    }
    const timer = setInterval(() => void tick(), schedule.intervalMs)
    timer.unref()
    return timer
  })
  return () => {
    for (const timer of timers) clearInterval(timer)
  }
}

export interface LoadPluginsOptions {
  db: Database
  /** Apply each plugin's migrations (production start; dev uses `pnpm db:migrate`). */
  migrate: boolean
  /** Each plugin's own folder (an unpacked package, a development folder): name → folder. Manifest paths are relative to it. */
  pluginDirs?: Readonly<Record<string, string>>
  /** Otherwise a folder holding one folder per plugin (`<pluginsDir>/<name>/`), as core's tests keep their fixtures. */
  pluginsDir?: string
  onHookError?: (pluginName: string, hook: string, error: unknown) => void
}

/** A plugin's own folder: where it was unpacked or found, else `<pluginsDir>/<name>`. */
function dirOf(plugin: ShadePlugin, options: Pick<LoadPluginsOptions, 'pluginsDir' | 'pluginDirs'>): string {
  const dir = options.pluginDirs?.[plugin.name] ?? (options.pluginsDir ? resolve(options.pluginsDir, plugin.name) : undefined)
  if (!dir) throw new Error(`Plugin "${plugin.name}": no folder to find its migrations in`)
  return dir
}

/** Names a plugin may not take: core action namespaces, core's parts, built-in collections and the API's URL prefixes. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...CORE_ACTIONS.map(action => action.split('.')[0]!),
  'collections', 'plugins', 'visitor', 'public', 'api', 'auth', 'account', 'mcp', 'core', 'shade', 'admin',
  // The areas for managing plugins under `/api/plugins` (cleanup step 7b; `capabilities`, decision 0008; `trust`,
  // decision 0007).
  'catalog', 'packages', 'uploads', 'capabilities', 'trust',
  'payments', 'email', 'forms', 'visitors', 'scheduling', 'consent', 'privacy', 'retention', 'data', 'ai',
  'pages', 'navigation', 'footer', 'posts'
  // TODO: add 'approvals' and 'processes' (the plugin platform's management areas under `/api/plugins`) with the PRs
  // that mount them (plugin platform design §6); adding them now would refuse plugin names.
])

/** The manifest keys a plugin sets. */
const partsOf = (plugin: ShadePlugin) => Object.keys(plugin).filter(key => (plugin as unknown as Record<string, unknown>)[key] !== undefined)

/**
 * Checks a manifest before anything is registered. Throws an Error listing every problem:
 * - Every key is a core part (`CORE_PARTS`) or the key of a registered feature part (`manifest-parts.ts`): a part whose feature
 *   isn't loaded is refused, never ignored.
 * - `name` is kebab-case and not reserved (`RESERVED_NAMES`).
 * - No `trust`, `trusted` or `approval` key (`trustClaimProblems`): SHADE works trust out itself (decision 0007).
 * - `capabilities` (decision 0008) names capabilities and parameters SHADE knows, and asks for no required one the
 *   plugin's trust doesn't allow or SHADE doesn't offer yet (`capabilityProblems`; `trust` is untrusted for the sandbox's
 *   plugins). The manifest's `services` is gone: a plugin declares the email, payments or users capability instead.
 * - Table names start with `<snake_name>_`.
 * - Every action starts with `<name>.`; grants only reference the plugin's own actions, and never to the `plugin` role.
 * - `uses` (decision 0008) lists core actions, collections' actions and the plugin's own, each once, none that stays
 *   with admins (`pluginUseProblem`); whether each exists is checked once the catalog is registered.
 * - Route paths start with `/`, method + path unique; every route has a known auth mode; public routes declare a
 *   rate limit, and only visitor routes count per visitor (decision 0011).
 * - Then each feature part's own checks (block types, collections, publish checks, MCP tools, settings, consent, the admin's
 *   pages, sidebar, widgets, panels and settings sections, …).
 */
export function validatePlugin(plugin: ShadePlugin, trust: PluginTrustLevel = plugin.sandbox ? 'untrusted' : 'trusted'): void {
  const { name } = plugin
  const problems: string[] = []
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`name "${name}" must be kebab-case`)
  if (RESERVED_NAMES.has(name)) problems.push(`name "${name}" is reserved by core`)
  if (plugin.shade !== undefined && !isVersionRange(plugin.shade)) problems.push(`shade "${plugin.shade}" must be a version range such as ^${SHADE_VERSION}`)
  const featureParts = manifestParts()
  const known = new Set([...CORE_PARTS, ...featureParts.map(part => part.key)])
  // Trust is SHADE's to decide (decision 0007): a manifest claiming it is refused, even if a feature took the key.
  const claims = trustClaimProblems(plugin as unknown as Record<string, unknown>)
  problems.push(...claims)
  for (const key of partsOf(plugin)) {
    if ((TRUST_CLAIM_KEYS as readonly string[]).includes(key)) continue
    // The foundation services became capabilities (decision 0008 point 1).
    if (key === 'services') problems.push('services is gone: declare the email, payments or users capability instead (capabilities: { email: {} })')
    else if (!known.has(key)) problems.push(`"${key}" is not a part SHADE knows (is the feature that owns it loaded? see exports/plugins.ts)`)
  }
  // The capabilities declaration (decision 0008): strict, and checked against the plugin's trust (§3.5 of the plugin
  // platform design): a required capability its trust doesn't allow, or this SHADE doesn't offer yet, is refused.
  problems.push(...capabilityProblems(plugin, trust))

  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const problem = namespaceProblem(name, 'table', getTableName(table), 'snake')
    if (problem) problems.push(problem)
  }
  for (const side of ['site', 'admin'] as const) {
    const sources = plugin.allowedSources?.[side]
    if (sources && !ContentSources.safeParse(sources).success) problems.push(`allowedSources for the ${side} must be https:// host names, by kind (img, media, frame, connect, script, style, font)`)
  }

  const actions = new Set<string>(plugin.permissions?.actions ?? [])
  for (const action of actions) {
    const problem = namespaceProblem(name, 'action', action, 'dot')
    if (problem) problems.push(problem)
  }
  for (const schedule of plugin.schedules ?? []) {
    const problem = shortKeyProblem('schedule', schedule.name)
    if (problem) problems.push(problem)
  }
  problems.push(...repeatProblems('schedule', (plugin.schedules ?? []).map(schedule => schedule.name)))
  for (const [role, granted] of Object.entries(plugin.permissions?.grants ?? {})) {
    // A plugin's actor holds its own plugin's `uses` only (decision 0008): no plugin grants to every plugin.
    if (role === 'plugin') problems.push('permissions.grants cannot grant to the plugin role: list what the plugin itself does in uses')
    for (const action of granted ?? []) {
      if (!actions.has(action)) problems.push(`grant of "${action}" to ${role} is not one of the plugin's own actions`)
    }
  }
  if (plugin.uses !== undefined) {
    if (!Array.isArray(plugin.uses)) problems.push('uses must be a list of actions')
    else {
      const uses = plugin.uses as readonly string[]
      for (const action of uses) {
        const problem = pluginUseProblem(name, action)
        if (problem) problems.push(problem)
        else if (action.startsWith(`${name}.`) && !actions.has(action)) problems.push(`"${action}" in uses is not one of the plugin's own actions`)
      }
      problems.push(...repeatProblems('use', uses))
    }
  }

  const routeKeys = new Set<string>()
  for (const route of plugin.server?.routes ?? []) {
    if (!route.path.startsWith('/')) problems.push(`route "${route.path}" must start with /`)
    const key = `${route.method} ${route.path}`
    if (routeKeys.has(key)) problems.push(`route ${key} is declared twice`)
    routeKeys.add(key)
    const auth = routeAuthKind(route)
    if (route.crossOrigin && auth !== 'public') problems.push(`route ${key}: only public routes may be cross-origin`)
    if (typeof route.auth === 'object' && route.auth !== null) problems.push(...visitorAbilityAuthProblems(key, route.auth))
    else if (route.auth !== undefined && !PLUGIN_ROUTE_AUTHS.includes(auth)) problems.push(`route ${key}: auth "${String(route.auth)}" is not one of ${PLUGIN_ROUTE_AUTHS.join(', ')}, or { visitor: '<ability>' }`)
    // Anyone on the internet can call a public route: it needs a limit, as an untrusted plugin's does (decision 0011).
    if (auth === 'public' && !route.rateLimit) problems.push(`route ${key}: a public route needs a rate limit`)
    if (route.rateLimit) problems.push(...rateLimitProblems(key, auth, route.rateLimit))
    // A webhook is called by a provider's server, never by a visitor's browser.
    if (auth === 'visitor' && route.webhook) problems.push(`route ${key}: a visitor route cannot be a webhook`)
  }

  problems.push(...requiresShapeProblems(plugin))
  problems.push(...sharesProblems(plugin))
  for (const part of featureParts) part.validate?.(plugin, problems)

  if (problems.length) throw new Error(`Plugin "${name}" is invalid:\n- ${problems.join('\n- ')}`)
}

/**
 * What is wrong with a visitor route's `{ visitor: '<ability>' }` (decision 0011): only that key, naming an ability of
 * the plugin's own (`bookings.read`) or of a plugin it requires (`appointments:bookings.read`). Whether one of the
 * plugin's groups gives it, or a shared group of the required plugin, is the visitors feature part's check.
 */
function visitorAbilityAuthProblems(key: string, auth: object): string[] {
  if (!isPlainObject(auth) || Object.keys(auth).some(part => part !== 'visitor')) return [`route ${key}: auth must be 'visitor' or { visitor: '<ability>' }, nothing else`]
  if (visitorAbilityRef(auth.visitor)) return []
  return [`route ${key}: { visitor: ${JSON.stringify(String(auth.visitor)).slice(0, 120)} } is not an ability: lowercase words joined by dots (bookings.read), or <plugin>:<ability> for a plugin it requires`]
}

/** What a plugin may share, each a list of its own names (decisions 0009, 0011). */
const SHARE_KINDS: Readonly<Record<string, string>> = { collections: 'collection slugs', visitorGroups: 'visitor group names' }

/**
 * What is wrong with `shares` (decisions 0009, 0011): `collections` and `visitorGroups`, each a list of names given
 * once. Whether each is one of the plugin's own is the check of the feature part that owns them (collections, visitors). Any
 * other key is refused, never ignored.
 */
function sharesProblems(plugin: ShadePlugin): string[] {
  const shares = plugin.shares as unknown
  if (shares === undefined) return []
  if (!isPlainObject(shares)) return ['shares must be { collections: [...], visitorGroups: [...] }']
  const problems = Object.keys(shares).filter(key => !Object.hasOwn(SHARE_KINDS, key)).map(key => `shares.${key}: a plugin can share only its collections and its visitor groups (decisions 0009, 0011)`)
  for (const [kind, what] of Object.entries(SHARE_KINDS)) {
    const names = shares[kind]
    if (names === undefined) continue
    if (!Array.isArray(names) || names.length > 500 || names.some(name => typeof name !== 'string')) problems.push(`shares.${kind} must be a list of the plugin's ${what}`)
    else problems.push(...repeatProblems(kind === 'collections' ? 'shared collection' : 'shared visitor group', names as string[]))
  }
  return problems
}

/**
 * What a route may count its rate limit by (decision 0011): a public route per IP only, since anyone can send a new
 * token or none; a visitor route per IP or per visitor; an editor's or the site build's route per IP or per token.
 */
const RATE_LIMIT_KEYS: Record<PluginRouteAuthKind, readonly string[]> = { public: ['ip'], visitor: ['ip', 'visitor'], session: ['ip', 'token'], token: ['ip', 'token'] }

/** What is wrong with a route's rate limit: its key, and a limit and window an untrusted plugin's route would need too. */
function rateLimitProblems(key: string, auth: PluginRouteAuthKind, limit: NonNullable<PluginRoute['rateLimit']>): string[] {
  const problems: string[] = []
  // An unknown auth mode is reported on its own.
  const keys = RATE_LIMIT_KEYS[auth] as readonly string[] | undefined
  if (keys && !keys.includes(limit.key)) {
    problems.push(limit.key === 'visitor'
      ? `route ${key}: only visitor routes can be limited per visitor`
      : `route ${key}: a ${auth} route's rate limit counts per ${keys.join(' or ')}, not "${String(limit.key)}"`)
  }
  if (!Number.isSafeInteger(limit.limit) || limit.limit < 1) problems.push(`route ${key}: rateLimit.limit must be a whole number of at least 1`)
  if (!Number.isSafeInteger(limit.windowMs) || limit.windowMs < 1000) problems.push(`route ${key}: rateLimit.windowMs must be a whole number of at least 1000 (one second)`)
  return problems
}

/**
 * Loads every installed plugin once at API start (decision 0007: all are loaded, their tables exist; the
 * plugin switch decides which are on).
 *
 * Steps, in order, all before the API serves requests:
 * 1. The given plugins (packages and development folders), rejecting duplicate names, and plugins whose required
 *    plugins (`requires`, decision 0009) are not among them, are of a version outside the range, or require each
 *    other in a cycle. Required plugins come first in everything below, so their parts are registered first.
 * 2. `validatePlugin` each, and check that no action or block type is already taken.
 * 3. Migrations (`options.migrate`): each plugin with `db` runs drizzle's migrator on
 *    `<pluginsDir>/<name>/<db.migrationsFolder>` with its own history table `__drizzle_migrations_<snake_name>`.
 * 4. Permissions: `registerActions(name, permissions.actions, permissions.grants)`; once every feature part registered (the
 *    collections' actions too), the plugin's own actor gets exactly its `uses` (`setPluginGrants`, decision 0008),
 *    and an action SHADE doesn't know refuses the whole load.
 * 5. Routes: build the route table (the API dispatches `/api/plugins/<name>/*` and `/api/v1/visitor/<name>/*`).
 * 6. Hooks: `createHookRunner(plugins, onHookError)`.
 * 7. Schedules: collected into `schedules`; the API's admin role starts them (`startSchedules`) — never the public role.
 * 8. Every feature part registers itself (blocks, data sources, collection tables, publish checks, payments, MCP tools,
 *    retention, personal data, consent; `manifest-parts.ts`). The collections feature part's `finish` registers the content model once
 *    every plugin's blocks and tables are.
 *
 * The admin's parts (pages, sidebar, widgets, panels, settings sections; decision 0009) are checked by their feature part and
 * shown by the admin: development plugins' built in by its Nuxt module (`apps/admin/modules/shade-plugins.ts`),
 * server packages' read from the API at runtime.
 * Loading is all-or-nothing: every check runs before anything is registered, so a failing plugin leaves the
 * registries untouched.
 */
export async function loadPlugins(all: readonly AnyPlugin[], options: LoadPluginsOptions): Promise<LoadedPlugins> {
  const names = new Set<string>()
  for (const plugin of all as readonly ShadePlugin[]) {
    if (names.has(plugin.name)) throw new Error(`Plugin "${plugin.name}" is given twice`)
    names.add(plugin.name)
  }
  // The plugins they build on (decision 0009): there, of a version in range, never in a cycle; and loaded first.
  const unmet = requirementProblems(all as readonly ShadePlugin[])
  if (unmet.length) throw new Error(`The plugins' requirements are not met:\n- ${[...new Set(unmet.map(entry => entry.problem))].join('\n- ')}`)
  const plugins: readonly ShadePlugin[] = orderByRequirements(all as readonly ShadePlugin[])

  // The plugins' own actions from an earlier load are not taken: they are registered again.
  const taken = new Set(listActions().filter(action => !loadedActions.includes(action)))
  for (const plugin of plugins) {
    validatePlugin(plugin)
    if (plugin.shade !== undefined && !satisfiesVersion(SHADE_VERSION, plugin.shade)) {
      throw new Error(`Plugin "${plugin.name}" works with SHADE ${plugin.shade}, this is SHADE ${SHADE_VERSION}`)
    }
    for (const action of plugin.permissions?.actions ?? []) {
      if (taken.has(action)) throw new Error(`Plugin "${plugin.name}": action "${action}" is already registered`)
    }
    for (const part of manifestParts()) {
      const [conflict] = part.conflicts?.(plugin) ?? []
      if (conflict) throw new Error(`Plugin "${plugin.name}": ${conflict}`)
    }
    if (options.migrate && plugin.db) {
      const folder = resolve(dirOf(plugin, options), plugin.db.migrationsFolder)
      if (!existsSync(join(folder, 'meta', '_journal.json'))) {
        throw new Error(`Plugin "${plugin.name}": no migrations in ${folder} (run its db:generate)`)
      }
    }
  }

  // Checks across the plugins (the content model), before anything registers.
  const catalogProblems: string[] = []
  for (const part of manifestParts()) part.validateAll?.(plugins, catalogProblems)
  if (catalogProblems.length) throw new Error(`The plugins do not fit together:\n- ${catalogProblems.join('\n- ')}`)

  if (options.migrate) {
    for (const plugin of plugins) {
      if (!plugin.db) continue
      await runMigrations(options.db, resolve(dirOf(plugin, options), plugin.db.migrationsFolder), {
        migrationsTable: `__drizzle_migrations_${snakeName(plugin.name)}`
      })
    }
  }

  let registered: ReturnType<typeof registerCatalog>
  try {
    registered = registerCatalog(plugins)
  } catch (error) {
    // All or nothing: what validation could not foresee throws here, and the plugins loaded before come back.
    registerCatalog(startPlugins)
    throw error
  }
  const { routes, schedules } = registered
  startPlugins = plugins
  setPluginServices(installedPlugins().map(plugin => [plugin.name, servicesOfCapabilities(plugin.capabilities)] as const))
  setPluginRequirements(plugins.map(plugin => [plugin.name, Object.keys(requiredPlugins(plugin))] as const))
  routeTable = routes

  const onHookError = options.onHookError ?? ((pluginName, hook, error) => console.error(`[plugins] ${pluginName} hook ${hook} failed`, error))
  const loadedHooks = createHookRunner(plugins, onHookError)
  // Untrusted plugins hear the same events, after the ones loaded at start (setUntrustedPlugins).
  const hooks: HookRunner = {
    async run(ctx, name, payload) {
      await loadedHooks.run(ctx, name, payload)
      await untrustedHooks.run(ctx, name, payload)
    }
  }
  return { plugins, routes, hooks, schedules }
}

/** Forgets what the last load registered and registers `plugins`: actions, routes, schedules and every feature part. */
function registerCatalog(plugins: readonly ShadePlugin[]): { routes: Map<string, { plugin: string, route: PluginRoute }>, schedules: BackgroundSchedule[] } {
  const routes = new Map<string, { plugin: string, route: PluginRoute }>()
  const schedules: BackgroundSchedule[] = []
  const featureParts = manifestParts()
  for (const part of featureParts) part.reset?.()
  unregisterActions(loadedActions)
  loadedActions = []
  clearPluginGrants()
  for (const plugin of plugins) {
    if (plugin.permissions) {
      registerActions(plugin.name, plugin.permissions.actions as never[], plugin.permissions.grants as never)
      loadedActions.push(...plugin.permissions.actions)
    }
    for (const route of plugin.server?.routes ?? []) routes.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    for (const schedule of plugin.schedules ?? []) schedules.push({ ...schedule, name: pluginKey(plugin.name, schedule.name), plugin: plugin.name })
    for (const part of featureParts) part.register?.(plugin)
  }
  for (const part of featureParts) part.finish?.(plugins)
  // Only now is every action registered, collections' included: an unknown one throws, and the load is undone.
  for (const plugin of plugins) setPluginGrants(plugin.name, (plugin.uses ?? []) as readonly string[])
  return { routes, schedules }
}

/**
 * A `:param` segment, decoded; `null` for one that is malformed or names a folder step (`.`, `..`, also as `%2E%2E`):
 * passed on to a plugin's worker as a path, it would reach another of its routes.
 */
function paramValue(segment: string): string | null {
  let value: string
  try {
    value = decodeURIComponent(segment)
  } catch {
    return null
  }
  return value === '.' || value === '..' ? null : value
}

/**
 * Finds the route for a request: exact method, `:param` segments captured into `params`.
 * @returns `null` when nothing matches (the dispatcher answers 404).
 */
export function matchPluginRoute(
  routes: LoadedPlugins['routes'],
  method: string,
  pluginName: string,
  path: string
): { plugin: string, route: PluginRoute, params: Record<string, string> } | null {
  const wanted = path.split('/').filter(Boolean)
  for (const entry of routes.values()) {
    if (entry.plugin !== pluginName || entry.route.method !== method.toUpperCase()) continue
    const parts = entry.route.path.split('/').filter(Boolean)
    if (parts.length !== wanted.length) continue
    const params: Record<string, string> = {}
    const matches = parts.every((part, index) => {
      const segment = wanted[index]!
      if (part.startsWith(':')) {
        const value = paramValue(segment)
        if (value === null) return false
        params[part.slice(1)] = value
        return true
      }
      return part === segment
    })
    if (matches) return { plugin: entry.plugin, route: entry.route, params }
  }
  return null
}

/** The installed plugins that are on, by name: the site renders their site parts' `head` (decision 0009). */
export function pluginsOn(): string[] {
  return installedPlugins().filter(plugin => isPluginOn(plugin.name)).map(plugin => plugin.name)
}

/**
 * The outside hosts plugins add to a Content-Security-Policy: for the site, those of the plugins that are on; for the
 * admin, those of every installed plugin (the admin is one app, loaded before a plugin is switched on).
 */
export function pluginContentSources(side: 'site' | 'admin'): ContentSources {
  return mergeContentSources(installedPlugins().filter(plugin => side === 'admin' || isPluginOn(plugin.name)).map(plugin => plugin.allowedSources?.[side]))
}
