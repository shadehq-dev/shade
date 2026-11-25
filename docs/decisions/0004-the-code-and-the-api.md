# 0004 — The code: TypeScript, one core by feature, layers, features as locked boxes, and the API app

**Status: Accepted** (21 October 2026). Built, except a rebuild request when a feature the site uses is switched off
(point 20.5) and counting the errors of a feature's listeners and routes, with a threshold per feature (point
20.6); hosting the admin's static files apart from the API (point 13) is not built either. Consolidates how SHADE's
code is built and laid out: old records 0001 (TypeScript on Node), old 0007 (the Go backend rejected), old 0009 (one
core package by feature), old 0048 (layers, front doors and the architecture test, amended by old 0056), old 0051
(references), old 0052 (its layer lines), old 0033 (the API as its own app, which replaced old 0010 and kept old 0002's
roles), old 0039 (the versioned API), old 0031 (points 3, 5 and 6), old 0049 (points 3 and 4) and old 0059 (point 6),
with the plan of the naming pull requests of 21 October 2026 (point 18). On 13 November 2026 it took in 0029 (point 19)
and 0032 (point 20), which were records of their own.

## Context
The code went through several shapes:
- **The backend's language.** Go or Rust would use less memory per request on small servers (old 0001). In phase 11 the
  backend was ported to Go (`net/http`, pgx, sqlc, goose, JSON Schema exported from the Zod contract), aiming at a
  single static binary. The scaffold was merged as PR #4, auth was implemented in Go, and then the port was reverted as
  a whole (old 0007). The scaffold stays in git history for reference (merge `0d9a00e` and its revert); the Go auth
  implementation was not kept, only its design (point 2).
- **Packages.** Core was nine packages by layer; one feature was spread over many places (media in 15 files across 7
  packages and apps; a field type took about 12 edits in 4 places). Payload, Directus, Strapi and Keystone keep one
  server in one package; separate database packages exist in those projects only to support several databases, and
  their recent restructurings merged packages rather than split them (old 0009). Core became one package by feature.
- **The API's home.** It started inside Nuxt as Nitro routes, became a standalone Hono app with roles (old 0002), moved
  back inside the Nuxt app's server (old 0010), and left again as its own app, laid out like Laravel (old 0033).
- **Structure that holds.** The architecture review of October 2026 measured core's imports: 871 of 1,423 crossed from
  one part to another, 393 into another part's internal files, and one runtime cycle ran through 14 files. Rules in the
  docs alone had not stopped it (old 0048). The layer plan then took the layer lines to zero (old 0051, old 0052).
- **Error messages** (point 19). Services refused with a `ShadeError` carrying an English sentence, and the admin
  looked the sentence up in `errors.nl.json` (236 sentences; a plugin had its own). A sentence with a value in it (a
  name, a number, an address) matched nothing and stayed English, unless the admin had a regular expression for it
  (`MESSAGE_PATTERNS`). The sentences had to be literal calls so `plugin-sdk/tools/texts.ts` could collect them, and
  changing a sentence's wording silently broke its translation until the test ran. Messages with a value are the ones
  an editor most needs to understand ("At least 30 days", "Type "weather" to confirm"), and they were the ones left in
  English (the refinement review's finding API 8, 4 November 2026).
- **Features as locked boxes** (point 20). On 9 November 2026 the baseline still listed 11 imports past a front door.
  The import check covered code, not data: front doors exported their tables, and about 25 service files outside
  their owner read or joined them (most `team_members` and `audit_log`; also `media`).
  Fourteen `*.sql.ts` files pointed a foreign key at another part's table, nearly all at `team_members`. Parts already
  talked through events where no answer was needed (the hooks in each part's `server/hooks.ts`, run after the change
  commits). A plugin's manifest said what it needs (0007, 0008); core's features had no such declaration, and every
  feature was always on. A plugin that keeps failing shows in its health and raises an alert
  ([0010](0010-services-shade-gives-plugins.md) point 23); a core feature that kept failing had nothing like it.

What changed against the old records:
- `@shadecms/shade` is `@shadestack/core` (old 0074), the content API is `/api/v1/content` (old 0039's amendment), the
  website's parts left core (old 0059), and the container roles are in [0002](0002-an-instance-anywhere-docker-runs.md),
  which adds the worker container role.
- The layers are named again (Dimitri, 21 October 2026): the lowest is the **kernel** (was platform), the plugin
  manager and AI sit in **management** (was the capabilities layer), and the foundation is grouped into people, records
  and providers (point 5). The old `features/services` became the capability registry, `features/capabilities`, and
  then the provider registry, `features/providers` (point 18, item 15); the client services it held next
  are programs since 15 November 2026, `shade/features/programs` ([0002](0002-an-instance-anywhere-docker-runs.md) point 14).
- `PUBLIC_URL` is replaced by `SHADE_API_URL` and `SHADE_ADMIN_URL`, and the admin may run on a subdomain of the API's
  domain (points 12 and 13). Old 0049 point 4 kept the address variables' names to spare deployments' settings; nothing
  is live, so that reason no longer holds.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): **kernel** (was
  platform), **manifest parts** with **core parts** and **feature parts** (was "slots" and "kernel parts"), **ports**
  and **drivers**, the **content API** (was "read API"), the **team** (was "editors"), **users** (was "visitor
  accounts"), **container role** in full. The naming pull requests brought them into the code (point 18).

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
     safe in the browser), `server/` (tables as `*.sql.ts`, the service), `admin/` (screens and components), and its
     feature manifest, `feature.ts`, at the root of the folder (point 20.4). Tests are in `shade/test/`, mirroring the
     source. The `site/` parts left core with the site (old 0047);
   - one folder per field kind under `shade/fields/`, holding everything that kind needs; entries look kinds up, never
     switch over them ([0005](0005-collections-fields-languages-and-media.md));
   - the kernel (service context, errors, permissions, database client, the plugin loader, languages, the vault, the
     ports) in `shade/kernel/` (was `shade/platform/`, point 18);
   - one Drizzle config reads every `*.sql.ts`; the migrations folder and its history stay where they are
     (`shade/kernel/db/migrations`). Core's history started again with one baseline, `0000_baseline`, before any
     client ran SHADE (old 0044); from then on migrations only add ([0002](0002-an-instance-anywhere-docker-runs.md)),
     with the renames of point 18 as the one exception while nothing is live.
   Beside it: `apps/api`, `apps/admin`, and the published packages in `packages/` (`tree`, `expressions`, `styles`,
   `interactions`, `a11y`, `render`, `svg`, `client`, `astro`, `next`, `nuxt`, `sveltekit`). `svg` is a package of its
   own without dependencies (`@shadestack/svg`), the SVG upload allow-list, so core's media library needs no node tree
   for it.
4. **Folder rules, checked by lint** (`eslint.config.mjs`, `no-restricted-imports`; old 0009): `shared/` imports nothing
   from `server/` or `admin/`; `admin/` never imports `server/` (no database code or secrets in the browser); a feature
   uses another only through its front door (point 6); core never imports a plugin, and plugins use core only through
   the plugin SDK ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Every package is linted.
5. **Layers** (old 0048). Core's parts sit in six layers, lowest first:
   - **kernel** (was platform): the service context, errors, permissions, the database client and migrations,
     the plugin loader and the manifest's core parts, the vault, and the ports (leases, queue, messages, counters,
     cache, files, rebuild, mail, thread tasks) as interfaces only
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); beside the plugin loader, the parts that run
     background work: `Scheduler`, `ProcessSupervisor` and `QueueConsumer`
     ([0010](0010-services-shade-gives-plugins.md) point 16). Thread tasks (`ThreadTasks`, `ctx.threadTasks`,
     `runThreadTask`; [0010](0010-services-shade-gives-plugins.md) point 26) run trusted plugins' code in a worker
     thread with a budget, made by the API (`apps/api/src/threads/task-threads.ts`); they replaced the thread checks;
   - **foundation**: people (the team, users); records (audit, errors, health, settings, privacy, retention, consent, references,
     media, limits); providers (the provider registry, email, payments, kv, queue, files, notify, realtime,
     webhooks), each behind its capability ([0010](0010-services-shade-gives-plugins.md));
   - **business** (the layer is in the map, with no parts yet; [0055](0055-the-business-layer.md)): facts several product plugins must agree on:
     contacts, money, locations, time rules, holds, tax, numbering, codes and signed links, fiscal records, terms
     acceptance; above foundation and below content;
   - **content**: fields, entries, search, data, preview, paths, presence, trash;
   - **content-delivery**: delivery (the content API, rebuilds, frontends); rendering;
   - **management** (was the capabilities layer): the plugin manager, AI, the dashboard, programs, backups
     and the instance export;
   - **entry**: `exports`, `plugin-sdk` and `sdk`.
   A part may use any part in a lower layer and the parts of its own layer it lists; the kernel uses nothing.
   The layers say where a part's code lives; [0049](0049-what-belongs-in-core.md) point 1's four kinds (the content
   model, the guarantees, the plugin platform, the safe primitives) say why it belongs in core. The two cut across
   each other.
   The provider registry is `features/providers` (point 18). `scripts/architecture/map.ts` is the map: every part, its
   layer, what it may use and what it is for. Payments, calendars and users moved from management to foundation on 24
   October 2026. Changing the map is a change in review, with its reason in the pull request.
6. **Front doors.** A part is entered through `index.ts`, `shared/index.ts` or `server/index.ts`; its other files are
   internal. A front door exports only the part's `referenceable` tables (point 20.2). The kernel's modules are all
   front doors; the entry layer (`exports`, `plugin-sdk`) may reach anywhere, since assembling the packages is its job.
   No runtime cycles apart from those the map lists as intended (`INTENDED_CYCLES`; none at present, since the Astro
   block renderer that rendered nested blocks left core); type-only imports count for direction, not for cycles.
7. **Inverting a dependency** is done one of three ways, the same everywhere (old 0048 point 4):
   - a **registry** in a lower layer that the higher part registers into. "Who uses this?" is answered this way: the
     `references` registry (`features/references`, `usage` from 6 to 15 November 2026; point 18) in foundation holds questions (`findMediaUsers`,
     `hasContent`); entries registers the answers for every collection, plugins' included. A plugin that keeps media
     ids outside its collections' fields answers through its manifest's `mediaUsers` part
     (`shade/features/media/server/manifest.ts`), which feeds the same registry
     ([0005](0005-collections-fields-languages-and-media.md); old 0051). The paths registry, save and publish checks,
     the provider registry and the manifest's feature parts follow the same pattern;
   - an **event** the lower part sends and the higher part listens to;
   - a **port** on the service context: an interface the kernel declares, implemented by a **driver** (today `rebuild`,
     `files`, `mail` and `threadTasks`; `files` was `storage` and `rebuild` was `deploy`, point 18).
   Types the kernel must name are declared by the part that owns them, by module augmentation (each
   feature's part of the plugin manifest, `ShadePlugin`). The manifest is the `definePlugin` object of a plugin's
   `plugin.ts`; its top-level keys are **manifest parts**: **core parts**, which the kernel handles itself
   (`CORE_PARTS`), and **feature parts**, each declared by its feature with how it is checked and registered (its
   `server/manifest.ts`, a `ManifestPart`, registered in `kernel/plugins/manifest-parts.ts`; called "slots" until
   naming pull request 3). The admin's plugin parts are such a feature part too: `admin` left the kernel's parts and is
   the plugin manager's (old 0056 point 3, amending old 0048). A plugin manifest part is not the feature manifest of
   point 20.4.
8. **The architecture test** (`test/scripts/architecture/architecture.test.ts`, part of `pnpm test`) reads every import
   with the TypeScript compiler and fails on an import the map doesn't allow, an import past a front door, an import of
   another part's table (point 20.2), a new runtime cycle, a part missing from the map, code that breaks its feature
   manifest or a feature missing from the switch's list (point 20.4), and any part of core named `pages`, `layout`,
   `theme`, `redirects` or `deploys` or an import of one (old 0059 point 6). Canary cases prove each check can fail.
9. **The baseline ratchet** (`scripts/architecture/baseline.json`) lists what still breaks the rules. It has been empty
   since 11 November 2026: no layer lines, no imports past a front door, no imports of another part's table, no
   cycles. A new violation fails the test; a fixed one still listed fails too, until `pnpm architecture:baseline` takes
   it out. That command only removes entries; `--init` rewrites the layer and cycle sections and is for changes to the
   rules, in review. The door and table sections may never list a line again, not even with `--init` (point 20.1 and
   20.2): the test fails when they do, and the command refuses to run while the code has such a finding.
10. **The API is its own Hono app, `apps/api`, laid out like Laravel** (old 0033):
    ```
    apps/api/src/
      routes/api.ts        the team's API (session): one list of every URL → controller
      routes/content.ts    the content API for frontends' builds and previews (read token)
      routes/data.ts       data tokens' API
      routes/user.ts       the user API: user accounts, payment webhooks, plugins' public and user routes
      routes/mcp.ts        MCP (mcp token)
      routes/web.ts        the admin's files, uploads, icons, security.txt, the OpenAPI document
      http/controllers/    thin handlers: parse input, call a service, return
      http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures, feature switches
      bootstrap/           runtime, plugins, content model; assembles the routes per container role
      console/             commands (create-admin, plugin-keys, sign-plugin, maintenance, restore…)
      redis/, threads/     the drivers behind the kernel's ports that need an outside client or a worker thread
      sandbox/             untrusted plugins in workerd
      config.ts            the environment, checked with Zod
      server.ts            start: migrations, schedules, listen, graceful shutdown
    ```

    The layout is a familiar one for a developer who takes over (Laravel, Directus; [0001](0001-what-shade-is.md) point
    7). `@hono/node-server` on Node; Node's own type stripping for the dev server, esbuild for the bundle. Hono, not
    Nitro: one kind of server code, routes defined in code (plugin routes are added at start, Nitro's are files fixed
    at build time), in-memory tests with `app.request()`, and web-standard requests. SHADE already has its own
    configuration, storage drivers and schedules, which is what Nitro would add. The drivers behind the kernel's ports
    that need an outside client (Redis) live here too
    ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
11. **Middleware belongs to route groups**, as in Laravel's `Route::middleware(...)->group(...)`: a route is protected
    by the group it is in, never by an exception list (`except: [...]`). Public routes get rate limits, idempotency keys
    and webhook signature checks as middleware (old 0002).
12. **`config.ts` is the only place that reads the environment** (old 0049 point 3). `create-admin` reads `DATABASE_URL`
    through it (`readDatabaseUrl`). The sandbox passes the system's own variables (PATH and the like) to workerd; that
    is not configuration. The addresses (Dimitri, 21 October 2026; they replaced `PUBLIC_URL`):
    - `SHADE_API_URL`: where the API answers (payment webhooks, the content API, files, `security.txt`);
    - `SHADE_ADMIN_URL`: where the team opens the admin, and where the links in the team's emails go (resetting a
      password, confirming an address: they open admin screens); defaults to `SHADE_API_URL`, so one address is enough.
      Both without a path.
    A frontend's own `SHADE_API_URL` names the same thing as that frontend reaches it (often an address inside the
    host's network); `SHADE_USER_URL` (where visitors' browsers reach the user API) and `USER_API_URL` (where the
    site's Caddy forwards them) stay the frontend's settings. The site's own address is the Site URL setting
    ([0017](0017-frontends-and-the-rendering-core.md)).

    The names-for-people pull requests (batch AC1, 19 November 2026) then renamed who signs in where. A site sign-in is an
    **account**, no longer a user: table `users` is `accounts` (with `account_logins`, `account_sessions`,
    `account_credentials`, `account_verifications`; `user_memberships` is `account_roles`), the part and folder
    `features/users` is `features/accounts`, the manifest part `users` is `accounts`, `/api/v1/user/*` is
    `/api/v1/account/*`, `auth: 'user'` is `auth: 'account'`, `request.user` is `request.account`, `PluginUser` is
    `PluginAccount`, `userReference` is `accountReference`, `assignUserRole` is `assignAccountRole`, the ability
    `users.roles.give` is `accounts.roles.give`, `@shadestack/client/user` is `@shadestack/client/account`,
    `callUserRoute` is `callAccountRoute`, `SHADE_USER_URL` is `SHADE_ACCOUNT_URL`, `USER_API_URL` is `ACCOUNT_API_URL`,
    the cookie `shade_user.*` is `shade_account.*`, and the admin's Users screen is Accounts. Better Auth's login
    tables are credentials (`auth_accounts` is `team_credentials`, `user_accounts` is `account_credentials`), the team
    auth tables' `user_id` is `member_id`, the team member's own Account page is **My profile** (`/profile`) and
    `/api/account/*` is `/api/me/*`. `custom_roles` is `team_roles`, `release_items` is `release_entries`,
    `publishing/server/schedules.ts` is `scheduled-publications.ts`, appointments' account roles `staff` and `manager`
    are `host` and `booking-manager`, the Settings group People is split into Team and Accounts & contacts (the
    contacts screen is Contacts, at `/contacts`), and the docs folder `users-and-security` is `people-and-security`.
    "Member" is never used bare.

    The structure pull request (batch AC1b, 19 November 2026) then kept the two sides apart. Better Auth's team tables are
    `team_logins`, `team_sessions`, `team_verifications`, `team_two_factors` and `team_passkeys` (were `auth_users`,
    `auth_sessions`, `auth_verifications`, `auth_two_factors` and `auth_passkeys`); the team's own "user" in code is
    "team member" (`useSession().teamMember`, `TeamMemberMenu.vue`, the admin's locals), Better Auth's own `user` apart;
    the account action's state key in a page tree is `account` (was `user`). The team and accounts parts never import each
    other (`SEPARATE_PARTS`; the password hashing is `kernel/passwords.ts`, and the names of the admins who gave an
    account its roles are put in by the API's controller), ids carry their side (`TeamMemberId`, `AccountId`, `GroupId`,
    `OrganisationId` in `kernel/identity/ids.ts`; the accounts' role services take an `AccountId`), and `pnpm lint` runs
    the word check (`scripts/words.mjs`).
13. **The admin is a static single-page app** (`apps/admin`, Nuxt, `nuxt generate`), served by the API with the admin's
    security headers on one address by default. Better Auth and passkeys need the admin and the team's API on one
    origin: the session cookie is httpOnly and SameSite=Lax, and passkeys are bound to `SHADE_ADMIN_URL`'s host. So
    the admin runs on the API's address or on an address of its own, a subdomain of the same domain
    (`admin.example.com` beside `api.example.com`), routed to the same containers: there they serve the admin and the
    team's API, Better Auth answers on that address, the team's changes are taken only from its origin (no CORS), and
    an admin screen opened at the API's address is led there (308, path and query kept;
    `apps/api/src/http/controllers/admin.ts`). Hosting its static files apart from the API (a CDN) is not built: it
    would need CORS with credentials and the API's address in the admin's build. In development the admin's dev server
    forwards `/api` and `/uploads` to the API, and `pnpm dev` starts both. The name `apps/admin` stays (old 0031 point
    5); "Studio" may be used as wording in the UI.
14. **MCP is a route group of the API** with its own token, actor and rate limit (old 0031 point 6). Its safety comes
    from core's permission checks (deny by default, drafts only, the `ai` role's limits;
    [0006](0006-accounts-roles-and-permissions.md)), not from a process boundary. If AI traffic ever needs isolating, it
    becomes a container role of the same image.
15. **The API is versioned** (old 0039): the content API at `/api/v1/content/…` (with full-text search at
    `GET /api/v1/content/search`, [0005](0005-collections-fields-languages-and-media.md) point 12.5) and the user API at
    `/api/v1/user/…` (was `/api/v1/visitor/…`; users' sign-in is SHADE's own routes there, `session`, `sign-in` …,
    in the document since batch AU1, [0006](0006-accounts-roles-and-permissions.md) point 3). These paths are a promise: a breaking change comes as `/api/v2`, beside v1. The old
    unversioned paths answer 404, without aliases. The admin API (`/api/…` for the admin's screens) is no contract; it
    changes with the admin. The content API was renamed from `/api/v1/public` to `/api/v1/content` because "public"
    also named the container role that serves visitors, while this API needs a token and runs on the `admin` container
    role. The SDK, the site, the frontend packages, the plugins' site parts and the payment webhook all use v1.

    The promise is checked, not left to review (as built, 14 November 2026). `api-contract.json`, at the root of the
    SHADE repository, is a snapshot of what clients of v1 rely on, taken from the OpenAPI document of core's routes
    (point 16; `/api/v1/content`, `/api/v1/user` and `/api/v1/data`): per operation its auth, parameters, request body
    and described answer, as JSON Schema without summaries, descriptions or tags, keys sorted so a diff reads well
    (`apps/api/src/http/api-contract.ts`). `apps/api/test/http/api-contract.test.ts`, in the normal suite, builds
    today's document and fails while it differs from the snapshot:
    - a breaking change fails with a message saying it comes as `/api/v2`. Breaking is: a route or method removed; a
      required request field or parameter added, or an optional one made required; a request field removed or its
      type narrowed (another type, a tighter limit, a pattern or format added, fewer values); a response field
      removed, made optional or its type changed; an enum value removed; auth tightened, or a security scheme removed
      or changed;
    - an additive change fails too, until `pnpm api:contract` writes the snapshot, so every change shows in review.
      A change no rule names is recorded as additive, never passed unseen.

    Before SHADE's first release, as with the SDK's names ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)
    point 6), a breaking change may go into the snapshot deliberately: `pnpm api:contract --breaking "<release note>"`
    keeps the note under SHADE's version in the snapshot, and it goes into the changelog. From the first release (a
    version with a date in the SDK contract's `releases`) the script refuses `--breaking`, and `pnpm release:packages`
    checks that the snapshot matches the routes and compares it with the release tag's (`v<version>`), stopping on
    any breaking change. Plugins' routes are each plugin's own and are not in the snapshot; neither is the admin API
    (`/api/…` without a version), which is internal to the admin.
16. **The OpenAPI 3.1 document** is served at `/api/v1/openapi.json` by every container role, without a token. It is
    built from the routes themselves: each described route carries `doc({ summary, query, body })` with the Zod schemas
    its controller parses with, turned into JSON Schema by Zod (`z.toJSONSchema`). A `RouteGroup` records its described
    routes when given the `document` option (`apps/api/src/http/router.ts`), and `apps/api/src/http/openapi.ts` builds
    the document. No dependency, and a route cannot drift from its description. The public and user routes of enabled
    trusted plugins are in it (old 0053); untrusted plugins' routes stay out. Responses are described in words until
    their types become Zod schemas.

    With a token the content API takes (on the `public` container role a read token only), the document also gives
    the answers of the collection reads (`/api/v1/content/collections/{slug}` and `/{slug}/{idOrSlug}`, KA17): the
    published entry of each collection with a public API that token may read, from the schema its data is checked
    with (`publishedDataSchema`: only `publicApi.fields`; a relation an id or, with `depth`, the related entry, null
    when not published), told apart by `collection`, answered `private, no-store`; an invalid token is 401. Without a
    token the document stays as it was and shows no instance's content model: the field names of an instance's
    collections are shown only to a token that may read them. A frontend's types are
    written from it by `shade-types`, the command of `@shadestack/client` (`--url`, `--token` or `SHADE_API_URL` and
    `SHADE_TOKEN`), as `ShadeCollections` for `createShadeClient<ShadeCollections>(…)`; no new dependency, and no
    `shade types` command in the container, since a frontend's developer seldom has a shell on the instance. The
    contract snapshot (point 15) holds core's collections only, and core has none built in, so it does not change.
17. **The architecture rules** (`AGENTS.md`), unchanged: thin routes; every service takes a `ServiceContext` and checks
    permission first; input validated with Zod; writes in one transaction with an audit entry; errors as `ShadeError`
    codes; deny by default.
18. **The naming pull requests.** The names of 21 October 2026 (the glossary, shade-docs
    `content/1.start/3.glossary.md`) reached the code in small pull requests, in this order, each leaving typecheck and
    tests green and each with its docs PR:
    1. the records and the glossary;
    2. platform → kernel (`shade/platform/` → `shade/kernel/`), and the layer map (point 5);
    3. manifest parts: slots → feature parts, kernel parts → core parts (the code names in the table below), `jobs` →
       `schedules`, `contentSecurity` → `allowedSources`;
    4. capabilities and trust: trusted and untrusted, sandbox and server packages, the sandbox bridge's `storage.*` →
       `kv.*` (done: the names nothing stores or signs); the `capabilities` declaration's names and the manifest's
       `services` key gone came with building the declaration ([0008](0008-one-capabilities-declaration.md)), since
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
    15. features named for what they hold (done: `features/references` → `features/usage`, `features/capabilities` →
        `features/providers` with the table `provider_settings` (migration 0031), and preview signs its own tokens in
        `features/preview/server`).

    The code names, settled with Dimitri on 21 October 2026:

    | Before | Now | Pull request |
    | --- | --- | --- |
    | `shade/platform/` | `shade/kernel/` | 2 (done) |
    | `KERNEL_PARTS` | `CORE_PARTS` | 3 (done) |
    | `PluginSlot` | `ManifestPart` | 3 (done) |
    | `plugin-slot.ts` (in each feature) | `manifest.ts` | 3 (done) |
    | `platform/plugins/slots.ts` | `kernel/plugins/manifest-parts.ts` | 3 (done) |
    | `shade/exports/plugin-slots.ts` | `shade/exports/manifest-parts.ts` | 3 (done) |
    | the sandbox bridge's `storage.*` (and the `shade` module's `storage`) | `kv.*` (`kv`) | 4 (done) |
    | `features/plugin-manager/shared/uploads.ts`, `server/uploads.ts`, `controllers/uploaded-plugins.ts`, `PluginUploadPanel.vue`, e2e `plugins-uploaded.spec.ts` | `untrusted.ts`, `untrusted.ts`, `untrusted-plugins.ts`, `PluginUntrustedPanel.vue`, `plugins-untrusted.spec.ts` | 4 (done) |
    | `setUploadedPlugins`, `isUploadedPlugin`, `UPLOADED_CORE_PARTS`, a feature part's `uploaded` | `setUntrustedPlugins`, `isUntrustedPlugin`, `UNTRUSTED_CORE_PARTS`, `untrusted` (the last two gone with batch B4a of [0049](0049-what-belongs-in-core.md): `UNTRUSTED_OPEN_PARTS` and `untrustedPartProblems`) | 4 (done) |
    | a capability definition's `allowedFor` and `trustProblems` | `untrusted` | B4a of [0049](0049-what-belongs-in-core.md) (done) |
    | `uploadedPluginOf`, `stopUploadedPlugin`, `removeUploadedPlugin`, `reloadUploadedPlugins` and the other `*Uploaded*` services; `UploadedPluginInfo` and `PluginInfo.uploaded` | `untrustedPluginOf`, `stopUntrustedPlugin`, `removeUntrustedPlugin`, `reloadUntrustedPlugins`, `*Untrusted*`; `UntrustedPluginInfo`, `PluginInfo.untrusted` | 4 (done) |
    | `PluginFile` (format 1), `checkPluginFile`, `installPluginFile`, `UploadCapability` and the other `Upload*` schemas | `SandboxPackageFile`, `checkSandboxPackage`, `installSandboxPackage`, `SandboxCapability`, `Sandbox*` | 4 (done) |
    | `getUploadSettings`, `UploadSettings` and its `allowUploads`; the server package install's `acceptFullAccess` | `getUntrustedPluginSettings`, `UntrustedPluginSettings`, `allowUntrusted`; `acceptTrusted` | 4 (done) |
    | `shade/features/accounts/` (the team), `server/users.ts`, `users.sql.ts`, `admin/pages/users.vue`, `UserFormModal.vue`, `UserPasswordModal.vue`; `apps/api/src/http/controllers/users.ts`; e2e `users.spec.ts`, `users-account.spec.ts` | `shade/features/team/`, `server/team.ts`, `team.sql.ts`, `admin/pages/team.vue`, `TeamMemberFormModal.vue`, `TeamMemberPasswordModal.vue`; `controllers/team.ts`; `team.spec.ts`, `team-account.spec.ts` | 6 (done) |
    | the team's table `users` (`users` in Drizzle; its constraints and every foreign key to it) | `team_members` (`teamMembers`); `auth_*` keep their `user_id` columns (Better Auth's `userId`) | 6 (done) |
    | the team's actions and audit actions `users.*` (`users.read`, `users.manage`, `users.login`…); audit target `user` | `team.*`; `team-member` | 6 (done) |
    | the admin API `/api/users/…` and the admin's `/users` screen (Users, NL Gebruikers) | `/api/team/…` and `/team` (Team, NL Team) | 6 (done) |
    | `UserRole`, `User`, `UserSummary`, `UserName`, `CreateUserInput`, `UpdateUserInput`, `UserListQuery`; `createUser`, `listUsers`, `updateUser`, `deleteUser`, `getCurrentUser`; `createEditorAuth`, `EditorAuth`, `editorAuthPath`; the hash lines `editors` and `visitors` | `TeamRole`, `TeamMember`, `TeamMemberSummary`, `TeamMemberName`, `CreateTeamMemberInput`, `UpdateTeamMemberInput`, `TeamListQuery`; `createTeamMember`, `listTeamMembers`, `updateTeamMember`, `deleteTeamMember`, `getCurrentTeamMember`; `createTeamAuth`, `TeamAuth`, `teamAuthPath`; `team` and `users` | 6 (done) |
    | the SDK's `userReference` (a team member's column) | `teamMemberReference` | 6 (done) |
    | `shade/features/visitors/` (`server/visitors.ts`, `visitors.sql.ts`, `groups.ts`, `shared/visitors.ts`, `shared/groups.ts`, `admin/pages/visitors.vue`, `VisitorGroupsModal.vue`), `kernel/plugins/visitor-groups.ts`, `controllers/visitors.ts` | `shade/features/accounts/` (`users.ts`, `users.sql.ts`, `roles.ts`, `shared/users.ts`, `shared/roles.ts`, `admin/pages/users.vue`, `UserRolesModal.vue`), `kernel/plugins/user-roles.ts`, `controllers/users.ts` | 7 (done) |
    | the tables `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications`, `visitor_memberships`; columns `visitor_id`, `group_name`, `given_by_user`, `given_by_visitor` | `users`, `user_sessions`, `user_accounts`, `user_verifications`, `user_memberships`; `user_id`, `role`, `given_by_team_member`, `given_by_user` | 7 (done) |
    | actions and audit actions `visitors.groups`, `visitors.*`; audit target `visitor` | `users.roles`, `users.*`; `user` | 7 (done) |
    | the admin API `/api/visitors/…` (`/groups`, `/:id/groups`, `/:id/groups/:membership`) and the admin's `/visitors` screen | `/api/users/…` (`/roles`, `/:id/roles`, `/:id/roles/:membership`) and `/users` | 7 (done) |
    | the manifest part `visitorGroups` (`{ <group>: { abilities, includes, scope, assigns } }`); `shares.visitorGroups` | `users` (`{ roles: { <role>: { default, can, includes, scope } }, profile }`; `default` and `profile` refused at load until built); `shares.userRoles` | 7 (done) |
    | route auth `'visitor'`, `{ visitor: ability }`; a rate limit's `key: 'visitor'`; `request.visitor` with `groups` | `'user'`, `{ user: ability }`; `key: 'user'`; `request.user` with `roles` | 7 (done) |
    | `PluginVisitor`, `PluginVisitorGroup`, `PluginVisitorGroupDefinition`, `PluginVisitorGroups`; `assignVisitorGroup`, `visitorReference`, `visitorRouteContext` | `PluginUser`, `PluginUserRole`, `PluginUserRoleDefinition`, `PluginUserRoles` (and new `PluginUsers`, `PluginUserProfile`); `assignUserRole`, `userReference`, `userRouteContext` | 7 (done) |
    | `visitorGroupsFor`, `assignVisitorGroupAs`, `giveVisitorGroup`, `takeVisitorGroup`, `listVisitorGroupOptions`, `listVisitorMemberships`, `bindRequestVisitor`, `requestVisitorOf`, `resolveVisitorSession`, `confirmVisitorAddress`, `createVisitorAuth`, `listVisitors` and the other `*Visitor*` services | `userRolesFor`, `assignUserRoleAs`, `giveUserRole`, `takeUserRole`, `listUserRoleOptions`, `listUserMemberships`, `bindRequestUser`, `requestUserOf`, `resolveUserSession`, `confirmUserAddress`, `createUserAuth`, `listUsers`, `*User*` | 7 (done) |
    | the capability setting `visitor-accounts`; privacy kinds `visitor-account`, `visitor-groups`; the alert rule `visitor-groups`; the retention key `expired-visitor-sessions`; the OpenAPI scheme `visitorSession` | `user-accounts`; `user-account`, `user-roles`; `user-roles`; `expired-user-sessions`; `userSession` | 7 (done) |
    | the tables `uploaded_plugins` and `plugin_uploads` (`uploadedPlugins`, `pluginUploads`), with their keys; `uploads.sql.ts` | `untrusted_plugins` and `untrusted_plugin_settings` (`untrustedPlugins`, `untrustedPluginSettings`); `untrusted.sql.ts` (migration 0016) | 5 (done) |
    | a token's `scope`: the column `api_tokens.scope` and its type `api_token_scope`; `ApiTokenScope`, `apiTokenScopeEnum`; the input's and `ApiToken`'s `scope`; the tokens' audit meta `scope`; the admin's "Scope" (NL "Bereik") | `kind` and `api_token_kind` (migration 0017); `ApiTokenKind`, `apiTokenKindEnum`; `kind`; `kind`; "Kind" (NL "Soort") | 8 (done) |
    | the actions `deploy.read`, `deploy.trigger`, `deploy.request`, `deploy.report` (and stored in custom roles, the audit log and refusals) | `rebuild.read`, `rebuild.trigger`, `rebuild.request`, `build.report` (migration 0018) | 9 (done) |
    | the port `deploy` (`DeployTrigger`, `createDeployTrigger`, `ctx.deploy`, `publishing/server/deploy.ts`); `DEPLOY_DEBOUNCE_MS`, `DEPLOY_MAX_WAIT_MS` | `rebuild` (`RebuildTrigger`, `createRebuildTrigger`, `ctx.rebuild`, `rebuild-trigger.ts`); `REBUILD_DEBOUNCE_MS`, `REBUILD_MAX_WAIT_MS` | 9 (done) |
    | a frontend's `deployWebhookUrl`, `deploy_webhook_url`, `last_deploy_*`, `lastDeploy`; the admin's "Deploy webhook" | `buildHookUrl`, `build_hook_url`, `last_rebuild_*` (migration 0018), `lastRebuild`; "Build hook" (NL "Build-hook") | 9 (done) |
    | the website plugin's deploys: `website_deploys`, `websiteDeploys`, `website.deploys.read`, `website.deploys.trigger`, `/api/plugins/website/deploys` and `…/deploys/report`, the Deploys screen, "Deploy now" | its builds: `website_builds` (the plugin's migration 0001), `websiteBuilds`, `website.builds.read`, `website.builds.trigger`, `/api/plugins/website/builds` and `…/builds/report`, the Builds screen (NL Builds), "Rebuild now" | 9 (done) |
    | the website plugin's `deployWebhookUrl` | `buildHookUrl` | 9 (done) |
    | the action `site.read` (stored in custom roles and refusals) | `content.read` (migration 0019) | 10 (done) |
    | `PUBLIC_URL`; the service context's `publicUrl` | `SHADE_API_URL` and `SHADE_ADMIN_URL`; `apiUrl` and `adminUrl` | 10 (done) |
    | the port `storage` (`ctx.storage`), `StorageDriver`, `createLocalStorage`, `createS3Storage`, `media/server/storage/` | `files` (`ctx.files`), `FilesDriver`, `createLocalFiles`, `createS3Files`, `media/server/files/` | 11 (done) |
    | `WorkerChecks`, `WorkerCheckResult`, `createWorkerChecks({ workerUrl, maxWorkers })`, `accessibility-worker.ts` | `ThreadChecks`, `ThreadCheckResult`, `createThreadChecks({ threadUrl, maxThreads })`, `accessibility-thread.ts` (since replaced by thread tasks, point 5) | 11 (done) |
    | the content API's shapes `PublicPage`, `PublicPageSummary`, `PublicSiteData`, `PublicMedia`, `PublicEntry`, `PublicAddress`, `PublicLanguages`, `PublicSettings`, `PublicSeo`, `PublicForm`, `PublicFormField`, `PublicBlockType`, `PublicConsentCategory`, `PublicEntryListQuery`, `PublicEntryListOptions` | `Published*` | 10 (done) |
    | `asPlugin` | `forPlugin`: runs plugin code for whoever caused the event, with their rights | 12 (done) |
    | `asPluginItself` | `asPlugin`: acts as the plugin's own actor | 12 (done) |
    | `features/services` (`registerService`, `serviceStatus`, `readyServices`, `listServices`, `ServiceDefinition`, `ServiceStatus`; `readServiceSettings`, `readServiceSecrets`, `writeServiceSettings`) | `features/capabilities`, the capability registry (`registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`) | 13 (done) |
    | the table `service_settings` (`serviceSettings`, `services.sql.ts`), with its keys | `capability_settings` (`capabilitySettings`, `capabilities.sql.ts`; migration 0020) | 13 (done) |
    | `features/references` (`registerMediaUsers`, `findMediaUsers`, `registerContentCheck`, `hasContent`, `MediaUser` keep their names; `referenceSources`), `references.ts`, `test/features/references/` | `features/usage` (`usage.ts`, `usageSources`; `test/features/usage/`) | 15 (done) |
    | `features/capabilities` (`capabilities.sql.ts`; `registerCapabilitySetup`, `capabilityStatus`, `readyCapabilities`, `listCapabilities`, `CapabilitySetup`, `CapabilityStatus`, `StoredCapabilitySettings`; `readCapabilitySettings`, `readCapabilitySecrets`, `writeCapabilitySettings`; `neededBy`'s `capabilities`; the constant `CAPABILITY` in email, payments and users) | `features/providers` (`providers.sql.ts`; `registerProviderSetup`, `providerStatus`, `readyProviders`, `listProviders`, `ProviderSetup`, `ProviderStatus`, `StoredProviderSettings`; `readProviderSettings`, `readProviderSecrets`, `writeProviderSettings`; `providers`; `PROVIDER`) | 15 (done) |
    | the table `capability_settings` (`capabilitySettings`), with its keys; the audit target type `service` of a settings change (`settings.update`) | `provider_settings` (`providerSettings`; migration 0031); `provider` | 15 (done) |
    | `features/publishing/server/preview.ts` (`signPreviewToken`, `verifyPreviewToken`, `createPreviewToken`, `readPreviewToken`, `createPreviewTokens`, `PUBLISHED_ONLY`), `test/features/publishing/server/preview.test.ts` | `features/preview/server/preview.ts` behind `features/preview/server/index.ts` (same names; the preview part is the content layer, below publishing, so the layer map only changes its role) | 15 (done) |
    | the kernel's `setPluginServices`, `isServiceNeeded`; `servicesOfCapabilities`, `CAPABILITY_SERVICE`; `PluginInfo.missingServices` | `setPluginCapabilityNeeds`, `isCapabilityNeeded`; `settingsOfCapabilities`, `CAPABILITY_SETTINGS` (since folded into each capability definition's `settings`); `missingCapabilities` | 13 (done) |
    | the client services: `features/services`, the capability `services`, `callService`, `ServiceHost` and `ctx.serviceHost`, `serviceActor`, the token kind and role `service`, actions `services.*`, the table `services` (type `service_status`), the Services screen, `SHADE_SERVICES_URL` and `SHADE_SERVICES_TOKEN` | programs: `features/programs`, `programs`, `callProgram`, `ProgramHost` and `ctx.programHost`, `programActor`, `program`, `programs.*`, `programs` (`program_status`, migration 0061), the Programs screen, `SHADE_PROGRAMS_URL` and `SHADE_PROGRAMS_TOKEN` | A5 of the core boundary batches (done, [0049](0049-what-belongs-in-core.md)) |
    | `features/usage` (`usage.ts`, `usageSources`; `test/features/usage/`) | `features/references` (`references.ts`, `referenceSources`; `test/features/references/`; `registerMediaUsers`, `findMediaUsers`, `registerContentCheck`, `hasContent`, `MediaUser` keep their names), so it no longer shares its word with the limits' Usage card | [0049](0049-what-belongs-in-core.md) batch S3 (done) |

    Naming pull request 4 renamed only names nothing stores or signs. Building the capabilities declaration
    ([0008](0008-one-capabilities-declaration.md)) added the manifest's and the packages' `capabilities`, a server
    package's signed `uses` and `bundled`, and removed the manifest's `services` key. A package without its signed
    `capabilities`, `uses` and `adminPlaces` is refused; the signed `abilities` of older server packages, their kinds
    (`jobs`, `outsideSources`, `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`…) and the reading
    of them (`capabilitiesFromAbilities`, `capabilitiesFromLegacyFile`) are gone. (`greeter-signed.shade-plugin.json`
    was re-signed with a new test key, so its code calls `shade.kv`.) `uploaded_plugin_data` moved into `plugin_kv`
    with the kv pull request; naming pull request 5 renamed the other two plugin host tables. The admin API's
    `/api/plugins/uploads` is `/api/plugins/untrusted` since batch K2 (it is a reserved plugin name, `RESERVED_NAMES`,
    so the reserved name changed with it). Kept as they are: the package `format` values and the
    fields inside a `.shade-plugin.json`, the `PluginPackage*` names of server packages, and `signPluginFile`, which
    signs both kinds of package.

    Kept by naming pull requests 6 and 7: the migration `0007_visitors_memberships` (applied migrations keep their
    tags), the summaries of audit entries written before the rename, and the admin's `UserMenu.vue` (the signed-in
    account's menu). The e2e's `dev-probe` server packages were made again with a new key (`PACKAGE_TEST_KEY`), since
    their migrations named the team's table and their admin page calls the probe's route by its path.

    The user API pull request then renamed what named the visitor API: `/api/v1/user/*`, `routes/user.ts`,
    `callUserRoute` (`@shadestack/client/user`), `SHADE_USER_URL` and the frontends' `USER_API_URL` (were
    `/api/v1/visitor/*`, `routes/visitor.ts`, `callVisitorRoute`, `SHADE_VISITOR_URL`, `VISITOR_API_URL`), the cookie
    `shade_user.*` and its key's label `shade:user-auth:` (were `shade_visitor.*` and its label), and the rate limits
    `user.auth.*` and `user.account.*`. What means anyone on the site keeps "visitor": the content API's
    `visitorAccounts`, the render context's `visitor` and the tree's `visitor` bindings
    ([0017](0017-frontends-and-the-rendering-core.md)).

    Naming pull request 15 renamed `features/references` to `features/usage`, `features/capabilities` to
    `features/providers` and gave `features/preview` the signing of preview tokens (`server/`, behind
    `server/index.ts`; the token's format is unchanged). Migration 0031 renamed the table `capability_settings` to
    `provider_settings` and the audit target type `service` of a settings change (`settings.update`) to `provider`. Batch
    S3 of [0049](0049-what-belongs-in-core.md) (15 November 2026) named `features/usage` `features/references` again, so
    it no longer shares its word with the limits' Usage card.
    What is stored keeps its old name: the settings rows (`email`, `payments`, `user-accounts`; they name the providers,
    not the registry; `alerts`, `alerts-checked`, `retention` and `backups` moved to their parts' tables in migration
    0063, [0049](0049-what-belongs-in-core.md) batch S4), the action `settings.update`, the applied migration
    `0020_capabilities_settings_renamed`, and the summaries of earlier audit entries. Kept because they are the plugin
    capability model, a different thing: `kernel/plugins/capabilities/`, a capability definition's `settings`,
    `settingsOfCapabilities`, `setPluginCapabilityNeeds`, `isCapabilityNeeded`, `PluginInfo.missingCapabilities`, the
    admin text `pluginManager.capabilitySettings.*` (a plugin's capability linking to the screen that sets it up) and
    the table `plugin_capabilities`. The reserved plugin name `capability` (the first word of the old table) became
    `provider`.

    New kernel parts get their names from the start: `Scheduler` (`kernel/schedules/scheduler.ts`),
    `ProcessSupervisor` (`kernel/processes/supervisor.ts`) and `QueueConsumer` (`kernel/queue/consumer.ts`)
    ([0010](0010-services-shade-gives-plugins.md) point 16).

    SDK names change directly in `contract.json` with a release note, without deprecations, since 0.1.0 is not released
    ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Until 0.1.0 a database rename is made in place in the
    schema, stored names included, as a plain generated migration with no alias and no test on data
    ([0002](0002-an-instance-anywhere-docker-runs.md) point 6, amended 17 November 2026); the history is squashed into
    one baseline (17 November 2026, and again just before 0.1.0). Batch K0 renamed what earlier batches had kept for
    old data: the audit action `plugins.uploads` → `plugins.untrusted`, `api_tokens.user_id` → `team_member_id`, the
    data migrations' `data_tasks`, `data-tasks.*` and `data-task` → `data_migrations`, `data-migrations.*` and
    `data-migration`, and the role audit meta `manages` → `gives` and `canGive` → `givesRoles`. Test names change with the code they test; until then
    the records quote them as they are.

    Batch FO6a (19 November 2026; decision 0056) renamed notify's channels, freeing the word for the team chats:
    notification methods, no alias. The file `server/channels.ts` → `methods.ts` and `email-channel.ts` → `email-method.ts`,
    `NotifyChannel` → `NotificationMethod`, `registerNotifyChannel` → `registerNotificationMethod`, `notifyChannel` →
    `notificationMethod`, `NotifyChannelChoice` → `NotificationMethodChoice`, `chooseNotifyChannels` →
    `chooseNotificationMethods`, the capability's `notify: { channels }` → `{ methods }`, the table
    `notify_channel_choices` → `notification_method_choices` (column `channel` → `method`) and `notifications.sent_via` →
    `methods` (migration 0027).
    Batch S5 (24 November 2026; the name decided on 19 November) renamed the feature and layer `publishing` to
    `content-delivery`, no alias: the folder `features/publishing/` → `features/content-delivery/` (its tests too), the layer
    in the map, the event `publishing.build.succeeded` → `content-delivery.build.succeeded`, the queue and subscriber
    `publishing.purge` → `content-delivery.purge`, `publishing.rebuild` → `content-delivery.rebuild`, the schedule and
    system action `publishing.build-hooks.sweep` → `content-delivery.build-hooks.sweep`, the breaker owner `publishing`
    → `content-delivery`, the admin texts `publishing.*` → `contentDelivery.*`. No table carried the name.
19. **Error messages by key.** A refusal carries a key the admin translates, beside the English sentence.
    - 19.1. **A `ShadeError` may carry a key and parameters**: `validation({ key: 'retention.atLeastDays', params: {
      days: 30 } }, 'At least 30 days')`. Each helper (`validation`, `forbidden`, `notFound`, `conflict`,
      `unauthorized`, `rateLimited`) takes `{ key, params }` first (`MessageKey`, kernel `errors.ts`), `validation` with
      its issues after the sentence. The English sentence stays: the log, the API's other clients and the OpenAPI
      document keep reading it. The API sends `{ code, message, key?, params? }` (`ApiErrorBody`), and each VALIDATION
      issue (`ValidationIssue`) may carry the same. An issue gives its key right after its message, a zod refinement in
      its params (`params: { key }`), which `fromZodError` carries onto the issue; zod's own checks with a message
      (`.regex`, `z.url`, `z.literal`, `.min`) are refinements so they can. A helper called with nothing (`notFound()`,
      `rateLimited()`) says its own sentence by its `common.errors` key; "Invalid input" is
      `validation(INVALID_INPUT, 'Invalid input', issues)`, and `fromZodError` keys it too.
    - 19.2. **The admin translates by key** when it has the text (`t(key, params)`; `apiErrorMessage`,
      `apiFormErrors`), from the feature's own `admin/locales` or a plugin's texts, and falls back to the sentence
      otherwise. Two stored outcomes with a value (a build hook's and a webhook's redirect) keep their patterns
      (`MESSAGE_PATTERNS`, `apps/admin/app/utils/api-error.ts`): they are stored sentences, not errors thrown.
    - 19.3. **Plugins** may use keys under their own name (`<plugin>.errors.…`), from their admin texts; `checkPluginTexts`
      checks a plugin's keys are its own (`<plugin>.`, camel-cased) and in its texts. A plugin's `errors.nl.json` by
      sentence keeps working until 1.0 and is then deprecated
      ([0009](0009-the-sdk-contract-and-where-plugins-appear.md): the SDK's names change only with a deprecation).
    - 19.4. **Core's messages are all keyed.** Every fixed sentence of core, the API and the packages the website
      plugin passes on (tree, styles, interactions, expressions) has a key, and core's `errors.nl.json` is gone. The
      keys are the features' `<feature>.errors`, the shell's `common.errors` (what several parts say: "Invalid input",
      "Not found", "Required"…), `api.errors`, `tree.errors`, `styles.errors`, `interactions.errors` and
      `expressions.errors`. The developers' messages (kv, files, live, notify) have keys like the rest; the sandbox
      bridge's answers to a plugin's code stay sentences. A test refuses a fixed sentence without its key and checks
      that every key a service uses is in English and Dutch.
20. **Features as locked boxes.** Each of core's parts keeps its code and its tables to itself, says what it needs, and
    can, where it is optional, be switched off or paused without a deploy.
    - 20.1. **The front-door baseline is zero and stays there.** The fields' server half has a front door
      (`fields/server/index.ts`) and the textarea's `linesOf` is exported from `fields/index.ts`; consent has
      `shared/index.ts` and `server/index.ts`; `updateMedia` is exported from `media/server/index.ts` and `actorOf` from
      `team/server/index.ts` (in its own file, `team/server/actor.ts`, since exporting it from `team.ts` closed an
      import cycle through the front door). `baseline.json` lists no door line, and no change adds one, even with
      `--init`, without a change to this record (`NO_DOOR_LINES`, `scripts/architecture/check.ts`).
    - 20.2. **Each feature owns its tables.** Only its own services read, write or join them; another part asks
      through the owner's services. A table belongs to the part whose `*.sql.ts` declares it
      (`scripts/architecture/tables.ts`), except that `TABLE_OWNERS` in `map.ts` gives `teamMembers` and `customRoles`
      to the team although `kernel/identity/identity.sql.ts` declares them (every part keeps its foreign keys without
      using the team); `idempotency_keys` stays the kernel's (`kernel/protection/protection.ts`; retention's purge calls
      `purgeIdempotencyKeys`). Two things stay allowed:
      - **a foreign key** from another part's `*.sql.ts` to a table's primary key, so the database keeps the reference
        whole, to a table the owner lists as `referenceable` (team: `teamMembers`, `customRoles`, `apiTokens`);
      - **`shade/exports/tables-all.ts`** (`TABLE_GATHERERS`), which gathers every table for the plugin SDK, the apps and
        the tests, never for core's parts.
      An import of another part's table outside a `*.sql.ts` file is a finding however it is reached (the name is
      followed through `export … from`, `export *` and import-then-export); the baseline's `table` section is empty and
      may list nothing, like `door` (`NO_TABLE_LINES`). The owners' services that replaced the joins take a database
      and no actor (every caller checked first), and sit in files `exports/core.ts` does not export:
      - team (`features/team/server/directory.ts`): `teamMembersOf`, `teamMemberNames` (batched), `activeAdmins`,
        `aiTeamMemberIds`, `apiTokenPrefixes`. A list that showed names reads its own rows, asks for the names once and
        merges them in memory;
      - audit (`features/audit/server/search.ts`): the entries an alert counts or a person's data includes are
        described as data (`AuditFilter`) and read with `countAuditEntries`, `findAuditEntries`, `findAuditSubjects`;
        `purgeAuditLog` is retention's. Alert rules pass filters (`audited({ action: [...] })`), not SQL;
      - media (`mediaBriefsOf`), entries (`entryBriefs(db, slug, ids?)`) and kv
        (`readAdminKvValue`, `writeAdminKvValue`);
      - errors cannot use the team (the team uses errors): errors defines what it asks (`TeamPeople`,
        `features/errors/server/team-people.ts`) and the team registers it at load (`features/team/server/alerts.ts`).
    - 20.3. **Events where the caller needs no answer.** A part that only tells others something happened emits an event
      (written in its transaction and heard by subscribers, [0051](0051-one-event-bus.md)) instead of calling into them. A call stays a call where the caller
      needs the answer in its transaction (a publish check, a permission, a "who uses this?" question through `features/references`).
      This is how parts already talk; it needed no step of its own.
    - 20.4. **A feature manifest.** Each part below the entry layer, apart from the kernel, declares itself in
      `feature.ts` at the root of its folder (`fields/feature.ts` for the fields): `export default defineFeature({
      needs, tables, referenceable?, optional? })` (`kernel/feature.ts`: pure data, no `node:*` import). `needs` lists
      the parts whose front doors it imports (not the kernel, which every part may use); `tables` the tables it owns, by
      exported name; `referenceable` those another part's `*.sql.ts` may point a foreign key at; `optional: true` that
      it can be switched off (point 20.5). It is a file of its own, apart from the plugin manifest part in
      `server/manifest.ts`. The kernel has none: it is the base every part plugs into, and its tables are listed by
      `TABLE_OWNERS` and the map. `map.ts` keeps the layers; the manifest adds the detail per feature. The check
      (`scripts/architecture/features.ts`, no baseline: every finding is fixed) reads the manifests with the TypeScript
      parser (literals only), never imports them, and fails on: a front door imported of a part not in `needs`, or one
      in `needs` not imported; a table declared and not listed, or listed and not declared; a foreign key to a table not
      in its owner's `referenceable`; a front door exporting a table that is not `referenceable`; a feature missing from
      `shade/exports/features.ts`, which registers every `feature.ts` with the kernel (`registerFeatures`). What a
      feature provides is not listed: its front doors, its events (`defineEvent`), its screens (`admin/pages`) and
      its schedules and queues already say it, and a hand-kept copy would be noise the test cannot check cheaply.
    - 20.5. **A switch per feature.** An optional feature can be off for an instance: payments, data,
      webhooks, live, notify, files and search ([0005](0005-collections-fields-languages-and-media.md) point 12). Never
      the kernel, team, audit, settings, errors, privacy, retention, entries or content delivery. Off is a setting, not a
      build option; its tables and rows stay. It is stored in `feature_switches` (settings part,
      `features/settings/server/features.sql.ts`, migration 0037; a feature without a row is on, and a row for one that
      is not optional is ignored). `listFeatures` and `setFeature` (`features/settings/server/features.ts`, the action
      `features.manage`: admins only, never a custom role's, a plugin's, an automation token's or MCP's; VALIDATION for
      a feature that is not optional, NOT_FOUND for an unknown name) run in a transaction under an advisory lock, are
      audited (`features.enable`, `features.disable`, target type `feature`), and do nothing when the state already is
      the asked one. After the commit the change is announced on the channel `features`; every container re-reads it
      from Postgres at the message, every 60 seconds and after Redis comes back, as the plugin switch is
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)), and keeps it in memory (`isFeatureOn`,
      `kernel/features.ts`). What off does:
      - routes: `featureOn(feature)` (`apps/api/src/http/middleware/features.ts`) at the head of the feature's routes
        answers NOT_FOUND: `/api/webhooks`, `/api/payments` and the provider's
        webhook, the content API's data sources and search; a route asked for `text/event-stream` answers as usual
        instead of streaming while live is off;
      - the admin hides the feature's sidebar entries and pages (`offFeatures` from `/api/plugins/catalog/switches`);
      - schedules tagged with the feature (`BackgroundSchedule.feature`, `ScheduledWork.feature`; today search's
        `search.reconcile`) skip their due times; retention's purge keeps running for the feature's data;
      - queued jobs of a queue tagged with it (`QueueSettings.feature`: `events.deliver`,
        `webhooks.deliver`, `notify.send` and search's jobs) are neither sent by the relay nor claimed, so they wait,
        kept, and run when it is on again; jobs already running finish;
      - subscribers of the event bus with the feature ([0051](0051-one-event-bus.md): `subscribe(…, { feature })`): an
        immediate one skips, a durable one's deliveries wait as the feature's queued jobs do;
      - a plugin's call through a capability that names the feature (`CapabilityDefinition.feature`) is refused by
        `requireCapability` with NOT_FOUND, so a plugin that needs it fails safely and its health shows the errors.
      The Settings card Features (`FeatureSwitches.vue`, `/settings#features`, admins) has a switch per feature and asks
      before switching off, saying what stops and that the data stays. (to be built) A rebuild request when a feature
      the site uses is switched off.
    - 20.6. **A fault boundary per feature.** The worker's health round (`featureHealthSchedule`, `features.health`,
      every 5 minutes, as the system, one worker per due time; the `health` feature's
      `features/health/server/feature-health.ts`) measures every feature as a plugin is measured, with the same
      thresholds (`measures.ts`, shared with [0010](0010-services-shade-gives-plugins.md) point 23): a failed last run of a schedule tagged with
      the feature, a queued job of its queues that gave up in the last 7 days, and 10 or more errors in this hour and
      the hour before. Errors are attributed where they are recorded (`error_log.feature`, migration 0038, set by the
      worker for a feature's schedules and queues). Not counted yet: errors of a feature's routes (a visitor can make a
      route fail) and browsers' reports; a durable subscriber's delivery that gave up counts as a queued job of the
      feature's that gave up ([0051](0051-one-event-bus.md)). Evidence from
      before an admin's last resume is not held against the feature (`feature_switches.resumed_at`). An optional
      feature that crosses a threshold is paused by `pauseFeature` (settings part, FORBIDDEN for anyone but the system,
      under the `features` advisory lock; `paused_at`, `paused_reason`, migration 0038), audited (`features.pause`, the
      reasons in `meta`), announced on `features` and alerted (the rule `feature-health`,
      [0019](0019-errors-alerts-and-security-testing.md) point 7). Paused, `isFeatureOn` is false, so every gate of
      point 20.5 stops; the routes and plugin calls answer UNAVAILABLE (503, key `settings.errors.featurePaused`) where
      an off feature answers NOT_FOUND, and the admin keeps the feature's screens so an admin can resume it. It stays
      paused until an admin resumes it (`resumeFeature`, `POST /api/settings/features/:name/resume`, `features.manage`,
      audited `features.resume`); the round skips features that are not on, so nothing flaps. Switching a feature off
      clears its pause (`featureState`: `off`, `paused`, `on`). A required feature is never paused: it is listed with
      its problems, and 10 minutes of problems raise the alert once per stretch. `GET /api/features/health`
      (`plugins.read`) lists every feature's state and problems; the Plugins page shows `FeatureHealthCard.vue` while a
      feature is paused or failing, and the gauge `shade_feature_state{feature,state}` reports each state. (to be built)
      Counting the errors of a feature's routes, and a threshold per feature.
    - 20.7. **In two phases**, as built: points 20.1 and 20.2 first (the doors, then the table check with its
      baseline, then the service calls that emptied it), then the manifest, with the switch and the fault boundary on
      top of it.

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
- **Keeping sentences, with more patterns** (point 19): each pattern is a regular expression over English wording in
  the admin, far from the code that writes the sentence, and breaks unnoticed when the wording changes.
- **Keys only, no sentence** (point 19): the API's other clients (scripts, the MCP server, frontends) would get a key
  they cannot read, and the log would too.
- **Translating on the server** (point 19): the server would need the editor's language for every message, and a
  frontend's own language for its users; the admin already has the texts and the language.
- **Separate packages per feature** (point 20): the strongest boundary, but every feature would need its own build,
  version and release, for one team and one image (point 3). The checks give the same boundary inside one package.
- **A schema per feature in Postgres** (`audit.audit_log`, with grants per schema; point 20): enforces table ownership
  in the database, but every query and migration would change, and core's parts share one connection and role, so a
  grant would protect nothing at runtime. The import check catches the same thing at review time.
- **Forbidding foreign keys across features** (point 20): the database would no longer keep references whole (a
  deleted team member leaving rows that point nowhere); a foreign key is a promise about one column, not a read.
- **Events for everything** (point 20): a caller that needs an answer in its transaction (a check that can refuse a
  publish) can't wait for an event after commit.
- **Feature flags as build options or environment variables** (point 20): switching would need a deploy, and every
  instance runs the same image ([0002](0002-an-instance-anywhere-docker-runs.md) point 5).
- **Pausing a feature where its failure is recorded** (point 20.6): the health round is the one place that sees all
  three counts, runs on one worker and is already how plugins "need attention".
- **Listing what a feature provides in its manifest** (point 20.4): its front doors, hooks, screens, schedules and
  queues already say it; a hand-kept copy could drift unchecked.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An import against the layers, past a front door, or into a cycle | The architecture test, with canaries proving each check fails | `test/scripts/architecture/architecture.test.ts`: "adds no import against the layer map, into another part’s internals or tables, or into a cycle", "finds an upward import, a deep import and a runtime cycle, and ignores type-only cycles", "maps every part of the core to a layer" |
| The baseline hiding new violations | The ratchet only shrinks; the door and table sections may list nothing (points 9, 20.1) | `architecture.test.ts`: "lists only what still breaks the rules in the baseline", "lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one", "lists no import past a front door in the baseline", "lists no import of another part’s table in the baseline" |
| A part of core growing a website part again | The test refuses the website's part names and imports of them | `architecture.test.ts`: "has none of the website’s parts and imports none", "finds a website part in core and every import of one (decision 0013)" |
| A part reading another part's personal data around its owner's checks (a join on `team_members`, the audit log; point 20.2) | Tables read only by their owner's services, each caller checked first; the table check | `architecture.test.ts`: "finds an import of another part’s table through front doors and re-exports, and allows the owner, foreign keys and the gatherer", "counts the team’s tables, declared in the kernel, as the team’s" |
| A feature using a part, or owning a table, it doesn't declare; a foreign key to a table its owner keeps private (point 20.4) | The feature manifest check | `architecture.test.ts`: "keeps the code to the feature manifests", "finds code that breaks a feature manifest", "reads a feature manifest from its literals and refuses anything else", "registers every feature’s feature.ts with the kernel’s switch" |
| A route protected only by an exception list, or not at all | Middleware per route group; every route checked against every actor | `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, the sweep in `access-sweep.ts`, the table in `access-table.ts`): "answers every route as the table says, for every actor" |
| The OpenAPI document drifting from the routes | Built from the routes' own schemas; every described route is a served one | `apps/api/test/http/openapi.versioned.test.ts`: "describes the public and visitor routes of v1, from the schemas the routes parse with"; `access-sweep.ts`: "lists every route of the OpenAPI document among the routes it checks (decision 0004)" |
| An old unversioned path still answering | The aliases are gone | `openapi.versioned.test.ts`: "answers on /api/v1, and the old paths are 404" |
| A registration missing, so "who uses this?" answers nothing | The entries part's answers checked once SHADE has loaded | `shade/test/features/references/server/references.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| Database code or secrets reaching the browser | Folder rules in lint | `pnpm lint`; no test |
| A rename dropping a custom role's actions or a stored name | Until 0.1.0 nothing is stored to drop: renames are made in the schema and the baseline is generated from it; a database with an earlier history is refused (point 18, 0002 point 6) | `shade/test/kernel/db/migrate.test.ts`: "fails with a reset message when core's history lacks the baseline" |
| A key the admin has no text for (point 19) | The admin falls back to the sentence; the test fails on a missing key or a fixed sentence without one | `apps/admin/test/checks/messages.test.ts`: "has every error key the API sends in English and Dutch (decision 0029)", "sends no fixed sentence without its key" |
| A plugin's key landing in another's or core's texts (point 19.3) | `checkPluginTexts` refuses a key not under the plugin's name | `shade/plugin-sdk/test/tools/texts.test.ts`: "says what is missing or left over" |
| Clients that read only the message losing it (point 19.1) | The English sentence stays beside the key | `apps/api/test/http/errors.test.ts`: "sends an error's key and values beside its message (decision 0029)" |
| A switched-off feature still answering (point 20.5) | Its routes, screens, schedules, queues and listeners are gated by the switch every container follows; a plugin's call into it is refused | `apps/api/test/routes/features.test.ts`, `shade/test/kernel/features.test.ts`, `shade/test/kernel/schedules/scheduler.test.ts`, `shade/test/kernel/queue/consumer.test.ts`, `shade/test/kernel/events.test.ts`, `shade/test/features/queue/server/queue.test.ts`, `e2e/tests/features.spec.ts` |
| An operator switching off a part security relies on (audit, errors, team; point 20.5) | Those parts are never optional; the switch is refused for them | `shade/test/features/settings/server/features.test.ts`: "refuses a feature that is not optional, and one that does not exist", "ignores a stored row for a feature that cannot be switched off" |
| A paused feature hiding a security signal (point 20.6) | Pausing is audited (`features.pause`, `features.resume`) and alerted (`feature-health`); required features are never paused, only reported; only the worker's round pauses, as the system | `shade/test/features/health/server/feature-health.test.ts`: "pauses an optional feature at 10 errors in the hour, not at 9: stored, audited, announced, alerted", "reports a required feature and never pauses it; its alert comes after 10 minutes, once per stretch"; `features.test.ts`: "does not pause twice, a feature that is off, or one that is required, and refuses anyone but the system"; `shade/test/features/errors/server/alerts.test.ts`; `e2e/tests/features.spec.ts` |
| Visitors making a feature fail on purpose, to pause it (point 20.6) | Only the errors of a feature's schedules and queued jobs count, never its routes'; a paused feature stays paused for an admin to resume | `feature-health.test.ts`: "keeps a paused feature paused until an admin resumes it: no flapping, no second audit entry, no second alert", "leaves a feature that an admin switched off alone, and does not count what goes wrong with others" |

## Consequences
- A feature or field kind is read and changed in one folder; new code fits the map from the start, and a shortcut needs
  a change to the map that someone approves.
- Two dev servers (one command) and a proxy in development.
- The baseline is empty, so the layers could become workspace packages. `apps/*` and `packages/*` are outside the
  architecture test.
- The plugin loader is SHADE's own plumbing to maintain.
- Route tests live in `apps/api/test`; the browser tests run against the API serving the admin, as in production (old
  0033).
- Deployments set `SHADE_API_URL` (and `SHADE_ADMIN_URL` when the admin has its own subdomain, routed to the same
  containers); `.env.example`, `deploy/compose.yml` and the deployment guide say so.
- Messages with values are shown in Dutch, and a message's wording can change without breaking its translation
  (point 19). `ShadeError`, `ApiErrorBody` and the issue type gained optional fields, additive for plugins and
  clients; the SDK has the keyed form of each error helper in its contract.
- Each feature can be read, tested and changed on its own; what it takes and owns is written in its `feature.ts`, the
  place a new feature starts from (point 20). Some joins became two queries (a list, then the names for its ids); where
  that shows in a measured hot path, the owner offers a service that returns the joined shape.
- An operator can switch off an optional feature that misbehaves without a deploy, and one that keeps failing in the
  background pauses itself and says so.

## Revisit when
- Profiling shows the API process, not the database, limits a real client (and only with a maintainer fluent in the
  other language).
- The admin must run on another registrable domain than the API, or its static files must come from a CDN (point 13),
  or a container role needs a runtime other than Node.
- MCP traffic needs its own process (then a container role of the same image, point 14; old 0031).
- The layers should become packages, or the rules outgrow the test (then dependency-cruiser or similar, whose
  baselines work the same way). If core is split into packages, each feature manifest becomes its package's public API
  (point 20).
- A feature needs another's table for a report that can't be answered through services without a measured cost, or a
  screen built from the owners' lookups is measured slow (point 20.2).
- 0.1.0 is released: from then on SDK and database renames follow the deprecation rule of
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md) and [0002](0002-an-instance-anywhere-docker-runs.md), and
  plugins' `errors.nl.json` heads for its deprecation at 1.0 (point 19.3).

## History
- 20 October 2026: written, consolidating the old records named in the Status paragraph.
- 21 October 2026: accepted; names revised with Dimitri: the kernel's folder name (point 3), the scheduler, process
  supervisor and queue consumer in the kernel (point 5), the manifest parts' code names (point 7) and the naming pull
  requests (point 18).
- 21 October 2026: paths and names follow naming pull requests 2, 3 and 4 (its rename-only part).
- 21 October 2026: point 18 says what building the capabilities declaration renamed and removed.
- 22 October 2026: `uploaded_plugin_data` moved into `plugin_kv` (point 18; the kv pull request).
- 22 October 2026: naming pull requests 6 and 7, the team and users rename, built together (point 18).
- 22 October 2026: the visitor API became the user API, `/api/v1/user/*` (points 12, 15 and 18).
- 24 October 2026: naming pull requests 5 (plugin host tables), 8 (tokens) and 9 (rebuild and build; the `rebuild`
  port built) done (point 18).
- 24 October 2026: naming pull request 10: `content.read` and `Published*`, then `SHADE_API_URL` and
  `SHADE_ADMIN_URL` with the admin on a subdomain (points 12, 13 and 18).
- 24 October 2026: naming pull request 11, the ports `files` and `ThreadChecks` (points 5 and 18); 12 to 14 done.
- 4 November 2026: error messages by key accepted and built, points 1 to 3, and point 4 started (point 19; was 0029).
- 4 November 2026: the refinement review removed the reading of signed `abilities` (point 18; written here on 5
  November 2026).
- 5 November 2026: every fixed message of core keyed and core's `errors.nl.json` removed (point 19.4).
- 6 November 2026: naming pull request 15, `features/usage`, `features/providers` and preview's own server part
  (points 5, 7 and 18).
- 7 November 2026: the `svg` package (point 3), the first step of moving the website editor's engine out of core.
- 7 November 2026: thread checks replaced by trusted plugins' thread tasks (point 5).
- 9 November 2026: features as locked boxes proposed (point 20; was 0032).
- 11 November 2026: features as locked boxes accepted and built: the empty door baseline (20.1), the table check and
  owners (20.2), the feature manifest (20.4), the switch (20.5) and the fault boundary (20.6); points 6, 8 and 9 follow
  it.
- 11 November 2026: the content API's search route (point 15; [0005](0005-collections-fields-languages-and-media.md)
  point 12), and search became an optional feature (point 20.5).
- 13 November 2026: 0029 and 0032 folded in (points 19 and 20); statuses and paths checked against the code.
- 14 November 2026: the promise of point 15 checked: the snapshot `api-contract.json`, `pnpm api:contract` and the
  comparison with the last release's in the release script (as built, points 15 and 16).
- 15 November 2026: client services renamed programs (point 18's table) ([0049](0049-what-belongs-in-core.md), batch A5).
- 15 November 2026: presence and the Trash screen became parts of their own in the content layer (point 5;
  [0049](0049-what-belongs-in-core.md), batch S1).
- 15 November 2026: the features' health round and the outside services moved out of the plugin manager into a
  `health` feature (point 20.6; [0049](0049-what-belongs-in-core.md), batch S2).
- 15 November 2026: `features/usage` renamed back to `features/references` (points 7, 18 and 20.3;
  [0049](0049-what-belongs-in-core.md), batch S3).
- 15 November 2026: the alerts', retention's and backups' settings left `provider_settings` for their parts' tables
  (point 18; migrations 0062 and 0063, [0049](0049-what-belongs-in-core.md) batch S4).
- 16 November 2026: point 5 names `realtime` and programs (renamed in batches A1 and A5) and says how the layers relate
  to [0049](0049-what-belongs-in-core.md)'s four kinds (Dimitri).
- 16 November 2026: core events (`kernel/events.ts`, `onCoreEvent`) are gone: parts hear what happened through the event bus
  (point 20.5; [0051](0051-one-event-bus.md), P2b part 2).
- 17 November 2026: point 18 amended (batch K0): until 0.1.0 stored names are renamed in place in a plain generated
  migration, with no alias and no test on data; `plugins.uploads`, `api_tokens.user_id`, the data tasks' stored names
  and the role audit meta renamed; the migration histories squashed ([0002](0002-an-instance-anywhere-docker-runs.md)
  point 6).
- 17 November 2026: point 18 names a capability definition's `settings`, which replaced `CAPABILITY_SETTINGS` (batch K2, mess review
  7b).
- 17 November 2026: the admin API's `/api/plugins/uploads` is `/api/plugins/untrusted`, the reserved plugin name `untrusted` replaces `uploads` (point 18), and `ApiToken.userId`, `CreateApiTokenInput.userId` and the token audit meta `userId` are `teamMemberId`, batch K2 (mess review rank 2).
- 17 November 2026: the kernel's `HookPayloads` and the features' `server/hooks.ts` removed with the hooks: a part tells
  others through events (points 5, 20.3 and 20.4, and the types the kernel names; [0051](0051-one-event-bus.md)), and `users` loses `canGive`
  (point 18), batch K2 (mess review rank 2).
- 18 November 2026: point 5 gets the business layer between foundation and content ([0055](0055-the-business-layer.md)); the map follows with its first batch (Dimitri).
- 18 November 2026: forms left core for the forms plugin: no `forms` feature (so no switch, route or queue for it in point 20.5), no forms intake on `routes/user.ts`, and the entries part's `forms` table is no longer referenceable (batch E3a).
- 24 November 2026: the `publishing` feature and layer are `content-delivery` (batch S5, point 18; the layer list in point 5 follows).
- 24 November 2026: point 16 gives a read token the collection reads' answers, from which `shade-types` writes a frontend's types (KA17); without a token the document is unchanged.
