import type { HookRunner } from '../hooks'
import type { Database } from '../db'
import type { McpToolSpec } from '../../features/ai/server/mcp'
import type { ModuleRoute, ShadeConfig, ShadeModule } from './define'

export interface LoadedModules {
  modules: readonly ShadeModule[]
  /** Route table keyed by `<METHOD> /<module-name><path>`, matched by the CMS dispatcher. */
  routes: ReadonlyMap<string, { module: string, route: ModuleRoute }>
  hooks: HookRunner
  /** Core MCP_TOOLS followed by every `safe-for-ai` module tool. */
  mcpTools: readonly McpToolSpec[]
  /** Background jobs of every module, prefixed with the module name (`commerce.release-reservations`). */
  jobs: readonly { name: string, intervalMs: number, run: NonNullable<ShadeModule['jobs']>[number]['run'] }[]
}

/**
 * Runs module jobs on their intervals (admin role only).
 * TODO(10-commerce):
 * - One timer per job (`setInterval(...).unref()`); skip a tick while the previous run is still going.
 * - Each run: a fresh ServiceContext (`via: 'cli'`, actor `{ id: SYSTEM_ACTOR_ID, role: 'admin', name: '<job name>' }`).
 * - Catch and log errors with the job name; never crash the process.
 * - With several admin replicas, guard each run with `pg_try_advisory_lock(hashtext(job name))`.
 * @returns a stop function for graceful shutdown.
 */
export function startModuleJobs(
  _jobs: LoadedModules['jobs'],
  _contextFactory: () => import('../context').ServiceContext
): () => void {
  // TODO(10-commerce)
  throw new Error('Not implemented')
}

export interface LoadModulesOptions {
  db: Database
  /** Apply each module's migrations (production start; dev uses `pnpm db:migrate`). */
  migrate: boolean
  /** Folder holding one folder per module (`<modulesDir>/<name>/`); manifest paths are relative to those. */
  modulesDir: string
  onHookError?: (moduleName: string, hook: string, error: unknown) => void
}

/**
 * Checks a manifest before anything is registered. Throws an Error listing every problem:
 * - `name` is kebab-case and not a core namespace (`pages`, `media`, `users`, …, any CORE_ACTIONS prefix).
 * - Table names start with `<snake_name>_`; block types with `<name>.`; admin paths with `/modules/<name>/`.
 * - Every action starts with `<name>.`; grants only reference the module's own actions.
 * - `safe-for-ai` MCP tools: action granted to `ai`, not in MCP_FORBIDDEN_ACTIONS, name prefixed
 *   `<snake_name>_` (no collisions with core tools), readOnly consistent with the action.
 * - Route paths start with `/`, method + path unique.
 * - Collection slugs start with `<name>-`.
 */
export function validateModule(_module: ShadeModule): void {
  // TODO(07-modules)
  throw new Error('Not implemented')
}

/**
 * Loads the enabled modules once at CMS start (lazily, via `useModules()` in the CMS).
 *
 * Steps, in order, all before the CMS serves module routes:
 * 1. Discover: `config.modules`, rejecting duplicate names.
 * 2. `validateModule` each.
 * 3. Migrations (`options.migrate`): for each module with `db`, run drizzle's migrator on
 *    `db.migrationsFolder` with `migrationsTable: '__drizzle_migrations_<snake_name>'` so module
 *    migrations are tracked separately from core.
 * 4. Permissions: `registerActions(name, permissions.actions, permissions.grants)`.
 * 5. Blocks: `registerBlock` for each definition (the site registers the Astro components itself).
 *    Collections contributed by modules are registered with the content model at API startup
 *    (apps/admin/server/app/content.ts), not here — their tables come from the generator like any collection.
 * 6. Routes: build the route table (the CMS catch-all `/api/modules/[name]/[...path]` dispatches).
 * 7. MCP: `[...MCP_TOOLS, ...safe-for-ai module tools]`.
 * 8. Hooks: `createHookRunner(modules, onHookError)`.
 * 9. Jobs: collected into `jobs`; the API's admin role starts them (`startModuleJobs`) — never the public role.
 *
 * Admin pages and sidebar entries are wired at build time by the CMS Nuxt module
 * (`apps/admin/modules/shade-modules.ts`), not here.
 * Loading is all-or-nothing: if any step fails, throw — a half-loaded module is worse than none.
 */
export async function loadModules(_config: ShadeConfig, _options: LoadModulesOptions): Promise<LoadedModules> {
  // TODO(07-modules)
  throw new Error('Not implemented')
}

/**
 * Finds the route for a request: exact method, `:param` segments captured into `params`.
 * @returns `null` when nothing matches (the dispatcher answers 404).
 */
export function matchModuleRoute(
  _routes: LoadedModules['routes'],
  _method: string,
  _moduleName: string,
  _path: string
): { module: string, route: ModuleRoute, params: Record<string, string> } | null {
  // TODO(07-modules)
  throw new Error('Not implemented')
}
