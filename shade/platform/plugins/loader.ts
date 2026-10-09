import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getTableName, sql } from 'drizzle-orm'
import { getBlock, registerBlock } from '../../blocks/registry'
import { MCP_FORBIDDEN_ACTIONS, MCP_TOOLS } from '../../features/ai/server/mcp/tools'
import type { McpToolSpec } from '../../features/ai/server/mcp'
import { CORE_ACTIONS } from '../actions'
import type { ServiceContext } from '../context'
import type { Database } from '../db'
import { runMigrations } from '../db/migrate'
import { createHookRunner, type HookRunner } from '../hooks'
import { listActions, registerActions } from '../permissions'
import type { AnyPlugin, PluginRoute, ShadePlugin } from './define'

export interface LoadedPlugins {
  plugins: readonly ShadePlugin[]
  /** Route table keyed by `<METHOD> /<plugin-name><path>`, matched by the CMS dispatcher. */
  routes: ReadonlyMap<string, { plugin: string, route: PluginRoute }>
  hooks: HookRunner
  /** Core MCP_TOOLS followed by every `safe-for-ai` plugin tool. */
  mcpTools: readonly McpToolSpec[]
  /** Background jobs of every plugin, prefixed with the plugin name (`commerce.release-reservations`). */
  jobs: readonly { name: string, intervalMs: number, run: NonNullable<ShadePlugin['jobs']>[number]['run'] }[]
}

/**
 * Runs plugin jobs on their intervals (admin role only).
 * - One timer per job (`setInterval(...).unref()`); a tick is skipped while the previous run is still going.
 * - Each run gets a fresh ServiceContext from `contextFactory(jobName)` (the caller uses `via: 'cli'` and the
 *   system actor).
 * - With several admin replicas only one runs a job at a time: each run holds `pg_try_advisory_lock` on the job
 *   name and skips when another process has it.
 * - Errors are reported with the job name and never crash the process.
 * @returns a stop function for graceful shutdown.
 */
export function startPluginJobs(
  jobs: LoadedPlugins['jobs'],
  contextFactory: (jobName: string) => ServiceContext,
  onError: (jobName: string, error: unknown) => void = (name, error) => console.error(`[plugins] job ${name} failed`, error)
): () => void {
  const timers = jobs.map((job) => {
    let running = false
    const tick = async () => {
      if (running) return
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
  /** Folder holding one folder per plugin (`<pluginsDir>/<name>/`); manifest paths are relative to those. */
  pluginsDir: string
  onHookError?: (pluginName: string, hook: string, error: unknown) => void
}

/** Names a plugin may not take: core action namespaces and the URL prefixes the API uses. */
const RESERVED_NAMES = new Set([
  ...CORE_ACTIONS.map(action => action.split('.')[0]!),
  'collections', 'plugins', 'visitor', 'public', 'api', 'auth', 'mcp', 'core', 'shade', 'admin', 'uploads', 'plugins'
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
 * - Collection slugs start with `<name>-`.
 */
export function validatePlugin(plugin: ShadePlugin): void {
  const { name } = plugin
  const problems: string[] = []
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) problems.push(`name "${name}" must be kebab-case`)
  if (RESERVED_NAMES.has(name)) problems.push(`name "${name}" is reserved by core`)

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
  }

  if (problems.length) throw new Error(`Plugin "${name}" is invalid:\n- ${problems.join('\n- ')}`)
}

/**
 * Loads the enabled plugins once at API start.
 *
 * Steps, in order, all before the API serves requests:
 * 1. The given plugins (the enabled ones from the catalog), rejecting duplicate names.
 * 2. `validatePlugin` each, and check that no action or block type is already taken.
 * 3. Migrations (`options.migrate`): each plugin with `db` runs drizzle's migrator on
 *    `<pluginsDir>/<name>/<db.migrationsFolder>` with its own history table `__drizzle_migrations_<snake_name>`.
 * 4. Permissions: `registerActions(name, permissions.actions, permissions.grants)`.
 * 5. Blocks: `registerBlock` for each definition (the site registers the Astro components itself).
 *    Collections contributed by plugins are registered with the content model at API startup
 *    (apps/admin/server/app/content.ts), not here — their tables come from the generator like any collection.
 * 6. Routes: build the route table (the API dispatches `/api/plugins/<name>/*` and `/api/visitor/<name>/*`).
 * 7. MCP: `[...MCP_TOOLS, ...safe-for-ai plugin tools]`.
 * 8. Hooks: `createHookRunner(plugins, onHookError)`.
 * 9. Jobs: collected into `jobs`; the API's admin role starts them (`startPluginJobs`) — never the public role.
 *
 * Admin pages and sidebar entries are wired at build time by the admin's Nuxt module
 * (`apps/admin/plugins/shade-plugins.ts`), not here.
 * Loading is all-or-nothing: every check runs before anything is registered, so a failing plugin leaves the
 * registries untouched.
 */
export async function loadPlugins(enabled: readonly AnyPlugin[], options: LoadPluginsOptions): Promise<LoadedPlugins> {
  const plugins = enabled as readonly ShadePlugin[]
  const names = new Set<string>()
  for (const plugin of plugins) {
    if (names.has(plugin.name)) throw new Error(`Plugin "${plugin.name}" is enabled twice`)
    names.add(plugin.name)
  }

  const taken = new Set(listActions())
  for (const plugin of plugins) {
    validatePlugin(plugin)
    for (const action of plugin.permissions?.actions ?? []) {
      if (taken.has(action)) throw new Error(`Plugin "${plugin.name}": action "${action}" is already registered`)
    }
    for (const block of plugin.blocks?.definitions ?? []) {
      if (getBlock(block.type)) throw new Error(`Plugin "${plugin.name}": block type "${block.type}" is already registered`)
    }
    if (options.migrate && plugin.db) {
      const folder = resolve(options.pluginsDir, plugin.name, plugin.db.migrationsFolder)
      if (!existsSync(join(folder, 'meta', '_journal.json'))) {
        throw new Error(`Plugin "${plugin.name}": no migrations in ${folder} (run its db:generate)`)
      }
    }
  }

  if (options.migrate) {
    for (const plugin of plugins) {
      if (!plugin.db) continue
      await runMigrations(options.db, resolve(options.pluginsDir, plugin.name, plugin.db.migrationsFolder), {
        migrationsTable: `__drizzle_migrations_${snake(plugin.name)}`
      })
    }
  }

  const routes = new Map<string, { plugin: string, route: PluginRoute }>()
  const mcpTools: McpToolSpec[] = [...MCP_TOOLS]
  const jobs: LoadedPlugins['jobs'][number][] = []
  for (const plugin of plugins) {
    if (plugin.permissions) registerActions(plugin.name, plugin.permissions.actions as never[], plugin.permissions.grants as never)
    for (const block of plugin.blocks?.definitions ?? []) registerBlock(block)
    for (const route of plugin.server?.routes ?? []) routes.set(`${route.method} /${plugin.name}${route.path}`, { plugin: plugin.name, route })
    for (const tool of plugin.mcp?.tools ?? []) {
      if (tool.exposure === 'safe-for-ai') mcpTools.push(tool.spec)
    }
    for (const job of plugin.jobs ?? []) jobs.push({ ...job, name: `${plugin.name}.${job.name}` })
  }

  const onHookError = options.onHookError ?? ((pluginName, hook, error) => console.error(`[plugins] ${pluginName} hook ${hook} failed`, error))
  return { plugins, routes, hooks: createHookRunner(plugins, onHookError), mcpTools, jobs }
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
