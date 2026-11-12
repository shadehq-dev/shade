# 0004 — The code: TypeScript, one core by feature, layers, and the API app

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates how SHADE's code is built and laid
out: old records 0001 (TypeScript on Node), old 0007 (the Go backend rejected), old 0009 (one core package by feature),
old 0048 (layers, front doors and the architecture test, amended by old 0056), old 0051 (references), old 0052 (its
layer lines), old 0033 (the API as its own app, which replaced old 0010 and kept old 0002's roles), old 0039 (the
versioned API), old 0031 (points 3, 5 and 6), old 0049 (points 3 and 4) and old 0059 (point 6). Adds the plan of the
naming pull requests of 21 October 2026 (point 18).

*Amended* in place on 21 October 2026, settled with Dimitri: point 3 (the kernel's folder name), point 5 (the
scheduler, the process supervisor and the queue consumer in the kernel), point 7 (the manifest parts' code names) and
point 18 (the code names, and what each naming pull request renames).

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2, 3 and 4 (point 18; for pull request
4, its rename-only part).

*Amended* on 21 October 2026: point 18 says what building the capabilities declaration renamed and removed (the
`capabilities` declaration, the manifest's `services` key), and what it reads as before (signed `abilities`, a
sandbox package's `capabilities` values).

*Amended* on 22 October 2026 (the kv pull request, plugin platform design §7.1 item 8): point 18's
`uploaded_plugin_data` moved into `plugin_kv` and is gone; the other plugin host tables wait for naming pull request 5.

*Amended* on 22 October 2026 (naming pull requests 6 and 7, the team and users rename, built as one set of pull
requests; names settled with Dimitri): point 18 marks both done and adds their code names to the table, with what stays
and why; the threat model's row on renames is proven by the migration's test.

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`), in `routes/user.ts` (was `routes/visitor.ts`), with `SHADE_USER_URL` and a frontend's `USER_API_URL` (were `SHADE_VISITOR_URL` and `VISITOR_API_URL`); point 18 says what the rename changed. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 24 October 2026 (naming pull request 5, the plugin host tables): point 18 marks it done and adds its names to the table: `untrusted_plugins` and `untrusted_plugin_settings` (were `uploaded_plugins` and `plugin_uploads`), in `untrusted.sql.ts`, renamed by migration 0016.

*Amended* on 24 October 2026 (naming pull request 8, the tokens): point 18 marks it done and adds its names to the table: `api_tokens.kind`, the type `api_token_kind`, `ApiTokenKind` (were `scope`, `api_token_scope`, `ApiTokenScope`), renamed by migration 0017.

*Amended* on 24 October 2026 (naming pull request 9, rebuild and build): point 18 marks it done and adds its names to the table: core's actions `rebuild.*` and `build.report`, the `rebuild` port (`RebuildTrigger`, `ctx.rebuild`), a frontend's `buildHookUrl` and `last_rebuild_*` (migration 0018), `REBUILD_DEBOUNCE_MS` and `REBUILD_MAX_WAIT_MS`; the website plugin's builds (Dimitri, 24 October 2026: `website_builds`, `website.builds.*`, the Builds screen, `/api/plugins/website/builds/report`) and its setting `buildHookUrl`. Point 5's ports: `rebuild` is built.

*Amended* on 24 October 2026 (naming pull request 10, its first part): point 18 adds `content.read` (was `site.read`, migration 0019) and the content API's `Published*` shapes (were `Public*`) to the table; the addresses (`SHADE_API_URL` and `SHADE_ADMIN_URL`, with the admin on a subdomain) follow as the second part (Dimitri, 24 October 2026).

*Amended* on 24 October 2026 (naming pull request 10, its second part; Dimitri, 24 October 2026: the subdomain built with it): points 12 and 13 say how the two addresses work. One container answers both: on the admin's own address it serves the admin and the team's API, so the session cookie, passkeys and the origin check stay on one origin, without CORS; an admin screen opened at the API's address is led there (308, path and query kept). The links in the team's emails (resetting a password, confirming an address) go to the admin's address, since they open admin screens; point 12 named them under the API's. `PUBLIC_URL` alone stops the start with what to rename; beside `SHADE_API_URL` it is ignored with a warning. Hosting the admin's static files apart from the API (a CDN) is not built: it needs CORS with credentials and the API's address in the admin's build.

*Amended* on 24 October 2026 (naming pull request 11, the ports): point 5's `storage` port is `files` (`ctx.files`, `FilesDriver`), and the checks in a worker thread are `ThreadChecks`; point 18 marks it done and adds its names to the table.

*Amended* on 5 November 2026: point 18 no longer says packages are read as built before the capabilities declaration. The refinement review of the plugin system (4 November 2026) removed the signed `abilities`, their kinds and the reading of them (`capabilitiesFromAbilities`, `capabilitiesFromLegacyFile`): a package carries its signed `capabilities` declaration, `uses` and `adminPlaces`, or is refused.

*Amended* on 7 November 2026 (the website editor's engine out of core, step 0; Dimitri, 7 November 2026): point 3 lists
`svg`, a package of its own without dependencies (`@shadestack/svg`), holding the SVG upload allow-list that was
`@shadestack/tree/svg`, so core's media library no longer needs the node tree for it.

*Amended* on 7 November 2026 (the website editor's engine out of core, step 3): point 5's thread checks
(`ThreadChecks`, `ctx.checks`, `createThreadChecks`, `inThreadChecks`) are replaced by trusted plugins' thread tasks
(`ThreadTasks`, `ctx.threadTasks`, `runThreadTask`; [0010](0010-services-shade-gives-plugins.md) point 26), made by
the API (`apps/api/src/threads/task-threads.ts`, entry `task-thread.mjs`); point 18's table keeps the names naming
pull request 11 gave.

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

What changed against the old records:
- `@shadecms/shade` is `@shadestack/core` (old 0074), the content API is `/api/v1/content` (old 0039's amendment), the
  website's parts left core (old 0059), and the container roles are in [0002](0002-an-instance-anywhere-docker-runs.md),
  which adds the worker container role.
- The layers are named again (Dimitri, 21 October 2026): the lowest is the **kernel** (was platform), the plugin
  manager and AI sit in **management** (was the capabilities layer), and the foundation is grouped into people, records
  and providers (point 5). `features/services` became the capability registry, `features/capabilities`, and then the provider registry, `features/providers` (point 18, item 15).
- `PUBLIC_URL` is replaced by `SHADE_API_URL` and `SHADE_ADMIN_URL`, and the admin may run on a subdomain of the API's
  domain (points 12 and 13). Old 0049 point 4 kept the address variables' names to spare deployments' settings; nothing
  is live, so that reason no longer holds.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): **kernel** (was
  platform), **manifest parts** with **core parts** and **feature parts** (was "slots" and "kernel parts"), **ports**
  and **drivers**, the **content API** (was "read API"), the **team** (was "editors"), **users** (was "visitor
  accounts"), **container role** in full. Where code still uses an old name it is renamed by the naming pull requests
  (point 18).

## Decision
1. **TypeScript on Node**, bundled with esbuild and run without `node_modules` apart from native packages (`sharp`)
   installed in the image (old 0001, old 0033 point 7). One language end to end: the Zod schemas validate the admin's
   forms, the API, the frontends' types and AI input. A second backend language would need generated types and
   validation written twice; JSON Schema cannot express Zod's transforms (trimming, lowercasing emails). Any developer
   who works on the admin can work on the backend (old 0001, old 0007).
2. **The auth design kept from the Go attempt** (old 0007): a dummy password hash for timing-safe sign-in (the hash is
   scrypt, `shade/features/team/server/crypto.ts`; [0006](0006-accounts-roles-and-permissions.md)), the last-admin
   guard under row locks, and a fresh session issued in the same transaction after a password change. Better Auth's own
   part is in [0006](0006-accounts-roles-and-permissions.md).
3. **One core package, `@shadestack/core` (folder `shade/`), organised by feature** (old 0009):
   - each core feature is one folder under `shade/features/` with up to three parts: `shared/` (types and input schemas,
     safe in the browser), `server/` (tables as `*.sql.ts`, the service, tests), `admin/` (screens and components). The
     `site/` parts left core with the site (old 0047);
   - one folder per field kind under `shade/fields/`, holding everything that kind needs; entries look kinds up, never
     switch over them ([0005](0005-collections-fields-languages-and-media.md));
   - the kernel (service context, errors, permissions, database client, the plugin loader, languages, the vault, the
     ports) in `shade/kernel/` (was `shade/platform/`, renamed by naming pull request 2, point 18);
   - one Drizzle config reads every `*.sql.ts`; the migrations folder and its history stay where they are
     (`shade/kernel/db/migrations`). Core's history started again with one baseline, `0000_baseline`, before any
     client ran SHADE (old 0044); from then on migrations only add ([0002](0002-an-instance-anywhere-docker-runs.md)),
     with the renames of point 18 as the one exception while nothing is live.
   Beside it: `apps/api`, `apps/admin`, and the published packages in `packages/` (`tree`, `expressions`, `styles`,
   `interactions`, `a11y`, `render`, `svg`, `client`, `astro`, `next`, `nuxt`, `sveltekit`).
4. **Folder rules, checked by lint** (`eslint.config.mjs`, `no-restricted-imports`; old 0009): `shared/` imports nothing
   from `server/` or `admin/`; `admin/` never imports `server/` (no database code or secrets in the browser); a feature
   uses another only through its front door (point 6); core never imports a plugin, and plugins use core only through
   the plugin SDK ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Every package is linted.
5. **Layers** (old 0048). Core's parts sit in six layers, lowest first:
   - **kernel** (was platform): the service context, errors, permissions, hooks, the database client and migrations,
     the plugin loader and the manifest's core parts, the vault, and the ports (leases, queue, messages, counters,
     cache, files, rebuild, mail) as interfaces only
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); beside the plugin loader, the parts that run
     background work: `Scheduler`, `ProcessSupervisor` and `QueueConsumer` (all built;
     [0010](0010-services-shade-gives-plugins.md) point 16);
   - **foundation**: people (the team, users); records (audit, errors, settings, privacy, retention, consent,
     references, media); providers (email, payments, calendars, kv, queue, files, notify, live, webhooks), each behind
     its capability ([0010](0010-services-shade-gives-plugins.md));
   - **content**: fields, entries, blocks, data, the forms intake, preview, paths;
   - **publishing**: publishing; delivery (the content API, rebuilds, frontends, preview tokens); rendering;
   - **management** (was the capabilities layer): the plugin manager and AI;
   - **entry**: `exports` and `plugin-sdk`.
   A part may use any part in a lower layer and the parts of its own layer it lists; the kernel uses nothing.
   The provider registry is `features/providers` (was `features/capabilities`, and before that `features/services`; point 18). `scripts/architecture/map.ts` is the map: every
   part, its layer, what it may use and what it is for. It follows these layers: payments, calendars and users moved
   from management to foundation on 24 October 2026. Changing the map is a change in review, with its reason in the
   pull request.
6. **Front doors.** A part is entered through `index.ts`, `shared/index.ts` or `server/index.ts`; its other files are
   internal. The kernel's modules are all front doors; the entry layer (`exports`, `plugin-sdk`) may reach anywhere,
   since assembling the packages is its job. No runtime cycles apart from those the map lists as intended
   (`INTENDED_CYCLES`; none at present, since the Astro block renderer that rendered nested blocks left core); type-only
   imports count for direction, not for cycles.
7. **Inverting a dependency** is done one of three ways, the same everywhere (old 0048 point 4):
   - a **registry** in a lower layer that the higher part registers into. "Who uses this?" is answered this way: the
     `usage` registry (`features/usage`, was `references`; point 18) in foundation holds questions (`findMediaUsers`, `hasContent`); entries registers the answers
     for every collection, plugins' included. A plugin that keeps media ids outside its collections' fields answers
     through its manifest's `mediaUsers` part (`shade/features/media/server/manifest.ts`), which feeds the same
     registry ([0005](0005-collections-fields-languages-and-media.md); old 0051). The paths registry, save and publish
     checks, the capability registry and the manifest's feature parts follow the same pattern;
   - an **event** the lower part sends and the higher part listens to;
   - a **port** on the service context: an interface the kernel declares, implemented by a **driver** (today `rebuild`,
     `files` and `mail`; `files` was `storage` and `rebuild` was `deploy`, until the naming PRs).
   Types the kernel must name are declared by the part that owns them, by module augmentation (`HookPayloads`, and each
   feature's part of the plugin manifest, `ShadePlugin`). The manifest is the `definePlugin` object of a plugin's
   `plugin.ts`; its top-level keys are **manifest parts**: **core parts**, which the kernel handles itself (today
   `CORE_PARTS`), and **feature parts**, each declared by its feature with how it is checked and registered (its
   `manifest.ts`, a `ManifestPart`, registered in `kernel/plugins/manifest-parts.ts`; called "slots" until naming pull
   request 3). The admin's plugin parts are such a feature
   part too: `admin` left the kernel's parts and is the plugin manager's (old 0056 point 3, amending old 0048).
8. **The architecture test** (`test/scripts/architecture/architecture.test.ts`, part of `pnpm test`) reads every import with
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
      routes/api.ts        the team's API (session): one list of every URL → controller
      routes/content.ts    the content API for frontends' builds and previews (read token)
      routes/data.ts       data tokens' API
      routes/user.ts       the user API: the forms intake, user accounts, payment webhooks, plugins' public and user routes
      routes/mcp.ts        MCP (mcp token)
      routes/web.ts        the admin's files, uploads, icons, security.txt, the OpenAPI document
      http/controllers/    thin handlers: parse input, call a service, return
      http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures
      bootstrap/           runtime, plugins, content model; assembles the routes per container role
      console/             commands (create-admin, plugin-keys, sign-plugin)
      sandbox/             untrusted plugins in workerd
      config.ts            the environment, checked with Zod
      server.ts            start: migrations, schedules, listen, graceful shutdown
    ```

    The layout is a familiar one for a developer who takes over (Laravel, Directus; [0001](0001-what-shade-is.md) point
    7). `@hono/node-server` on Node; Node's own type stripping for the dev server, esbuild for the bundle. Hono, not Nitro: one kind of
    server code, routes defined in code (plugin routes are added at start, Nitro's are files fixed at build time),
    in-memory tests with `app.request()`, and web-standard requests. SHADE already has its own configuration, storage
    drivers and schedules, which is what Nitro would add. The drivers behind the kernel's ports that need an outside
    client (Redis) live here too ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
11. **Middleware belongs to route groups**, as in Laravel's `Route::middleware(...)->group(...)`: a route is protected
    by the group it is in, never by an exception list (`except: [...]`). Public routes get rate limits, idempotency keys
    and webhook signature checks as middleware (old 0002).
12. **`config.ts` is the only place that reads the environment** (old 0049 point 3). `create-admin` reads `DATABASE_URL`
    through it (`readDatabaseUrl`). The sandbox passes the system's own variables (PATH and the like) to workerd; that
    is not configuration. The addresses (Dimitri, 21 October 2026; `PUBLIC_URL` until naming pull request 10, which replaced it):
    - `SHADE_API_URL`: where the API answers (payment webhooks, the content API, files, `security.txt`);
    - `SHADE_ADMIN_URL`: where the team opens the admin, and where the links in the team's emails go; defaults to
      `SHADE_API_URL`, so one address is enough. Both without a path.
    A frontend's own `SHADE_API_URL` names the same thing as that frontend reaches it (often an address inside the
    host's network); `SHADE_USER_URL` (where visitors' browsers reach the user API) and `USER_API_URL`
    (where the site's Caddy forwards them) stay the frontend's settings. The site's own address is the Site URL setting
    ([0017](0017-frontends-and-the-rendering-core.md)).
13. **The admin is a static single-page app** (`apps/admin`, Nuxt, `nuxt generate`), served by the API with the admin's
    security headers on one address by default. Better Auth and passkeys need the admin and the team's API on one
    origin: the session cookie is httpOnly and SameSite=Lax, and passkeys are bound to `SHADE_ADMIN_URL`'s host. So
    the admin runs on the API's address or on an address of its own, a subdomain of the same domain
    (`admin.example.com` beside `api.example.com`), routed to the same containers: there they serve the admin and the
    team's API, Better Auth answers on that address, the team's changes are taken only from its origin, and an admin
    screen opened at the API's address is led there (`apps/api/src/http/controllers/admin.ts`). Hosting its static
    files apart from the API (a CDN) would need CORS with credentials and is not built. In development the admin's dev server forwards `/api` and `/uploads` to the API, and
    `pnpm dev` starts both. The name `apps/admin` stays (old 0031 point 5); "Studio" may be used as wording in the UI.
14. **MCP is a route group of the API** with its own token, actor and rate limit (old 0031 point 6). Its safety comes
    from core's permission checks (deny by default, drafts only, the `ai` role's limits;
    [0006](0006-accounts-roles-and-permissions.md)), not from a process boundary. If AI traffic ever needs isolating, it
    becomes a container role of the same image.
15. **The API is versioned** (old 0039): the content API at `/api/v1/content/…` and the user API at
    `/api/v1/user/…` (users' sign-in at `/api/v1/user/auth/*`, Better Auth's protocol, left out of the
    document). These paths are a promise: a breaking change comes as `/api/v2`, beside v1. The old unversioned paths
    answer 404, without aliases. The admin API (`/api/…` for the admin's screens) is no contract; it changes with the
    admin. The content API was renamed from `/api/v1/public` to `/api/v1/content` because "public" also named the
    container role that serves visitors, while this API needs a token and runs on the `admin` container role. The SDK,
    the site, the frontend packages, the plugins' site parts and the payment webhook all use v1.
16. **The OpenAPI 3.1 document** is served at `/api/v1/openapi.json` by every container role, without a token. It is
    built from the routes themselves: each described route carries `doc({ summary, query, body })` with the Zod schemas
    its controller parses with, turned into JSON Schema by Zod (`z.toJSONSchema`). A `RouteGroup` records its described
    routes when given the `document` option (`apps/api/src/http/router.ts`), and `apps/api/src/http/openapi.ts` builds
    the document. No dependency, and a route cannot drift from its description. The public and user routes of enabled
    trusted plugins are in it (old 0053); untrusted plugins' routes stay out. Responses are described in words until
    their types become Zod schemas.
17. **The architecture rules** (CLAUDE.md), unchanged: thin routes; every service takes a `ServiceContext` and checks
    permission first; input validated with Zod; writes in one transaction with an audit entry; errors as `ShadeError`
    codes; deny by default.
18. **The naming pull requests.** The names of 21 October 2026 (the glossary, shade-docs
    `content/3.developers/0.glossary.md`) reach the code in about 14 small pull requests, in this order, each leaving
    typecheck and tests green and each with its docs PR:
    1. the records and the glossary (this change);
    2. platform → kernel (`shade/platform/` → `shade/kernel/`), and the layer map (point 5);
    3. manifest parts: slots → feature parts, kernel parts → core parts (the code names in the table below), `jobs` →
       `schedules`, `contentSecurity` → `allowedSources`;
    4. capabilities and trust: trusted and untrusted, sandbox and server packages, the sandbox bridge's `storage.*` →
       `kv.*` (done: the names nothing stores or signs); the `capabilities` declaration's names and the manifest's
       `services` key gone come with building the declaration ([0008](0008-one-capabilities-declaration.md)), since
       they change signed package fields and behaviour (below the table; done with the capabilities pull request);
    5. the plugin host tables (done);
    6. the team (done, with 7);
    7. users (both steps of the swap with the team's names, in one release; done, with 6: one migration,
       `0011_users_team_and_users_renamed`, renames the team's table first and then the users', and rewrites the action
       names stored in custom roles and the audit log in the same order);
    8. tokens (`scope` → `kind`; done);
    9. rebuild and build (`deploy.*` → `rebuild.*`, `build.report`, build hooks, the website plugin's setting
       `deployWebhookUrl` → `buildHookUrl`; done);
    10. addresses, and `Published*`, `content.read`, paths and `allowedSources` where not done yet (done:
        `content.read` and `Published*`, then the addresses with the admin on a subdomain of the API's domain);
    11. ports (`files`, `ThreadChecks`; done);
    12. context helpers (`asPlugin` → `forPlugin`, then `asPluginItself` → `asPlugin`, in one PR; done);
    13. `features/services` folded into the capability registry (done: `features/capabilities`, its table
        `capability_settings`, migration 0020);
    14. a docs sweep (done);
    15. features named for what they hold (done: `features/references` → `features/usage`, `features/capabilities` → `features/providers` with the table `provider_settings` (migration 0031), and preview signs its own tokens in `features/preview/server`; Dimitri, 6 November 2026; pull request "Features named for what they hold: usage, providers, and preview's own server part", shade and shade-docs).

    Dimitri had 12 to 14 done in one pass (24 October 2026).

    The code names, settled with Dimitri on 21 October 2026:

    | Today | New | Pull request |
    | --- | --- | --- |
    | `shade/platform/` | `shade/kernel/` | 2 (done) |
    | `KERNEL_PARTS` | `CORE_PARTS` | 3 (done) |
    | `PluginSlot` | `ManifestPart` | 3 (done) |
    | `plugin-slot.ts` (in each feature) | `manifest.ts` | 3 (done) |
    | `platform/plugins/slots.ts` | `kernel/plugins/manifest-parts.ts` | 3 (done) |
    | `shade/exports/plugin-slots.ts` | `shade/exports/manifest-parts.ts` | 3 (done) |
    | the sandbox bridge's `storage.*` (and the `shade` module's `storage`) | `kv.*` (`kv`) | 4 (done) |
    | `features/plugin-manager/shared/uploads.ts`, `server/uploads.ts`, `controllers/uploaded-plugins.ts`, `PluginUploadPanel.vue`, e2e `plugins-uploaded.spec.ts` | `untrusted.ts`, `untrusted.ts`, `untrusted-plugins.ts`, `PluginUntrustedPanel.vue`, `plugins-untrusted.spec.ts` | 4 (done) |
    | `setUploadedPlugins`, `isUploadedPlugin`, `UPLOADED_CORE_PARTS`, a feature part's `uploaded` | `setUntrustedPlugins`, `isUntrustedPlugin`, `UNTRUSTED_CORE_PARTS`, `untrusted` | 4 (done) |
    | `uploadedPluginOf`, `stopUploadedPlugin`, `removeUploadedPlugin`, `reloadUploadedPlugins` and the other `*Uploaded*` services; `UploadedPluginInfo` and `PluginInfo.uploaded` | `untrustedPluginOf`, `stopUntrustedPlugin`, `removeUntrustedPlugin`, `reloadUntrustedPlugins`, `*Untrusted*`; `UntrustedPluginInfo`, `PluginInfo.untrusted` | 4 (done) |
    | `PluginFile` (format 1), `checkPluginFile`, `installPluginFile`, `UploadCapability` and the other `Upload*` schemas | `SandboxPackageFile`, `checkSandboxPackage`, `installSandboxPackage`, `SandboxCapability`, `Sandbox*` | 4 (done) |
    | `getUploadSettings`, `UploadSettings` and its `allowUploads`; the server package install's `acceptFullAccess` | `getUntrustedPluginSettings`, `UntrustedPluginSettings`, `allowUntrusted`; `acceptTrusted` | 4 (done) |
    | `shade/features/users/` (the team), `server/users.ts`, `users.sql.ts`, `admin/pages/users.vue`, `UserFormModal.vue`, `UserPasswordModal.vue`; `apps/api/src/http/controllers/users.ts`; e2e `users.spec.ts`, `users-account.spec.ts` | `shade/features/team/`, `server/team.ts`, `team.sql.ts`, `admin/pages/team.vue`, `TeamMemberFormModal.vue`, `TeamMemberPasswordModal.vue`; `controllers/team.ts`; `team.spec.ts`, `team-account.spec.ts` | 6 (done) |
    | the team's table `users` (`users` in Drizzle; its constraints and every foreign key to it) | `team_members` (`teamMembers`); `auth_*` keep their `user_id` columns (Better Auth's `userId`) | 6 (done) |
    | the team's actions and audit actions `users.*` (`users.read`, `users.manage`, `users.login`…); audit target `user` | `team.*`; `team-member` | 6 (done) |
    | the admin API `/api/users/…` and the admin's `/users` screen (Users, NL Gebruikers) | `/api/team/…` and `/team` (Team, NL Team) | 6 (done) |
    | `UserRole`, `User`, `UserSummary`, `UserName`, `CreateUserInput`, `UpdateUserInput`, `UserListQuery`; `createUser`, `listUsers`, `updateUser`, `deleteUser`, `getCurrentUser`; `createEditorAuth`, `EditorAuth`, `editorAuthPath`; the hash lines `editors` and `visitors` | `TeamRole`, `TeamMember`, `TeamMemberSummary`, `TeamMemberName`, `CreateTeamMemberInput`, `UpdateTeamMemberInput`, `TeamListQuery`; `createTeamMember`, `listTeamMembers`, `updateTeamMember`, `deleteTeamMember`, `getCurrentTeamMember`; `createTeamAuth`, `TeamAuth`, `teamAuthPath`; `team` and `users` | 6 (done) |
    | the SDK's `userReference` (a team member's column) | `teamMemberReference` | 6 (done) |
    | `shade/features/visitors/` (`server/visitors.ts`, `visitors.sql.ts`, `groups.ts`, `shared/visitors.ts`, `shared/groups.ts`, `admin/pages/visitors.vue`, `VisitorGroupsModal.vue`), `kernel/plugins/visitor-groups.ts`, `controllers/visitors.ts` | `shade/features/users/` (`users.ts`, `users.sql.ts`, `roles.ts`, `shared/users.ts`, `shared/roles.ts`, `admin/pages/users.vue`, `UserRolesModal.vue`), `kernel/plugins/user-roles.ts`, `controllers/users.ts` | 7 (done) |
    | the tables `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications`, `visitor_memberships`; columns `visitor_id`, `group_name`, `given_by_user`, `given_by_visitor` | `users`, `user_sessions`, `user_accounts`, `user_verifications`, `user_memberships`; `user_id`, `role`, `given_by_team_member`, `given_by_user` | 7 (done) |
    | actions and audit actions `visitors.groups`, `visitors.*`; audit target `visitor` | `users.roles`, `users.*`; `user` | 7 (done) |
    | the admin API `/api/visitors/…` (`/groups`, `/:id/groups`, `/:id/groups/:membership`) and the admin's `/visitors` screen | `/api/users/…` (`/roles`, `/:id/roles`, `/:id/roles/:membership`) and `/users` | 7 (done) |
    | the manifest part `visitorGroups` (`{ <group>: { abilities, includes, scope, assigns } }`); `shares.visitorGroups` | `users` (`{ roles: { <role>: { default, can, includes, scope, canGive } }, profile }`; `default` and `profile` refused at load until built); `shares.userRoles` | 7 (done) |
    | route auth `'visitor'`, `{ visitor: ability }`; a rate limit's `key: 'visitor'`; `request.visitor` with `groups` | `'user'`, `{ user: ability }`; `key: 'user'`; `request.user` with `roles` | 7 (done) |
    | `PluginVisitor`, `PluginVisitorGroup`, `PluginVisitorGroupDefinition`, `PluginVisitorGroups`; `assignVisitorGroup`, `visitorReference`, `visitorRouteContext` | `PluginUser`, `PluginUserRole`, `PluginUserRoleDefinition`, `PluginUserRoles` (and new `PluginUsers`, `PluginUserProfile`); `assignUserRole`, `userReference`, `userRouteContext` | 7 (done) |
    | `visitorGroupsFor`, `assignVisitorGroupAs`, `giveVisitorGroup`, `takeVisitorGroup`, `listVisitorGroupOptions`, `listVisitorMemberships`, `bindRequestVisitor`, `requestVisitorOf`, `resolveVisitorSession`, `confirmVisitorAddress`, `createVisitorAuth`, `listVisitors` and the other `*Visitor*` services | `userRolesFor`, `assignUserRoleAs`, `giveUserRole`, `takeUserRole`, `listUserRoleOptions`, `listUserMemberships`, `bindRequestUser`, `requestUserOf`, `resolveUserSession`, `confirmUserAddress`, `createUserAuth`, `listUsers`, `*User*` | 7 (done) |
    | the capability setting `visitor-accounts`; privacy kinds `visitor-account`, `visitor-groups`; the alert rule `visitor-groups`; the retention key `expired-visitor-sessions`; the OpenAPI scheme `visitorSession` | `user-accounts`; `user-account`, `user-roles`; `user-roles`; `expired-user-sessions`; `userSession` | 7 (done) |
    | the tables `uploaded_plugins` and `plugin_uploads` (`uploadedPlugins`, `pluginUploads`), with their keys; `uploads.sql.ts` | `untrusted_plugins` and `untrusted_plugin_settings` (`untrustedPlugins`, `untrustedPluginSettings`); `untrusted.sql.ts` (migration 0016) | 5 (done) |
    | a token's `scope`: the column `api_tokens.scope` and its type `api_token_scope`; `ApiTokenScope`, `apiTokenScopeEnum`; the input's and `ApiToken`'s `scope`; the tokens' audit meta `scope`; the admin's "Scope" (NL "Bereik") | `kind` and `api_token_kind` (migration 0017); `ApiTokenKind`, `apiTokenKindEnum`; `kind`; `kind`; "Kind" (NL "Soort") | 8 (done) |
    | the actions `deploy.read`, `deploy.trigger`, `deploy.request`, `deploy.report` (and stored in custom roles, the audit log and refusals) | `rebuild.read`, `rebuild.trigger`, `rebuild.request`, `build.report` (migration 0018) | 9 (done) |
    | the port `deploy` (`DeployTrigger`, `createDeployTrigger`, `ctx.deploy`, `publishing/server/deploy.ts`); `DEPLOY_DEBOUNCE_MS`, `DEPLOY_MAX_WAIT_MS` | `rebuild` (`RebuildTrigger`, `createRebuildTrigger`, `ctx.rebuild`, `rebuild-trigger.ts`); `REBUILD_DEBOUNCE_MS`, `REBUILD_MAX_WAIT_MS` | 9 (done) |
    | a frontend's `deployWebhookUrl`, `deploy_webhook_url`, `last_deploy_*`, `lastDeploy`; the admin's "Deploy webhook" | `buildHookUrl`, `build_hook_url`, `last_rebuild_*` (migration 0018), `lastRebuild`; "Build hook" (NL "Build-hook") | 9 (done) |
    | the website plugin's deploys: `website_deploys`, `websiteDeploys`, `website.deploys.read`, `website.deploys.trigger`, `/api/plugins/website/deploys` and `…/deploys/report`, the Deploys screen, "Deploy now" | its builds (Dimitri, 24 October 2026): `website_builds` (the plugin's migration 0001), `websiteBuilds`, `website.builds.read`, `website.builds.trigger`, `/api/plugins/website/builds` and `…/builds/report`, the Builds screen (NL Builds), "Rebuild now" | 9 (done) |
    | the website plugin's `deployWebhookUrl` | `buildHookUrl` | 9 (done) |
    | the action `site.read` (stored in custom roles and refusals) | `content.read` (migration 0019) | 10 (done) |
    | `PUBLIC_URL`; the service context's `publicUrl` | `SHADE_API_URL` and `SHADE_ADMIN_URL`; `apiUrl` and `adminUrl` | 10 (done) |
    | the port `storage` (`ctx.storage`), `StorageDriver`, `createLocalStorage`, `createS3Storage`, `media/server/storage/` | `files` (`ctx.files`), `FilesDriver`, `createLocalFiles`, `createS3Files`, `media/server/files/` | 11 (done) |
    | `WorkerChecks`, `WorkerCheckResult`, `createWorkerChecks({ workerUrl, maxWorkers })`, `accessibility-worker.ts` | `ThreadChecks`, `ThreadCheckResult`, `createThreadChecks({ threadUrl, maxThreads })`, `accessibility-thread.ts` | 11 (done) |
    | the content API's shapes `PublicPage`, `PublicPageSummary`, `PublicSiteData`, `PublicMedia`, `PublicEntry`, `PublicAddress`, `PublicLanguages`, `PublicSettings`, `PublicSeo`, `PublicForm`, `PublicFormField`, `PublicBlockType`, `PublicConsentCategory`, `PublicEntryListQuery`, `PublicEntryListOptions` | `Published*` | 10 (done) |
    | `asPlugin` | `forPlugin`: runs plugin code for whoever caused the event, with their rights | 12 (done) |
    | `asPluginItself` | `asPlugin`: acts as the plugin's own actor | 12 (done) |
    | `features/services` (`registerService`, `serviceStatus`, `readyServices`, `listServices`, `ServiceDefinition`, `ServiceStatus`; `readServiceSettings`, `readServiceSecrets`, `writeServiceSettings`) | `features/capabilities`, the capability registry (`registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`) | 13 (done) |
    | the table `service_settings` (`serviceSettings`, `services.sql.ts`), with its keys | `capability_settings` (`capabilitySettings`, `capabilities.sql.ts`; migration 0020) | 13 (done) |
    | `features/references` (`registerMediaUsers`, `findMediaUsers`, `registerContentCheck`, `hasContent`, `MediaUser` keep their names; `referenceSources`), `references.ts`, `test/features/references/` | `features/usage` (`usage.ts`, `usageSources`; `test/features/usage/`) | 15 (done) |
    | `features/capabilities` (`capabilities.sql.ts`; `registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`, `StoredCapabilitySettings`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`; `neededBy`'s `capabilities`; the constant `CAPABILITY` in email, payments and users) | `features/providers` (`providers.sql.ts`; `registerProviderSetup`, `providerStatus`, `readyProviders`, `listProviders`, `ProviderSetup`, `ProviderStatus`, `StoredProviderSettings`; `readProviderSettings`, `readProviderSecrets`, `writeProviderSettings`; `providers`; `PROVIDER`) | 15 (done) |
    | the table `capability_settings` (`capabilitySettings`), with its keys; the audit target type `service` of a settings change (`settings.update`) | `provider_settings` (`providerSettings`; migration 0031); `provider` | 15 (done) |
    | `features/publishing/server/preview.ts` (`signPreviewToken`, `verifyPreviewToken`, `createPreviewToken`, `readPreviewToken`, `createPreviewTokens`, `PUBLISHED_ONLY`), `test/features/publishing/server/preview.test.ts` | `features/preview/server/preview.ts` behind `features/preview/server/index.ts` (same names; the preview part is the content layer, below publishing, so the layer map only changes its role) | 15 (done) |
    | the kernel's `setPluginServices`, `isServiceNeeded`; `servicesOfCapabilities`, `CAPABILITY_SERVICE`; `PluginInfo.missingServices` | `setPluginCapabilityNeeds`, `isCapabilityNeeded`; `settingsOfCapabilities`, `CAPABILITY_SETTINGS`; `missingCapabilities` | 13 (done) |

    Naming pull request 4 renamed only names nothing stores or signs. Left for building the capabilities declaration
    ([0008](0008-one-capabilities-declaration.md)), because they are signed or stored: the `capabilities` declaration
    and its capability names; the signed `abilities` of a server package and its kinds (`jobs`, `outsideSources`,
    `visitorRoutes`…); a sandbox package's `capabilities` values (`content:read`, `email:send`, `network:request`); the
    package `format` values and every field inside a `.shade-plugin.json`; the manifest's `services` key (removing it
    changes behaviour, with capability settings). Building the declaration (done) added the manifest's and the
    packages' `capabilities`, a server package's signed `uses` and `bundled`, and removed the manifest's `services` key;
    it reads what is stored as it is: a server package's signed `abilities` and their kinds, and a sandbox package's
    `capabilities` values, each as the capabilities they became (`capabilitiesFromAbilities`,
    `capabilitiesFromLegacyFile`); the refinement review of the plugin system (4 November 2026) removed that reading, and
    a package without its signed `capabilities`, `uses` and `adminPlaces` is refused. (`greeter-signed.shade-plugin.json` was re-signed with a new test
    key on 21 October 2026, so its code calls `shade.kv`.) Left for naming pull request 5 (the plugin host tables): `uploaded_plugins`,
    `uploaded_plugin_data` and `plugin_uploads`, with their Drizzle names (`uploadedPlugins`, `uploadedPluginData`,
    `pluginUploads`) and `uploads.sql.ts`; `uploaded_plugin_data` moved into `plugin_kv` with the kv pull request (22
    October 2026) and is gone, and naming pull request 5 (24 October 2026) renamed the other two to `untrusted_plugins`
    and `untrusted_plugin_settings`, in `untrusted.sql.ts`. Kept as they are: the
    admin API's `/api/plugins/uploads` (its name is a reserved plugin name, `RESERVED_NAMES`, so renaming it changes
    which names a plugin may take), the audit action `plugins.uploads` (stored), the `PluginPackage*` names of server
    packages, and `signPluginFile`, which signs both kinds of package.

    Kept by naming pull requests 6 and 7, because they name the visitor API, not users, or are signed: the visitor
    API's paths `/api/v1/visitor/*` ([0011](0011-visitors-routes-and-groups.md) says so), `routes/visitor.ts`,
    `callVisitorRoute` and `SHADE_VISITOR_URL`; the users' cookie `shade_visitor.*` and the label their signing key is
    derived with (renaming it would change the key); the rate limits' names `visitor.auth.*` and `visitor.account.*`; the
    content API's `visitorAccounts` in the site's data and the render context's `visitor` (both read by frontends,
    [0017](0017-frontends-and-the-rendering-core.md)); the signed abilities kinds `visitorRoutes`, `visitorTables`,
    `visitorGroups` and `sharedVisitorGroups`, read through `capabilitiesFromAbilities` (both gone since 4 November 2026); the migration
    `0007_visitors_memberships` (applied migrations keep their tags); the summaries of audit entries written before the
    rename; and the admin's `UserMenu.vue` (the signed-in account's menu). The
    e2e's `dev-probe` server packages were made again with a new key (`PACKAGE_TEST_KEY`, approved by Dimitri) since
    their migrations named the team's table; they stay packages as built before the declaration.

    The user API pull request (Dimitri, 22 October 2026) then renamed what named the visitor API: `/api/v1/user/*`,
    `routes/user.ts`, `callUserRoute` (`@shadestack/client/user`), `SHADE_USER_URL` and the frontends' `USER_API_URL`,
    the cookie `shade_user.*` and its key's label `shade:user-auth:`, and the rate limits `user.auth.*` and
    `user.account.*`. The e2e's `dev-probe` packages were made again with a new key (`PACKAGE_TEST_KEY`, approved by
    Dimitri), since their admin page calls the probe's route by its path. What means anyone on the site keeps
    "visitor": the content API's `visitorAccounts` and the render context's `visitor` (the signed abilities kinds kept it
    too, until they went on 4 November 2026).

    Naming pull request 15 (features named for what they hold, 6 November 2026) renamed `features/references` to
    `features/usage`, `features/capabilities` to `features/providers` and gave `features/preview` the signing of preview
    tokens (`server/`, behind `server/index.ts`; the token's format is unchanged). Stored: migration 0031 renamed the table
    `capability_settings` to `provider_settings` and the audit target type `service` of a settings change
    (`settings.update`) to `provider`. What is stored keeps its old name: the settings rows (`email`, `payments`,
    `user-accounts`, `alerts`, `retention`, `alerts-checked`; they name the providers, not the registry), the action
    `settings.update`, the applied migration `0020_capabilities_settings_renamed` (applied migrations keep their tags),
    and the summaries of earlier audit entries. Kept because they are the plugin capability model, a different thing:
    `kernel/plugins/capabilities/`, `CAPABILITY_SETTINGS`, `settingsOfCapabilities`, `setPluginCapabilityNeeds`,
    `isCapabilityNeeded`, `PluginInfo.missingCapabilities`, the admin text `pluginManager.capabilitySettings.*` (a
    plugin's capability linking to the screen that sets it up) and the table `plugin_capabilities`. Plugins: the reserved
    plugin name `capability` (the first word of the old table) became `provider`.

    The two `asPlugin` names swapped in one pull request (12). New kernel parts get their names from the start: `Scheduler`
    (`kernel/schedules/scheduler.ts`), `ProcessSupervisor` (`kernel/processes/supervisor.ts`) and `QueueConsumer`
    (`kernel/queue/consumer.ts`) ([0010](0010-services-shade-gives-plugins.md) point 16).

    SDK names change directly in `contract.json` with a release note, without deprecations, since 0.1.0 is not released
    ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Database renames are hand-written custom migrations
    under the nothing-is-live exception ([0002](0002-an-instance-anywhere-docker-runs.md) point 6), and the action names
    stored in custom roles are migrated with a test. Test names change with the code they test; until then the records
    quote them as they are.

## Rejected alternatives
- **Go or Rust** (old 0001, old 0007). The gain was ~50–60 MB RSS per instance. Visitors rarely reach the backend: it
  serves a few team members, one site build per publish, previews and MCP calls, plus visitor routes (forms, checkout)
  that are a small fraction of page views. The database and payment providers dominate latency. The cost was two
  toolchains, a TS → JSON Schema → Go pipeline, and validation re-implemented by hand. The owner must be able to
  maintain it.
- **Nine packages by layer** (old 0009). Four of them under 350 lines; none of the compared projects split one server by
  layer.
- **The API inside Nuxt / Nitro** (old 0010, old 0033). Two kinds of server code, one inside the other; Nuxt upgrades
  touched the backend; 7 MB more idle and 12 MB more under load (old 0010's measurement).
- **Core features shaped as plugins, with routes in the feature folders** (old 0031 point 3, dropped by old 0033).
  Routes live in `apps/api` as controllers; services stay in the features.
- **A separate MCP server** (old 0031 point 6). It would need its own database connection, auth and plugin loader.
- **Aliases for old API paths** (old 0039's amendment). Nothing was live; one set of paths is simpler for proxies.
- **Rules only in the docs** (old 0048). Every shortcut looked small; only a failing test stopped them.
- **Keeping `PUBLIC_URL`** (old 0049 point 4 kept the address variables' names). It named one address for two things,
  the admin and the API; nothing is live, so the rename breaks no deployment.
- **The admin on any domain**: the session cookie (SameSite=Lax) and passkeys need one site; subdomains of one domain
  are enough.
- **Renaming with deprecations and aliases**: nothing is released or live; aliases would keep two names for every
  concept in the code.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An import against the layers, past a front door, or into a cycle | The architecture test, with canaries proving each check fails | `test/scripts/architecture/architecture.test.ts`: "adds no import against the layer map, into another part’s internals, or into a cycle", "finds an upward import, a deep import and a runtime cycle, and ignores type-only cycles", "maps every part of the core to a layer" |
| The baseline hiding new violations | The ratchet only shrinks | `architecture.test.ts`: "lists only what still breaks the rules in the baseline", "lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one" |
| A part of core growing a website part again | The test refuses the website's part names and imports of them | `architecture.test.ts`: "has none of the website’s parts and imports none", "finds a website part in core and every import of one (decision 0013)" |
| A route protected only by an exception list, or not at all | Middleware per route group; every route checked against every actor | `apps/api/test/sweep/access.test.ts`: "answers every route as the table says, for every actor" (with `access-table.ts`) |
| The OpenAPI document drifting from the routes | Built from the routes' own schemas; every described route is a served one | `apps/api/test/http/openapi.test.ts`: "describes the public and visitor routes of v1, from the schemas the routes parse with"; `access.test.ts`: "lists every route of the OpenAPI document among the routes it checks (decision 0004)" |
| An old unversioned path still answering | The aliases are gone | `openapi.test.ts`: "answers on /api/v1 and on the old paths" (its name is older than its check, which expects 404 on the old paths) |
| A registration missing, so "who uses this?" answers nothing | The entries part's answers checked once SHADE has loaded | `shade/test/features/usage/server/usage.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| Database code or secrets reaching the browser | Folder rules in lint | `pnpm lint`; no test |
| A rename dropping a custom role's actions or a stored name | Hand-written migrations; stored action names migrated with a test (point 18) | The team and users rename: `shade/test/migrations/rename-migration.test.ts`: "renames the actions in custom roles once each: the team's to team.*, then the users' to users.*, nothing crossing", "keeps the memberships with who gave them: a team member, or a user", "renames the audit log's actions, targets and the meta of roles given, so the alert rules and the audit screen read them", "leaves the tables, keys and indexes the schema names (meta/0011_snapshot.json)"; the other naming PRs to be built with each |

## Consequences
- A feature or field kind is read and changed in one folder; new code fits the map from the start, and a shortcut needs
  a change to the map that someone approves.
- Two dev servers (one command) and a proxy in development.
- Once the baseline is empty, the layers can become workspace packages. `apps/*` and `packages/*` are outside the
  architecture test until core is clean.
- The plugin loader is SHADE's own plumbing to maintain.
- Route tests live with the controllers in `apps/api`; the browser tests run against the API serving the admin, as in
  production (old 0033).
- Deployments set `SHADE_API_URL` (and `SHADE_ADMIN_URL` when the admin has its own subdomain, routed to the same
  containers) instead of `PUBLIC_URL`; `.env.example`, `deploy/compose.yml` and the deployment guide say so.

## Revisit when
- Profiling shows the API process, not the database, limits a real client (and only with a maintainer fluent in the
  other language).
- The admin must run on another registrable domain than the API, or a container role needs a runtime other than Node.
- MCP traffic needs its own process (then a container role of the same image, point 14; old 0031).
- The baseline is empty and the layers can become packages, or the rules outgrow the test (then dependency-cruiser or
  similar, whose baselines work the same way).
- 0.1.0 is released: from then on SDK and database renames follow the deprecation rule of
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md) and [0002](0002-an-instance-anywhere-docker-runs.md).
