# 0033 — The API as its own app, laid out like Laravel

**Status: Accepted, amended by [0039](0039-versioned-api.md)**

**Amended by** [0039](0039-versioned-api.md) (its amendment: the read API is `/api/v1/content`, the visitor API `/api/v1/visitor`).

**Since then** (18 October 2026): `routes/public.ts` → `routes/content.ts`.

Supersedes [0010](0010-admin-and-api-one-app.md) (its roles stay). Changes points 3 and 6 of
[0031](0031-plugin-sdk-and-one-shape.md) and the API paragraph of [0032](0032-headless-use.md).

## Context
Decision 0010 put the Hono API inside the Nuxt app: Nitro, Nuxt's server, takes every request and hands `/api/*`,
`/uploads/*` and `/health` to Hono (`server/routes`, `handleWithHono`). Two kinds of server code run one inside the
other, and the API's code is spread over `app.ts` (which also holds five visitor routes inline), about twenty route
files and Nitro's plugins and middleware.

In October 2026 Dimitri compared this with other CMSs (Payload, Strapi, Directus, EmDash). He prefers Directus's
way: the API is its own app (`api/`, with controllers, services and middleware), the admin is its own app beside it,
much like Laravel. He chose:
- the API as its own app in `apps/api`, with a Laravel-like layout;
- Hono, not Nitro: one kind of server code, not one framework inside another.

### Why Hono and not Nitro
Nitro also runs without Nuxt, so `apps/api` could be a Nitro app. It would bring bundling to `.output`, a dev
server that reloads, a key-value storage layer, scheduled tasks and runtime config. SHADE already has its own,
more specific versions of all of these:
- configuration checked with Zod at start;
- media storage drivers, local and S3;
- jobs that follow the plugin switch.

Nitro's routes are files fixed at build time, while plugin routes are added at start-up. Hono gives code-defined
routes (the Laravel `routes/api.php` feel), in-memory tests (`app.request()`) and web-standard requests that run on
Node, Bun or Workers. The 0002 record never compared the two (Hono was simply the approved dependency); this does.

## Decision
1. **`apps/api` is a standalone Hono server on Node** (`@hono/node-server`), laid out like Laravel:
   ```
   apps/api/src/
     routes/api.ts        editors' API (session): one list of every URL → controller
     routes/public.ts     the read API for the site build and /preview (read token)
     routes/visitor.ts    visitors (public role): forms, analytics, visitor accounts, payment webhook
     routes/mcp.ts        MCP (mcp token)
     http/controllers/    thin handlers per resource: parse input, call a service, return
     http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures
     http/errors.ts, http/input.ts
     bootstrap/app.ts     runtime, plugins, content model; assembles the routes per role
     console/             commands like Artisan's (create-admin)
     config.ts            the environment, checked with Zod
     server.ts            start: migrations, jobs, listen, graceful shutdown
   ```
   The services stay in `shade/features/*`, organised by feature (0009): they are the service and model layer.
   Routes stay thin (CLAUDE.md).
2. **Middleware belongs to route groups**, as in Laravel's `Route::middleware(...)->group(...)`. The lists of paths
   that skip the session and same-origin checks (`except: [...]`) go: a route is protected by the group it is in.
3. **The roles stay** (0002): `admin` registers `api`, `public` and `mcp`, plus the plugins' editor routes; `public`
   registers `visitor`, plus the plugins' visitor routes; `all` both. Plugin routes keep their dispatcher (0011).
4. **`apps/admin` is the admin screens only**: a single-page app built to static files (`nuxt generate`), with no
   `server/` folder. In development its dev server forwards `/api` and `/uploads` to the API; `pnpm dev` starts both.
5. **One origin.** In production the API serves the built admin's files itself, with the admin's security headers.
   The admin and the API share one address, which Better Auth needs (decision 0016):
   - the editors' session cookie is httpOnly and SameSite=Lax on that address;
   - passkeys are bound to its host (WebAuthn's RP ID from `PUBLIC_URL`);
   - in development the dev server's forwarding keeps one address for the browser.

   Running the admin on another domain than the API is not supported. Visitor accounts are unchanged: their own
   Better Auth instance on the `public` role, with CORS and credentials for the site's origin.
6. **One image, as before** (0017): the API's bundle, the admin's static files, migrations and plugin migrations. No
   Nuxt server in production.
7. **No new dependencies.**
   - `hono` and `@hono/node-server` move from `apps/admin` to `apps/api`.
   - `tsx` (dev server with reload) and `esbuild` (production bundle) are already in the repository, used as in 0002.
   - Native packages (`sharp`) stay outside the bundle and are installed in the image.
8. **Plugins stay one folder.** The admin build mounts their `admin/` part; the API loads their `server/` part through
   the plugin loader. Plugins import core through the plugin SDK (0031), as before.

## Reasons
- One kind of server code. Nuxt is the admin's front end only, and Nuxt upgrades no longer touch the backend.
- Every URL in a few files, each with its middleware; a new route is protected by the group it is placed in, not by
  remembering an exception list.
- A familiar layout for a developer who takes over (Laravel, Directus).
- A smaller production process. 0010 measured the standalone API at 77 MB against 84 MB for the combined app, both
  idle.
- The API is the product other frameworks use (0032); an "API only" instance is the same image without the admin's
  files.

## What changes in earlier decisions
- **0010** is superseded. The roles of 0002 stay.
- **0031, point 3** (core features in the plugin shape, routes in the feature folders, the Hono app in the package)
  is dropped: the routes live in `apps/api` as controllers; the services stay in the features.
- **0031, point 6** changes: the API leaves Nuxt. MCP stays in the API, as a route group with its own token (its
  reasoning holds).
- **0032**: the API is its own app. An `api`-only instance serves no admin files.

## Consequences
- Two dev servers (one command) and a proxy in development; a second app to keep up to date.
- Nitro's pieces leave the admin:
  - the catch-all routes (`server/routes/api/[...].ts`, `uploads`, `health`);
  - the start-up plugin (`server/plugins/shade.ts`);
  - the role middleware;
  - the admin's security headers (`server/plugins/security-headers.ts`), which become API middleware on the admin's files.
- `create-admin` becomes an API command instead of a bundle in Nuxt's output (`scripts/build-cli.mjs`).
- Route tests move with the controllers; the browser tests run against the API serving the admin, as in production.
- The docs: architecture, deployment, the plugins guide and CLAUDE.md's stack section.

## Order
Before roadmap step 14.1, after the plugin SDK:
1. `apps/api` with the layout above and its tests green. It runs on its own (`pnpm --filter @shadecms/api dev`);
   until step 2 the admin's Nuxt server still mounts it, so the image and the browser tests stay as they are.
2. `apps/admin` as static files served by the API; both dev servers from `pnpm dev`; the Dockerfile, compose files
   and the Docker image tests.
3. `features/plugins` renamed to `features/plugin-manager` (0031, point 4).

## Revisit when
The admin must run on another domain than the API, or a visitor role needs a runtime other than Node.
