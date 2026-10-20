# 0004 — The code: TypeScript, one core by feature, layers, and the API app

**Status: Proposed** (20 October 2026). Consolidates how SHADE's code is built and laid out: old records 0001
(TypeScript on Node), old 0007 (the Go backend rejected), old 0009 (one core package by feature), old 0048 (layers,
front doors and the architecture test, amended by old 0056), old 0051 (references), old 0052 (its layer lines), old 0033
(the API as its own app, which replaced old 0010 and kept old 0002's roles), old 0039 (the versioned API), old 0031
(points 3, 5 and 6), old 0049 (points 3 and 4) and old 0059 (point 6).

## Context
The code went through several shapes:
- **The backend's language.** Go or Rust would use less memory per request on small servers (old 0001). In phase 11 the
  backend was ported to Go (`net/http`, pgx, sqlc, goose, JSON Schema exported from the Zod contract), aiming at a
  single static binary. The scaffold was merged as PR #4, auth was implemented in Go, and then the port was reverted as
  a whole (old 0007). The scaffold stays in git history for reference (merge `0d9a00e` and its revert); the Go auth
  implementation was not kept, only its design (point 2).
- **Packages.** Core was nine packages by layer; one feature was spread over many places (media in 15 files across 7
  packages and apps; a field type took about 12 edits in 4 places). Payload, Directus, Strapi and Keystone keep one
  server in one package; separate database packages exist in those projects only to support several databases, and their
  recent restructurings merged packages rather than split them (old 0009). Core became one package by feature.
- **The API's home.** It started inside Nuxt as Nitro routes, became a standalone Hono app with roles (old 0002), moved
  back inside the Nuxt app's server (old 0010), and left again as its own app, laid out like Laravel (old 0033).
- **Structure that holds.** The architecture review of October 2026 measured core's imports: 871 of 1,423 crossed from
  one part to another, 393 into another part's internal files, and one runtime cycle ran through 14 files. Rules in the
  docs alone had not stopped it (old 0048). The layer plan then took the layer lines to zero (old 0051, old 0052).

What changed against the old records: names only. `@shadecms/shade` is `@shadestack/core` (old 0074), the read API is
`/api/v1/content` (old 0039's amendment), the website's parts left core (old 0059), and the container roles are in
[0002](0002-an-instance-anywhere-docker-runs.md), which adds the worker role.

## Decision
1. **TypeScript on Node**, bundled with esbuild and run without `node_modules` apart from native packages (`sharp`)
   installed in the image (old 0001, old 0033 point 7). One language end to end: the Zod schemas validate the admin's
   forms, the API, the frontends' types and AI input. A second backend language would need generated types and
   validation written twice; JSON Schema cannot express Zod's transforms (trimming, lowercasing emails). Any developer
   who works on the admin can work on the backend (old 0001, old 0007).
2. **The auth design kept from the Go attempt** (old 0007): a dummy password hash for timing-safe sign-in (the hash is
   scrypt, `shade/features/users/server/crypto.ts`; [0006](0006-accounts-roles-and-permissions.md)), the last-admin
   guard under row locks, and a fresh session issued in the same transaction after a password change. Better Auth's own
   part is in [0006](0006-accounts-roles-and-permissions.md).
3. **One core package, `@shadestack/core` (folder `shade/`), organised by feature** (old 0009):
   - each core feature is one folder under `shade/features/` with up to three parts: `shared/` (types and input schemas,
     safe in the browser), `server/` (tables as `*.sql.ts`, the service, tests), `admin/` (screens and components). The
     `site/` parts left core with the site (old 0047);
   - one folder per field kind under `shade/fields/`, holding everything that kind needs; the engine looks kinds up,
     never switches over them ([0005](0005-collections-fields-languages-and-media.md));
   - plumbing (service context, errors, permissions, database client, the plugin loader, languages, the vault) in
     `shade/platform/`;
   - one Drizzle config reads every `*.sql.ts`; the migrations folder and its history stay where they are
     (`shade/platform/db/migrations`). Core's history started again with one baseline, `0000_baseline`, before any
     client ran SHADE (old 0044); from then on migrations only add ([0002](0002-an-instance-anywhere-docker-runs.md)).
   Beside it: `apps/api`, `apps/admin`, and the published packages in `packages/` (`tree`, `expressions`, `styles`,
   `interactions`, `a11y`, `render`, `client`, `astro`, `next`, `nuxt`, `sveltekit`).
4. **Folder rules, checked by lint** (`eslint.config.mjs`, `no-restricted-imports`; old 0009): `shared/` imports nothing
   from `server/` or `admin/`; `admin/` never imports `server/` (no database code or secrets in the browser); a feature
   uses another only through its front door (point 6); core never imports a plugin, and plugins use core only through
   the plugin SDK ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Every package is linted.
5. **Layers** (old 0048). Core's parts sit in six layers, lowest first: platform, foundation, content, publishing,
   capabilities, entry points. A part may use any part in a lower layer and the parts of its own layer it lists;
   platform uses nothing. `scripts/architecture/map.ts` is the map: every part, its layer, what it may use and what it
   is for. Changing the map is a change in review, with its reason in the pull request.
6. **Front doors.** A part is entered through `index.ts`, `shared/index.ts` or `server/index.ts`; its other files are
   internal. Platform's modules are all front doors; the entry points (`exports`, `plugin-sdk`) may reach anywhere,
   since assembling the packages is their job. No runtime cycles apart from those the map lists as intended
   (`INTENDED_CYCLES`; none at present, since the Astro block renderer that rendered nested blocks left core); type-only
   imports count for direction, not for cycles.
7. **Inverting a dependency** is done one of three ways, the same everywhere (old 0048 point 4):
   - a **registry** in a lower layer that the higher part registers into. "Who uses this?" is answered this way: the
     `references` registry in foundation holds questions (`findMediaUsers`, `hasContent`); entries registers the answers
     for every collection, plugins' included. A plugin that keeps media ids outside its collections' fields answers
     through its manifest's `mediaUsers` slot (`shade/features/media/server/plugin-slot.ts`), which feeds the same
     registry ([0005](0005-collections-fields-languages-and-media.md); old 0051). The paths registry, save and publish
     checks and plugin slots follow the same pattern;
   - an **event** the lower part sends and the higher part listens to;
   - a **port** on the service context (`deploy`, `storage`, `mail`).
   Types the kernel must name are declared by the part that owns them, by module augmentation (`HookPayloads`, and each
   part's piece of the plugin manifest, `ShadePlugin`, with a slot that checks and registers it:
   `platform/plugins/slots.ts`). The admin's plugin parts are such a slot too: `admin` left the kernel's parts and is
   the plugin manager's slot (old 0056 point 3, amending old 0048).
8. **The architecture test** (`scripts/architecture/architecture.test.ts`, part of `pnpm test`) reads every import with
   the TypeScript compiler and fails on an import the map doesn't allow, an import past a front door, a new runtime
   cycle, a part missing from the map, and any part of core named `pages`, `layout`, `theme`, `redirects` or `deploys`
   or an import of one (old 0059 point 6). Canary cases prove each check can fail.
9. **The baseline ratchet** (`scripts/architecture/baseline.json`) lists what still breaks the rules: on 20 October
   2026, 0 layer lines, 0 cycles, 13 imports past a front door. A new violation fails the test; a fixed one still listed
   fails too, until `pnpm architecture:baseline` takes it out. That command only removes entries; `--init` rewrites the
   baseline and is for changes to the rules, in review.
10. **The API is its own Hono app, `apps/api`, laid out like Laravel** (old 0033):
    ```
    apps/api/src/
      routes/api.ts        editors' API (session): one list of every URL → controller
      routes/content.ts    the read API for site builds and previews (read token)
      routes/data.ts       data tokens' API
      routes/visitor.ts    visitors: forms, visitor accounts, payment webhooks, plugins' visitor routes
      routes/mcp.ts        MCP (mcp token)
      routes/web.ts        the admin's files, uploads, icons, security.txt, the OpenAPI document
      http/controllers/    thin handlers: parse input, call a service, return
      http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures
      bootstrap/           runtime, plugins, content model; assembles the routes per role
      console/             commands (create-admin, plugin-keys, sign-plugin)
      sandbox/             untrusted plugins in workerd
      config.ts            the environment, checked with Zod
      server.ts            start: migrations, jobs, listen, graceful shutdown
    ```

    The layout is a familiar one for a developer who takes over (Laravel, Directus; [0001](0001-what-shade-is.md) point
    7). `@hono/node-server` on Node; `tsx` for the dev server, esbuild for the bundle. Hono, not Nitro: one kind of
    server code, routes defined in code (plugin routes are added at start, Nitro's are files fixed at build time),
    in-memory tests with `app.request()`, and web-standard requests. SHADE already has its own configuration, storage
    drivers and jobs, which is what Nitro would add.
11. **Middleware belongs to route groups**, as in Laravel's `Route::middleware(...)->group(...)`: a route is protected
    by the group it is in, never by an exception list (`except: [...]`). Public routes get rate limits, idempotency keys
    and webhook signature checks as middleware (old 0002).
12. **`config.ts` is the only place that reads the environment** (old 0049 point 3). `create-admin` reads `DATABASE_URL`
    through it (`readDatabaseUrl`). The sandbox passes the system's own variables (PATH and the like) to workerd; that
    is not configuration. The address variables keep their names, each a different address (old 0049 point 4):
    `PUBLIC_URL` (where editors reach the admin and API), `SHADE_API_URL` (where a site's build reaches the API, often
    inside the host's network), `SHADE_VISITOR_URL` (where visitors' browsers reach the visitor routes),
    `VISITOR_API_URL` (where the site's Caddy forwards them). The site's own address is the Site URL setting
    ([0017](0017-frontends-and-the-rendering-core.md)).
13. **The admin is a static single-page app** (`apps/admin`, Nuxt, `nuxt generate`), served by the API on the same
    origin with the admin's security headers. Better Auth and passkeys need one address: the session cookie is httpOnly
    and SameSite=Lax on it, and passkeys are bound to `PUBLIC_URL`'s host. Running the admin on another domain is not
    supported. In development the admin's dev server forwards `/api` and `/uploads` to the API, and `pnpm dev` starts
    both. The name `apps/admin` stays (old 0031 point 5); "Studio" may be used as wording in the UI.
14. **MCP is a route group of the API** with its own token, actor and rate limit (old 0031 point 6). Its safety comes
    from core's permission checks (deny by default, drafts only, the `ai` role's limits;
    [0006](0006-accounts-roles-and-permissions.md)), not from a process boundary. If AI traffic ever needs isolating, it
    becomes a role of the same image.
15. **The API is versioned** (old 0039): the read API at `/api/v1/content/…` and the visitor API at
    `/api/v1/visitor/…` (visitor sign-in at `/api/v1/visitor/auth/*`, Better Auth's protocol, left out of the
    document). These paths are a promise: a breaking change comes as `/api/v2`, beside v1. The old unversioned paths
    answer 404, without aliases. The admin API (`/api/…` for the admin's screens) is no contract; it changes with the
    admin. The read API was renamed from `/api/v1/public` to `/api/v1/content` because "public" also named the role that
    serves visitors, while this API needs a token and runs on the `admin` role. The SDK, the site, the frontend
    packages, the plugins' site parts and the payment webhook all use v1.
16. **The OpenAPI 3.1 document** is served at `/api/v1/openapi.json` by every role, without a token. It is built from
    the routes themselves: each described route carries `doc({ summary, query, body })` with the Zod schemas its
    controller parses with, turned into JSON Schema by Zod (`z.toJSONSchema`). A `RouteGroup` records its described
    routes when given the `document` option (`apps/api/src/http/router.ts`), and `apps/api/src/http/openapi.ts` builds
    the document. No dependency, and a route cannot drift from its description. The visitor routes of enabled trusted
    plugins are in it (old 0053); untrusted plugins' routes stay out. Responses are described in words until their types
    become Zod schemas.
17. **The architecture rules** (CLAUDE.md), unchanged: thin routes; every service takes a `ServiceContext` and checks
    permission first; input validated with Zod; writes in one transaction with an audit entry; errors as `ShadeError`
    codes; deny by default.

## Rejected alternatives
- **Go or Rust** (old 0001, old 0007). The gain was ~50–60 MB RSS per instance. Visitors rarely reach the backend: it
  serves a few editors, one site build per publish, previews and MCP calls, plus visitor routes (forms, checkout) that
  are a small fraction of page views. The database and payment providers dominate latency. The cost was two toolchains,
  a TS → JSON Schema → Go pipeline, and validation re-implemented by hand. The owner must be able to maintain it.
- **Nine packages by layer** (old 0009). Four of them under 350 lines; none of the compared projects split one server by
  layer.
- **The API inside Nuxt / Nitro** (old 0010, old 0033). Two kinds of server code, one inside the other; Nuxt upgrades
  touched the backend; 7 MB more idle and 12 MB more under load (old 0010's measurement).
- **Core features shaped as plugins, with routes in the feature folders** (old 0031 point 3, dropped by old 0033).
  Routes live in `apps/api` as controllers; services stay in the features.
- **A separate MCP server** (old 0031 point 6). It would need its own database connection, auth and plugin loader.
- **Aliases for old API paths** (old 0039's amendment). Nothing was live; one set of paths is simpler for proxies.
- **Rules only in the docs** (old 0048). Every shortcut looked small; only a failing test stopped them.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An import against the layers, past a front door, or into a cycle | The architecture test, with canaries proving each check fails | `scripts/architecture/architecture.test.ts`: "adds no import against the layer map, into another part’s internals, or into a cycle", "finds an upward import, a deep import and a runtime cycle, and ignores type-only cycles", "maps every part of the core to a layer" |
| The baseline hiding new violations | The ratchet only shrinks | `architecture.test.ts`: "lists only what still breaks the rules in the baseline", "lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one" |
| A part of core growing a website part again | The test refuses the website's part names and imports of them | `architecture.test.ts`: "has none of the website’s parts and imports none", "finds a website part in core and every import of one (decision 0013)" |
| A route protected only by an exception list, or not at all | Middleware per route group; every route checked against every actor | `apps/api/src/routes/access.test.ts`: "answers every route as the table says, for every actor" (with `access-table.ts`) |
| The OpenAPI document drifting from the routes | Built from the routes' own schemas; every described route is a served one | `apps/api/src/routes/openapi.test.ts`: "describes the public and visitor routes of v1, from the schemas the routes parse with"; `access.test.ts`: "lists every route of the OpenAPI document among the routes it checks (decision 0004)" |
| An old unversioned path still answering | The aliases are gone | `openapi.test.ts`: "answers on /api/v1 and on the old paths" (its name is older than its check, which expects 404 on the old paths) |
| A registration missing, so "who uses this?" answers nothing | The entries part's answers checked once SHADE has loaded | `shade/features/references/server/references.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| Database code or secrets reaching the browser | Folder rules in lint | `pnpm lint`; no test |

## Consequences
- A feature or field kind is read and changed in one folder; new code fits the map from the start, and a shortcut needs
  a change to the map that someone approves.
- Two dev servers (one command) and a proxy in development.
- Once the baseline is empty, the layers can become workspace packages. `apps/*` and `packages/*` are outside the
  architecture test until core is clean.
- The plugin loader is SHADE's own plumbing to maintain.
- Route tests live with the controllers in `apps/api`; the browser tests run against the API serving the admin, as in
  production (old 0033).

## Revisit when
- Profiling shows the API process, not the database, limits a real client (and only with a maintainer fluent in the
  other language).
- The admin must run on another domain than the API, or a role needs a runtime other than Node.
- MCP traffic needs its own process (then a role of the same image, point 14; old 0031).
- The baseline is empty and the layers can become packages, or the rules outgrow the test (then dependency-cruiser or
  similar, whose baselines work the same way).
