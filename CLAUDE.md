# SHADE

A self-hosted, block-based CMS. Content is edited in a Nuxt admin app and rendered by a fully static Astro site. Each client gets their own instance (one Docker deployment on Coolify). Clients own their instance outright: no license keys, no external services, and any competent developer must be able to take it over.

## Working mode
Claude implements features end to end: logic, admin UI, tests and docs. Dimitri reviews the PRs and makes the product decisions.
- Read docs/decisions before proposing a change of direction; record new decisions there.
- docs/roadmap.md lists the remaining steps in order; tick them off there as they land.
- Ask before adding a dependency.
- Commit, push and merge only when asked. One PR per step, each leaving typecheck and tests green.
- Test what you build: Postgres integration tests for services, Playwright tests (`e2e/`, `pnpm test:e2e`) for admin screens.
- Write admin text through translation keys (Dutch and English), once the admin i18n setup exists (0019).

## Direction (accepted, being implemented)
Decisions 0009–0019 describe where the codebase is going. The stack below describes the code as it is today.
- One `shade` package organised by feature: each feature has `shared/`, `server/`, `admin/`, `site/` parts; one folder per field type (0009).
- Admin and API in one Nuxt app (0010).
- Plugins: one catalog, switched on and off by client admins in the CMS (0011), on top of foundation services in core (0012).
- Data sources and data blocks; item templates (0013). Personal pages via Astro server islands (0014).
- Multi-language in the base (0015). Better Auth for editors and visitors (0016).
- One image for every client, updated from a registry (0017). Layered design (0018). Dutch and European market (0019).

## Stack
- pnpm workspaces monorepo, TypeScript strict. Packages use the @shadecms scope.
- apps/api: the backend. Hono on Node, TypeScript. One image, roles `admin` (editors, build, MCP) and `public` (visitor-facing routes). Serves the admin SPA.
- apps/cms: Nuxt 4 + Nuxt UI v4 admin, based on the official Nuxt UI dashboard template. Static SPA (`nuxt generate`), no server code.
- apps/site: Astro, static output; only /preview is server-rendered.
- shade/ (`@shadecms/shade`): everything shared, imported by subpath (`@shadecms/shade/core`, …):
  - schema: Zod schemas and types, depends only on zod. The shared contract.
  - collections: the content model (definitions, validation, table generator).
  - blocks: block definitions (Zod props, editor fields, variants, Astro component) — single source of truth.
  - db: Postgres + Drizzle tables and migrations.
  - core: business logic (services, permissions, errors, storage). Framework-agnostic.
  - sdk: typed read client for the public API. mcp: MCP server. modules: module contract and loader.
- modules/*: extension modules. packages/config: this instance's configuration.
- Decisions and their reasons: docs/decisions/. Read them before proposing a change of direction.

## Architecture rules
- API routes stay thin: parse input with a schema, call a core service, return.
- Core services take a `ServiceContext` ({ db, actor, via, storage, deploy, hooks }) as first argument. No globals or env reads inside core.
- Every service starts with a permission check, validates input, writes in a transaction, records an audit entry.
- Core throws its own `ShadeError` (NOT_FOUND, FORBIDDEN, UNAUTHORIZED, VALIDATION, CONFLICT); the CMS maps it to HTTP.
- The site never imports core or db — only the sdk over HTTP.
- Client sites never use Nuxt UI; blocks style themselves only with theme CSS variables.
- Deny by default. Never trust the client or the AI.
- Ask before adding a dependency.
