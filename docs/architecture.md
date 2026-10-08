# Architecture

SHADE is a self-hosted, block-based CMS. Editors work in a Nuxt admin (`apps/cms`) backed by a standalone
TypeScript API (`apps/api`); visitors get a fully static Astro site (`apps/site`) rebuilt on publish.
Each client runs their own instance on their own server. The reasons behind these choices are in
[docs/decisions](decisions/README.md).

## Runtime picture

```
 editors ──► API (role: admin) ── serves the admin SPA, /api/*, /api/mcp, /uploads
                 │   ▲  read API (token)
                 │   └──────────── site build (Astro) ──► static files ──► Caddy (target: static) ◄── visitors
                 │                       preview server (target: preview) ◄── editors' /preview iframe
 visitors' forms, checkout ──► API (role: public) — module routes with `auth: 'public'`, CORS for the site
                 │
              Postgres
```

Visitors only ever load static files (pages, assets, images copied into the build). The backend sees
editors, one build per publish, previews, MCP, and visitor-facing dynamic routes on the `public` role.

## Packages

Shared code lives in one workspace package, `@shadecms/shade` (folder `shade/`), imported by subpath
(`@shadecms/shade/core`, `@shadecms/shade/schema`, …). Inside it, folders import each other with relative paths.
The folders below are the former separate packages; decision 0009 regroups them by feature next.

| Folder | Responsibility | May depend on |
| --- | --- | --- |
| `shade/schema` | Zod schemas and inferred types: the contract between every other package and over HTTP. No runtime logic beyond validation. | `zod` only |
| `shade/blocks` | Block definitions (props schema, editor fields, variants) and their Astro components. Single source of truth for what a block is. | `schema` |
| `shade/db` | Postgres connection (`createDb`), Drizzle tables (hand-written core tables + generated collection tables), migrations. No queries with business meaning. | `schema` (enum values, JSON column types), drizzle, postgres.js |
| `shade/core` | Business logic: services (including the generic collection service), permissions, errors, storage drivers. Framework-agnostic: no HTTP framework, no env reads. `@shadecms/shade/core/permissions` is browser-safe. | `schema`, `db`, `blocks`, `collections` |
| `shade/collections` | Collection definitions (`defineCollection`), type inference, validation schemas, table generator. See docs/collections.md. | `schema`, `zod` |
| `shade/sdk` | Typed read client for the public API, used by the site. | `schema` |
| `shade/mcp` | MCP server exposing a safe subset of core to AI clients. | `core`, `schema`, `blocks` |
| `shade/modules` | Module contract (`defineModule`) and loader. | `core`, `blocks`, `mcp`, `db`, `schema` |
| `packages/config` (`@shadecms/config`) | This instance's configuration: content model (`/collections`, browser- and site-safe) and enabled modules (`/modules`, server-only). | `collections`, `modules` and the enabled module packages |
| `apps/api` | Hono HTTP layer: auth, input parsing, error mapping, routes per role, admin SPA and uploads. | `core`, `db`, `schema`, `blocks`, `mcp`, `modules`, `config` |
| `apps/cms` | Nuxt 4 + Nuxt UI admin, a static SPA calling `/api`. | `schema`, `blocks` (types), `core/permissions`, `config` (build time) |
| `apps/site` | Astro static site; only `/preview` is server-rendered. | `sdk`, `schema`, `blocks` (components) |
| `modules/*` | Optional extension modules, enabled in `packages/config/src/modules.ts`. See docs/modules.md. | `modules` and whatever their manifest needs |

## Dependency graph

```
            schema
           /  |   \
      blocks  db   sdk
          \   |     \
           core      site
          /  |  \
       mcp   |  modules ── config
          \  |  /
            api          cms (static SPA → /api over HTTP)
```

Rules:

- **schema depends on nothing but zod.** Anything shared crosses package boundaries as a schema type.
- **core never imports an HTTP framework, Astro or `process.env`.** Everything it needs arrives through `ServiceContext`.
- **Only apps/api reads the environment** (`apps/api/src/config.ts`, parsed once at start).
- **The admin and the site never import core services or db.** The admin calls `/api`; the site calls the
  read API through the sdk, so it can build anywhere.
- **Client sites never use Nuxt UI.** Blocks style themselves with theme CSS variables only.
- Packages export TypeScript source (`"exports": { ".": "./src/index.ts" }`). Nuxt, Astro and Vitest compile
  them directly; the API is bundled with esbuild into `apps/api/dist/server.mjs`. The only runtime `node_modules` is sharp
  (native image processing), installed for the image's platform by `apps/api/Dockerfile`.

## Request flow

```
Vue page (apps/cms/app/pages)
  └─ $fetch('/api/pages/123')
      └─ Hono route (apps/api/src/routes/admin/pages.ts)
          withSession() → ServiceContext { db, actor, via, storage, deploy, hooks }
          1. parse params/body/query with a schema (param/body/query helpers)
          2. call the core service
          └─ core service (shade/core/services/pages.ts)
              1. assertCan(ctx.actor, action)      – permission check
              2. parseInput(Schema, input)         – validation
              3. ctx.db.transaction(tx => …)       – writes
              4. recordAudit(tx, …)                – audit entry
              └─ Drizzle → Postgres (shade/db)
      ◄─ onError: ShadeError → HTTP status + ApiErrorBody (NOT_FOUND 404, FORBIDDEN 403,
                                                         UNAUTHORIZED 401, VALIDATION 422, CONFLICT 409)
```

Routes stay thin: parse, call, return. If a route grows logic, it belongs in core.

## Environment

All variables are documented in `.env.example`. In development every app reads the repo-root `.env`
(`tsx --env-file-if-exists` for the API, `process.loadEnvFile` in `astro.config.mjs` and `drizzle.config.ts`);
the Nuxt dev server proxies `/api` and `/uploads` to the API. In production, Coolify injects them.
