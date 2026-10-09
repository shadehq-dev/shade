import type { BlockDefinition } from '../../blocks'
import type { CollectionConfig } from '../../features/entries/shared'
import type { ServiceContext } from '../context'
import type { HookHandlers } from '../hooks'
import type { McpToolSpec } from '../../features/ai/server/mcp'
import type { Role } from '../../features/users/shared/auth'
import type { Action, ModuleActionName } from '../actions'
import type { PgTable } from 'drizzle-orm/pg-core'

/** Actions of module `N`: registered names (via `ActionRegistry` augmentation) in its namespace. */
export type ModuleAction<N extends string> = Extract<Action, ModuleActionName<N>>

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
}

export interface ModuleRoute {
  method: HttpMethod
  /**
   * Path under the module's prefix, e.g. `/submissions/:id`. Prefix by auth mode:
   * `session`/`token` → `/api/modules/<name>` (admin role), `public` → `/api/visitor/<name>` (public role).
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
   * Webhook signature check over the raw body before the handler runs. `secret` names the module
   * setting/env value holding the signing secret.
   */
  webhook?: { header: string, secret: string }
  /** Keep the raw request body in `request.rawBody` (form-encoded webhooks, signature checks). */
  rawBody?: boolean
  /** Parse input with a schema, call the module's service, return JSON. Same rules as core routes. */
  handler: (ctx: ServiceContext, request: ModuleRequest) => Promise<unknown>
}

export interface ModuleMcpTool {
  spec: McpToolSpec
  /**
   * `safe-for-ai`: registered on the MCP server (its action must be granted to `ai` and not be a
   * forbidden kind of action). `admin-only`: never exposed over MCP; kept for a future admin MCP surface.
   */
  exposure: 'safe-for-ai' | 'admin-only'
}

export interface ModuleSidebarEntry<N extends string = string> {
  label: string
  /** Iconify name, e.g. `i-lucide-inbox`. */
  icon: string
  /** Admin route, under `/modules/<name>/`. */
  to: string
  /** Hidden unless the user can perform this action. */
  requires: ModuleAction<N> | Action
  /** Badge endpoint (module route path) returning `{ count }`, e.g. unread submissions. */
  badge?: string
}

/**
 * Manifest of an extension module. Everything a module adds to SHADE is declared here; the loader
 * wires it up. See docs/modules.md and modules/contact-form.
 */
export interface ShadeModule<N extends string = string> {
  /** kebab-case, unique. Prefix of its tables (snake_case), actions, block types, routes and admin paths. */
  name: N
  /** Semver of the module. */
  version: string
  description: string

  db?: {
    /** Drizzle tables. Every table name must start with `<name in snake_case>_`. */
    tables: Record<string, PgTable>
    /**
     * The module's drizzle-kit migrations folder, relative to the module's own folder (`modules/<name>/`), e.g.
     * `migrations`. Resolved against the server's modules directory (`MODULES_DIR`), never through
     * `import.meta.url`, which points into the bundle once the server is built.
     */
    migrationsFolder: string
  }

  server?: {
    /** Mounted under `/api/modules/<name>` (session/token) or `/api/visitor/<name>` (public). */
    routes: ModuleRoute[]
  }

  admin?: {
    /** Admin pages, mounted at `path` (must start with `/modules/<name>/`). `file` = path of a .vue page relative to the module's folder (`modules/<name>/`), e.g. `src/admin/InboxPage.vue`. */
    pages: { path: string, file: string, name?: string }[]
    /**
     * Folder with the module's admin texts, one `<language>.json` per admin language (`en.json`, `nl.json`),
     * relative to the module's folder, e.g. `src/admin/locales`. Keys start with the module name.
     */
    locales?: string
    sidebar?: ModuleSidebarEntry<N>[]
  }

  permissions?: {
    /** Every action the module checks. Must also be declared in `ActionRegistry` (declaration merging). */
    actions: readonly ModuleAction<N>[]
    /** Default grants for non-admin roles (admin gets all). */
    grants?: Partial<Record<Exclude<Role, 'admin'>, readonly ModuleAction<N>[]>>
  }

  /**
   * Content types the module adds (e.g. products for commerce). Slugs must start with `<name>-`. They get
   * generated tables, versions, permissions and admin screens like any collection; transactional records
   * (orders, submissions) belong in `db.tables` instead.
   */
  collections?: CollectionConfig[]

  blocks?: {
    /** Block definitions; types must be `<name>.<block>`. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    definitions: BlockDefinition<any, any>[]
    /**
     * Module specifier of the Astro entry exporting `components: Record<type, AstroComponent>`,
     * imported by the site (apps/site/src/modules.ts), e.g. `@shadecms/contact-form/astro`.
     */
    astro?: string
  }

  mcp?: {
    tools: ModuleMcpTool[]
  }

  hooks?: HookHandlers

  /**
   * Periodic background work (e.g. releasing expired stock reservations). Run by the API's admin role only,
   * one process, never overlapping with itself; each run gets a ServiceContext with `via: 'cli'` and the
   * system actor.
   */
  jobs?: { name: string, intervalMs: number, run: (ctx: ServiceContext) => Promise<void> }[]
}

/** Identity helper that type-checks a manifest against its own name. */
export function defineModule<const N extends string>(module: ShadeModule<N>): ShadeModule<N> {
  return module
}

/** Instance configuration: which modules are enabled. `packages/config/src/modules.ts`. */
export interface ShadeConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  modules: ShadeModule<any>[]
}

export function defineShadeConfig(config: ShadeConfig): ShadeConfig {
  return config
}
