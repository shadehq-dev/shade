# Architecture

SHADE is a self-hosted, block-based CMS. Editors work in a Nuxt app (`apps/admin`) that holds both the admin
screens and the API; visitors get a fully static Astro site (`apps/site`) rebuilt on publish.
Each client runs their own instance on their own server. The reasons behind these choices are in
[docs/decisions](decisions/README.md).

## Runtime picture

```
 editors ──► admin app (role: admin) ── admin screens, /api/*, /api/mcp, /uploads
                 │   ▲  read API (token)
                 │   └──────────── site build (Astro) ──► static files ──► Caddy (target: static) ◄── visitors
                 │                       preview server (target: preview) ◄── editors' /preview iframe
 visitors' forms, checkout ──► admin app (role: public) — module routes with `auth: 'public'`, CORS for the site
                 │
              Postgres
```

Visitors only ever load static files (pages, assets, images copied into the build). The backend sees
editors, one build per publish, previews, MCP, and visitor-facing dynamic routes on the `public` role.

## Packages

Shared code lives in one workspace package, `@shadecms/shade` (folder `shade/`), organised by feature
(decision 0009):

```
shade/
  platform/        service context, errors, permissions, actions, hooks, common schemas,
                   db/ (client, migrations, test database, column helpers), plugins/ (plugin contract and loader)
  features/
    users/         shared/ auth types and inputs      server/ users.sql.ts, users service, crypto
                   admin/  login, account, users and API token screens, useSession
    audit/         shared/ audit types                 server/ audit.sql.ts, recordAudit, listAudit
    media/         shared/ media types                 server/ media.sql.ts, media service, images, storage
                   admin/  media library, detail, focal point, picker, useMedia
    entries/       shared/ collection definitions, fields, values, validation, table planner, built-in collections
                   server/ generated tables, collection service, mapping, filters, references, code generator
                   admin/  collection list and entry screens, EntryForm
    pages/         shared/ page types                  server/ pages facade
                   admin/  pages list, visual editor, page settings, versions
    layout/        shared/ navigation and footer types server/ published layout
    settings/      shared/ theme and settings types    server/ settings.sql.ts, theme and settings service
                   admin/  theme and settings screens
    publishing/    shared/ public read models, preview bridge
                   server/ deploys.sql.ts, public read service, preview tokens, deploy trigger
                   admin/  deploy status
    ai/            server/ MCP server and tools, AI changes      admin/ AI changes screen
  plugins/         the plugin catalog (0011): contact-form/, commerce/ — same parts plus plugin.ts and migrations/;
                   catalog.ts (every plugin, which are on), site.ts (their block components)
  fields/          one folder per field type: shared.ts (descriptor, validation, columns), server.ts (mapping, filters,
                   references), admin/ (editor component); shared.ts and server.ts are the registries
  blocks/          block definitions, registry, validation, tree helpers and the Astro components
  sdk/             typed read client for the site
  exports/         the package entry points `schema` and `core` (barrels over the features)
```

- `shared/` is browser-safe: types and input schemas only. `server/` holds tables (`*.sql.ts`), services and
  their tests. `admin/` holds the feature's admin screens: `pages/` (routes, Nuxt file naming), `components/`,
  `composables/` and `utils/` (auto-imported). `apps/admin/modules/shade-features.ts` mounts them like the app's
  own `app/` folder. Site components join as `site/` parts with the site rendering work (roadmap step 11).
- `apps/admin/app/` keeps the shell: layout and sidebar, login guard, dashboard, the field editors (until field
  types get their own folders, step 7), the block form and the instance's collections (`useCollections`).
- Inside `shade/`, files import each other directly by relative path, never through `exports/`.
- Every database object is declared in a `*.sql.ts` file; `drizzle.config.ts` reads them all, and
  `platform/db/tables.ts` re-exports them for `createDb`.

The apps import by subpath:

| Import | What |
| --- | --- |
| `@shadecms/shade/schema` | Every `shared/` type and input schema (`exports/schema.ts`). |
| `@shadecms/shade/core` | Every service, plus context, errors, permissions and hooks (`exports/core.ts`). |
| `@shadecms/shade/core/permissions` | Permissions only; browser-safe. |
| `@shadecms/shade/collections` (`/generate`) | Collection definitions; the table generator. |
| `@shadecms/shade/blocks` (`/astro`) | Block definitions; the Astro components. |
| `@shadecms/shade/db` (`/testing`) | Database client and migrations; the throwaway test database. |
| `@shadecms/shade/plugins` (`/catalog`, `/site`) | Plugin contract and loader; the plugin list (server); plugins' site components. |
| `@shadecms/shade/mcp`, `/sdk` | MCP server, read client. |

| Other packages | Responsibility |
| --- | --- |
| `apps/admin` | Nuxt 4 + Nuxt UI. `app/`: the admin screens, a single-page app calling `/api` (imports `schema`, `blocks`, `collections`, `core/permissions`). `server/app/`: the Hono API (auth, input parsing, error mapping, routes per role, uploads), mounted by `server/routes/` (decision 0010). |
| `apps/site` | Astro static site; only `/preview` is server-rendered. Imports `sdk`, `schema`, `blocks`. |
| `e2e` | Playwright browser tests (`pnpm test:e2e`). |

Rules (checked by `pnpm lint`: `no-restricted-imports` in `eslint.config.mjs` and `apps/admin/eslint.config.mjs`):

- **`shared/` depends on nothing but zod and other `shared/` parts.** Anything shared crosses into the browser as a schema type.
- **Services never import an HTTP framework, Astro or `process.env`.** Everything they need arrives through `ServiceContext`.
- **Only apps/admin reads the environment** (`apps/admin/server/app/config.ts`, parsed once at start).
- **`admin/` and `site/` parts, the admin shell and the site never import services or db.** The admin calls `/api`; the site calls the
  read API through the sdk, so it can build anywhere.
- **Client sites never use Nuxt UI.** Blocks style themselves with theme CSS variables only.
- The package exports TypeScript source. Nuxt, Astro and Vitest compile it directly; `nuxt build` bundles the
  server into `apps/admin/.output/server` and copies its runtime dependencies (including sharp's native binary
  for the build platform) next to it. `create-admin` is bundled into `.output/server/cli/`.

## Request flow

```
Vue page (apps/admin/app/pages)
  └─ $fetch('/api/pages/123')
      └─ Hono route (apps/admin/server/app/routes/admin/pages.ts)
          withSession() → ServiceContext { db, actor, via, storage, deploy, hooks }
          1. parse params/body/query with a schema (param/body/query helpers)
          2. call the core service
          └─ service (shade/features/pages/server/pages.ts)
              1. assertCan(ctx.actor, action)      – permission check
              2. parseInput(Schema, input)         – validation
              3. ctx.db.transaction(tx => …)       – writes
              4. recordAudit(tx, …)                – audit entry
              └─ Drizzle → Postgres (shade/platform/db)
      ◄─ onError: ShadeError → HTTP status + ApiErrorBody (NOT_FOUND 404, FORBIDDEN 403,
                                                         UNAUTHORIZED 401, VALIDATION 422, CONFLICT 409)
```

Routes stay thin: parse, call, return. If a route grows logic, it belongs in core.

## Environment

All variables are documented in `.env.example`. In development every app reads the repo-root `.env`
(`tsx --env-file-if-exists` for the API, `process.loadEnvFile` in `astro.config.mjs` and `drizzle.config.ts`);
the Nuxt dev server proxies `/api` and `/uploads` to the API. In production, Coolify injects them.
