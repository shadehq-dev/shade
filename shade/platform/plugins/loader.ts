import { SHADE_VERSION } from '../version'
import { isVersionRange, satisfiesVersion } from './compat'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getTableName, sql } from 'drizzle-orm'
import { getBlock, registerBlock, setRuntimeBlocks } from '../../blocks/registry'
import { MCP_FORBIDDEN_ACTIONS, MCP_TOOLS } from '../../features/ai/server/mcp/tools'
import type { McpToolSpec } from '../../features/ai/server/mcp'
import { CORE_ACTIONS } from '../actions'
import type { ServiceContext } from '../context'
import type { Database } from '../db'
import { runMigrations } from '../db/migrate'
import { createHookRunner, type HookRunner } from '../hooks'
import { listActions, registerActions } from '../permissions'
import type { AnyPlugin, PluginRoute, ShadePlugin } from './define'
import { isPluginOn, setPluginServices } from './switch'
import { registerDataSource } from '../../features/data/server/sources'
import { registerPublishCheck } from '../../features/entries/server/publish-checks'
import { registerCollectionTables } from '../../features/entries/server/model'
import { registerPaymentHandler } from '../../features/payments/server/payments'
import { registerRetention } from '../../features/retention/server/retention'
import { ConsentCategory } from '../../features/consent/shared/consent'
import { ContentSources, mergeContentSources } from '../content-sources'
import { registerPersonalData } from '../../features/privacy/server/privacy'

export interface LoadedPlugins {
  plugins: readonly ShadePlugin[]
  /** Route table keyed by `<METHOD> /<plugin-name><path>`, matched by the CMS dispatcher. */
  routes: ReadonlyMap<string, { plugin: string, route: PluginRoute }>
  hooks: HookRunner
  /** Core MCP_TOOLS followed by every `safe-for-ai` plugin tool (see `activeMcpTools` for the ones that are on). */
  mcpTools: readonly McpToolSpec[]
  /** Plugin tool name → plugin name. */
  toolPlugins: ReadonlyMap<string, string>
  /** Background jobs of every plugin, prefixed with the plugin name (`commerce.release-reservations`). */
  jobs: readonly BackgroundJob[]
}

/** A periodic job. Plugin jobs name their plugin and skip their ticks while it is off; core jobs have none. */
export interface BackgroundJob {
  name: string
  plugin?: string
  intervalMs: number
  run: (ctx: ServiceContext) => Promise<void>
}

/** The catalog as loaded (every plugin, on or off), for the plugins service. Empty until `loadPlugins` ran. */
let catalog: readonly ShadePlugin[] = []
/** Plugins admins uploaded (decision 0034), set at start and after every change by `setUploadedPlugins`. */
let uploaded: readonly ShadePlugin[] = []
/** The route table of the last `loadPlugins`, which `setUploadedPlugins` adds the uploaded plugins' routes to. */
let routeTable: Map<string, { plugin: string, route: PluginRoute }> | undefined
let uploadedHooks: HookRunner = { run: async () => {} }

/** Every plugin: the built-in catalog, then the uploaded ones. */
export function catalogPlugins(): readonly ShadePlugin[] {
  return [...catalog, ...uploaded]
}

/** True for a plugin an admin uploaded (it runs in the sandbox). */
export function isUploadedPlugin(name: string): boolean {
  return uploaded.some(plugin => plugin.name === name)
}

/**
 * What an uploaded plugin may have (decision 0034). An allowlist, so a part added to plugins later stays closed to
 * uploaded ones until it is allowed here.
 */
const UPLOADED_PARTS = new Set(['name', 'version', 'description', 'shade', 'services', 'settings', 'server', 'blocks', 'hooks', 'sandbox'])

/**
 * Replaces the uploaded plugins (decision 0034): they join the catalog (the Plugins screen, the switch, settings),
 * the route table and the hooks, without a restart. They may only have what an uploaded plugin can have
 * (UPLOADED_PARTS): settings, routes, hooks, email and blocks built from existing blocks. A name a built-in plugin has, or one that fails
 * `validatePlugin`, is refused (Error) and nothing changes.
 */
export function setUploadedPlugins(plugins: readonly ShadePlugin[], onHookError: (pluginName: string, hook: string, error: unknown) => void = (pluginName, hook, error) => console.error(`[plugins] ${pluginName} hook ${hook} failed`, error)): void {
  for (const plugin of plugins) {
    if (catalog.some(builtIn => builtIn.name === plugin.name)) throw new Error(`Uploaded plugin "${plugin.name}" has the name of a built-in plugin`)
    const other = Object.keys(plugin).filter(key => !UPLOADED_PARTS.has(key) && (plugin as unknown as Record<string, unknown>)[key] !== undefined)
    if (other.length || plugin.services?.some(service => service !== 'email')) {
      throw new Error(`Uploaded plugin "${plugin.name}" may only have settings, routes, hooks, email and blocks built from existing blocks`)
    }
    // Only blocks built from existing blocks (decision 0040): no components of its own.
    if (plugin.blocks?.definitions.some(block => !block.template)) throw new Error(`Uploaded plugin "${plugin.name}" may only have blocks built from existing blocks`)
    validatePlugin(plugin)
  }
  if (routeTable) {
    for (const [key, entry] of routeTable) if (uploaded.some(plugin => plugin.name === entry.plugin)) routeTable.delete(key)
    for (const plugin of plugins) {
      for (const route of plugin.server?.routes ?? []) routeTable.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    }
  }
  setRuntimeBlocks(plugins.flatMap(plugin => plugin.blocks?.definitions ?? []))
  uploaded = plugins
  setPluginServices(catalogPlugins().map(plugin => [plugin.name, plugin.services ?? []] as const))
  uploadedHooks = createHookRunner(plugins, onHookError)
}

/** MCP tools right now: core tools and the tools of plugins that are on. */
export function activeMcpTools(loaded: LoadedPlugins): McpToolSpec[] {
  return loaded.mcpTools.filter((spec) => {
    const plugin = loaded.toolPlugins.get(spec.name)
    return !plugin || isPluginOn(plugin)
  })
}

/**
 * Runs plugin jobs, and core jobs such as retention, on their intervals (admin role only).
 * - One timer per job (`setInterval(...).unref()`); a tick is skipped while the previous run is still going.
 * - Each run gets a fresh ServiceContext from `contextFactory(jobName)` (the caller uses `via: 'cli'` and the
 *   system actor).
 * - With several admin replicas only one runs a job at a time: each run holds `pg_try_advisory_lock` on the job
 *   name and skips when another process has it.
 * - Errors are reported with the job name and never crash the process.
 * - Jobs of plugins that are switched off skip their ticks.
 * @returns a stop function for graceful shutdown.
 */
export function startPluginJobs(
  jobs: readonly BackgroundJob[],
  contextFactory: (jobName: string) => ServiceContext,
  onError: (jobName: string, error: unknown) => void = (name, error) => console.error(`[plugins] job ${name} failed`, error)
): () => void {
  const timers = jobs.map((job) => {
    let running = false
    const tick = async () => {
      if (running || (job.plugin && !isPluginOn(job.plugin))) return
      running = true
      const ctx = contextFactory(job.name)
      // A transaction pins one connection, so the session lock and its release happen on the same one.
      try {
        await ctx.db.transaction(async (tx) => {
          const [row] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${job.name})) as locked`)
          if (row?.locked) await job.run({ ...ctx, db: tx as unknown as Database })
        })
      } catch (error) {
        onError(job.name, error)
      } finally {
        running = false
      }
    }
    const timer = setInterval(() => void tick(), job.intervalMs)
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
  'collections', 'plugins', 'visitor', 'public', 'api', 'auth', 'mcp', 'core', 'shade', 'admin', 'uploads',
  'payments', 'email', 'forms', 'analytics', 'visitors', 'scheduling', 'consent', 'privacy', 'retention', 'data', 'ai',
  'pages', 'navigation', 'footer', 'posts'
])

const snake = (name: string) => name.replaceAll('-', '_')

/**
 * Checks a manifest before anything is registered. Throws an Error listing every problem:
 * - `name` is kebab-case and not a core namespace (`pages`, `media`, `users`, …, any CORE_ACTIONS prefix).
 * - Table names start with `<snake_name>_`; block types with `<name>.`; admin paths with `/plugins/<name>/`.
 * - Every action starts with `<name>.`; grants only reference the plugin's own actions.
 * - `safe-for-ai` MCP tools: a fixed action granted to `ai`, not in MCP_FORBIDDEN_ACTIONS, name prefixed
 *   `<snake_name>_` (no collisions with core tools); read-only tools use a `.read` action.
 * - Route paths start with `/`, method + path unique.
 * - Collection slugs start with `<name>-`; publish checks are on the plugin's own collections.
 * - Settings: field names unique; `secrets` name top-level text fields; webhook secrets name one of them.
 */
export function validatePlugin(plugin: ShadePlugin): void {
  const { name } = plugin
  const problems: string[] = []
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`name "${name}" must be kebab-case`)
  if (RESERVED_NAMES.has(name)) problems.push(`name "${name}" is reserved by core`)
  if (plugin.shade !== undefined && !isVersionRange(plugin.shade)) problems.push(`shade "${plugin.shade}" must be a version range such as ^${SHADE_VERSION}`)

  for (const table of Object.values(plugin.db?.tables ?? {})) {
    const tableName = getTableName(table)
    if (!tableName.startsWith(`${snake(name)}_`)) problems.push(`table "${tableName}" must start with "${snake(name)}_"`)
  }
  for (const block of plugin.blocks?.definitions ?? []) {
    if (!block.type.startsWith(`${name}.`)) problems.push(`block type "${block.type}" must start with "${name}."`)
  }
  for (const page of plugin.admin?.pages ?? []) {
    if (!page.path.startsWith(`/plugins/${name}/`)) problems.push(`admin page "${page.path}" must be under /plugins/${name}/`)
  }
  for (const entry of plugin.admin?.sidebar ?? []) {
    if (!entry.to.startsWith(`/plugins/${name}/`)) problems.push(`sidebar entry "${entry.label}" must link under /plugins/${name}/`)
  }
  const consentKeys = new Set<string>()
  for (const category of plugin.consent?.categories ?? []) {
    if (!ConsentCategory.safeParse(category).success) problems.push(`consent category "${category.key}" needs a lowercase key and Dutch and English texts`)
    if (consentKeys.has(category.key)) problems.push(`consent category "${category.key}" is declared twice`)
    consentKeys.add(category.key)
  }
  for (const side of ['site', 'admin'] as const) {
    const sources = plugin.contentSecurity?.[side]
    if (sources && !ContentSources.safeParse(sources).success) problems.push(`content security sources for the ${side} must be https:// host names, by kind (img, media, frame, connect, script, style, font)`)
  }

  const actions = new Set<string>(plugin.permissions?.actions ?? [])
  for (const action of actions) {
    if (!action.startsWith(`${name}.`)) problems.push(`action "${action}" must start with "${name}."`)
  }
  for (const [role, granted] of Object.entries(plugin.permissions?.grants ?? {})) {
    for (const action of granted ?? []) {
      if (!actions.has(action)) problems.push(`grant of "${action}" to ${role} is not one of the plugin's own actions`)
    }
  }

  const aiGrants = new Set<string>(plugin.permissions?.grants?.ai ?? [])
  const coreToolNames = new Set(MCP_TOOLS.map(tool => tool.name))
  for (const { spec, exposure } of plugin.mcp?.tools ?? []) {
    if (exposure !== 'safe-for-ai') continue
    const where = `MCP tool "${spec.name}"`
    if (!spec.name.startsWith(`${snake(name)}_`)) problems.push(`${where} must start with "${snake(name)}_"`)
    if (coreToolNames.has(spec.name)) problems.push(`${where} collides with a core tool`)
    if (typeof spec.action !== 'string') {
      problems.push(`${where} needs a fixed action to be safe for AI`)
      continue
    }
    if (!aiGrants.has(spec.action)) problems.push(`${where}: action "${spec.action}" is not granted to ai`)
    if ((MCP_FORBIDDEN_ACTIONS as readonly string[]).includes(spec.action)) problems.push(`${where}: action "${spec.action}" is never allowed over MCP`)
    if (spec.readOnly && !spec.action.endsWith('.read')) problems.push(`${where} is read-only but its action "${spec.action}" is not a read`)
  }

  const routeKeys = new Set<string>()
  for (const route of plugin.server?.routes ?? []) {
    if (!route.path.startsWith('/')) problems.push(`route "${route.path}" must start with /`)
    const key = `${route.method} ${route.path}`
    if (routeKeys.has(key)) problems.push(`route ${key} is declared twice`)
    routeKeys.add(key)
  }

  for (const collection of plugin.collections ?? []) {
    if (!collection.slug.startsWith(`${name}-`)) problems.push(`collection "${collection.slug}" must start with "${name}-"`)
    if (!plugin.db?.collectionTables?.[collection.slug]) problems.push(`collection "${collection.slug}" has no tables: run shade-plugin collections and its db:generate, and declare db.collectionTables`)
  }
  const ownCollections = new Set((plugin.collections ?? []).map(collection => collection.slug))
  for (const collection of Object.keys(plugin.publishChecks ?? {})) {
    if (!ownCollections.has(collection)) problems.push(`publish check on "${collection}" must be on one of the plugin's own collections`)
  }
  for (const source of plugin.dataSources ?? []) {
    if (!source.name.startsWith(`${name}.`)) problems.push(`data source "${source.name}" must start with "${name}."`)
  }

  const settingNames = new Set<string>()
  for (const field of plugin.settings?.fields ?? []) {
    if (settingNames.has(field.name)) problems.push(`setting "${field.name}" is declared twice`)
    settingNames.add(field.name)
  }
  const secrets = new Set<string>(plugin.settings?.secrets ?? [])
  for (const secret of secrets) {
    const field = plugin.settings?.fields.find(candidate => candidate.name === secret)
    if (field?.kind !== 'text') problems.push(`secret "${secret}" must be a text setting`)
  }
  for (const route of plugin.server?.routes ?? []) {
    if (route.webhook && !secrets.has(route.webhook.secret)) problems.push(`webhook route ${route.path}: "${route.webhook.secret}" is not a secret setting`)
  }
  if (plugin.requires?.includes(name)) problems.push('a plugin cannot require itself')

  if (problems.length) throw new Error(`Plugin "${name}" is invalid:\n- ${problems.join('\n- ')}`)
}

/**
 * Loads every plugin of the catalog once at API start (decision 0011: all are loaded, their tables exist; the
 * plugin switch decides which are on).
 *
 * Steps, in order, all before the API serves requests:
 * 1. The given plugins (the catalog), rejecting duplicate names and requirements outside the catalog.
 * 2. `validatePlugin` each, and check that no action or block type is already taken.
 * 3. Migrations (`options.migrate`): each plugin with `db` runs drizzle's migrator on
 *    `<pluginsDir>/<name>/<db.migrationsFolder>` with its own history table `__drizzle_migrations_<snake_name>`.
 * 4. Permissions: `registerActions(name, permissions.actions, permissions.grants)`.
 * 5. Blocks: `registerBlock` for each definition (the site registers the Astro components itself).
 *    Collections contributed by plugins are registered with the content model at API startup
 *    (apps/api/src/bootstrap/content.ts), not here — their tables come from the generator like any collection.
 * 6. Routes: build the route table (the API dispatches `/api/plugins/<name>/*` and `/api/visitor/<name>/*`).
 * 7. MCP: `[...MCP_TOOLS, ...safe-for-ai plugin tools]`.
 * 8. Hooks: `createHookRunner(plugins, onHookError)`.
 * 9. Jobs: collected into `jobs`; the API's admin role starts them (`startPluginJobs`) — never the public role.
 * 10. Retention: `registerRetention` for each kind, the key prefixed with the plugin name (decision 0026).
 * 11. Personal data: `registerPersonalData` for each source, the key prefixed likewise (decision 0019).
 *
 * Admin pages and sidebar entries are wired at build time by the admin's Nuxt module
 * (`apps/admin/modules/shade-plugins.ts`), not here.
 * Loading is all-or-nothing: every check runs before anything is registered, so a failing plugin leaves the
 * registries untouched.
 */
export async function loadPlugins(all: readonly AnyPlugin[], options: LoadPluginsOptions): Promise<LoadedPlugins> {
  const plugins = all as readonly ShadePlugin[]
  const names = new Set<string>()
  for (const plugin of plugins) {
    if (names.has(plugin.name)) throw new Error(`Plugin "${plugin.name}" is in the catalog twice`)
    names.add(plugin.name)
  }
  for (const plugin of plugins) {
    for (const required of plugin.requires ?? []) {
      if (!names.has(required)) throw new Error(`Plugin "${plugin.name}" requires "${required}", which is not in the catalog`)
    }
  }

  const taken = new Set(listActions())
  for (const plugin of plugins) {
    validatePlugin(plugin)
    if (plugin.shade !== undefined && !satisfiesVersion(SHADE_VERSION, plugin.shade)) {
      throw new Error(`Plugin "${plugin.name}" works with SHADE ${plugin.shade}, this is SHADE ${SHADE_VERSION}`)
    }
    for (const action of plugin.permissions?.actions ?? []) {
      if (taken.has(action)) throw new Error(`Plugin "${plugin.name}": action "${action}" is already registered`)
    }
    for (const block of plugin.blocks?.definitions ?? []) {
      if (getBlock(block.type)) throw new Error(`Plugin "${plugin.name}": block type "${block.type}" is already registered`)
    }
    if (options.migrate && plugin.db) {
      const folder = resolve(dirOf(plugin, options), plugin.db.migrationsFolder)
      if (!existsSync(join(folder, 'meta', '_journal.json'))) {
        throw new Error(`Plugin "${plugin.name}": no migrations in ${folder} (run its db:generate)`)
      }
    }
  }

  if (options.migrate) {
    for (const plugin of plugins) {
      if (!plugin.db) continue
      await runMigrations(options.db, resolve(dirOf(plugin, options), plugin.db.migrationsFolder), {
        migrationsTable: `__drizzle_migrations_${snake(plugin.name)}`
      })
    }
  }

  const routes = new Map<string, { plugin: string, route: PluginRoute }>()
  const mcpTools: McpToolSpec[] = [...MCP_TOOLS]
  const toolPlugins = new Map<string, string>()
  const jobs: BackgroundJob[] = []
  for (const plugin of plugins) {
    if (plugin.permissions) registerActions(plugin.name, plugin.permissions.actions as never[], plugin.permissions.grants as never)
    for (const block of plugin.blocks?.definitions ?? []) registerBlock(block)
    for (const source of plugin.dataSources ?? []) registerDataSource(source)
    if (plugin.db?.collectionTables) registerCollectionTables(plugin.db.collectionTables)
    for (const [collection, check] of Object.entries(plugin.publishChecks ?? {})) registerPublishCheck(collection, check)
    if (plugin.payments) registerPaymentHandler(plugin.name, plugin.payments.onStatus)
    for (const route of plugin.server?.routes ?? []) routes.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    for (const tool of plugin.mcp?.tools ?? []) {
      if (tool.exposure !== 'safe-for-ai') continue
      mcpTools.push(tool.spec)
      toolPlugins.set(tool.spec.name, plugin.name)
    }
    for (const job of plugin.jobs ?? []) jobs.push({ ...job, name: `${plugin.name}.${job.name}`, plugin: plugin.name })
    for (const target of plugin.retention ?? []) registerRetention({ ...target, key: `${plugin.name}.${target.key}` })
    for (const source of plugin.personalData ?? []) registerPersonalData({ ...source, key: `${plugin.name}.${source.key}` })
  }
  catalog = plugins
  setPluginServices(catalogPlugins().map(plugin => [plugin.name, plugin.services ?? []] as const))
  routeTable = routes

  const onHookError = options.onHookError ?? ((pluginName, hook, error) => console.error(`[plugins] ${pluginName} hook ${hook} failed`, error))
  const builtInHooks = createHookRunner(plugins, onHookError)
  // Uploaded plugins hear the same events, after the built-in ones (setUploadedPlugins).
  const hooks: HookRunner = {
    async run(ctx, name, payload) {
      await builtInHooks.run(ctx, name, payload)
      await uploadedHooks.run(ctx, name, payload)
    }
  }
  return { plugins, routes, hooks, mcpTools, toolPlugins, jobs }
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
        params[part.slice(1)] = decodeURIComponent(segment)
        return true
      }
      return part === segment
    })
    if (matches) return { plugin: entry.plugin, route: entry.route, params }
  }
  return null
}

/**
 * The outside hosts plugins add to a Content-Security-Policy: for the site, those of the plugins that are on; for the
 * admin, those of every plugin in the catalog (the admin is one app, loaded before a plugin is switched on).
 */
export function pluginContentSources(side: 'site' | 'admin'): ContentSources {
  return mergeContentSources(catalogPlugins().filter(plugin => side === 'admin' || isPluginOn(plugin.name)).map(plugin => plugin.contentSecurity?.[side]))
}
