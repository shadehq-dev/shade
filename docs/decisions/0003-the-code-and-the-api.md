# 0003 — The code: TypeScript, one core by feature, kernel and modules, locked boxes and the API app

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except a rebuild request when a feature the site uses is switched off (point 20.5), counting the errors of a feature's listeners and routes with a threshold per feature (point 20.6), and hosting the admin's static files apart from the API (point 13). How it is built: `shade/ARCHITECTURE.md` (layout, kernel and modules, front doors, owners' services, every earlier name), `scripts/architecture/README.md` (the architecture test and its baseline), `apps/api/README.md` (the API's layout, addresses, versions, contract snapshot and OpenAPI document), `shade/kernel/README.md` (error messages by key), `shade/modules/settings/settings/README.md` (the module switch's screen, its table and reads in `shade/kernel/README.md`) and `shade/modules/operations/health/README.md` (module health; the fault boundary itself in `shade/kernel/README.md`). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026): points 3, 5 to 9 and 20; the body changes with the batch that builds each. Points 5 to 9 and 20.4 follow it since 2 December 2026 (the kernel, the module manifests and the architecture test); point 3 and the rest of point 20 change with later batches. Changes: [history](history/0003.md).

## Context
The code went through several shapes. The backend was ported to Go in phase 11 and the port reverted as a whole; only
its auth design was kept (point 2). Core was nine packages by layer, so one feature was spread over many places (media
in 15 files across 7 packages and apps); Payload, Directus, Strapi and Keystone keep one server in one package. The API
started inside Nuxt, became a standalone Hono app, moved back inside Nuxt's server and left again as its own app, laid
out like Laravel. The architecture review of October 2026 measured core's imports: 871 of 1,423 crossed from one part
to another, 393 into another part's internal files, and one runtime cycle ran through 14 files; rules in the docs alone
had not stopped it. The layer plan then took the layer lines to zero.

Two later steps finished the shape. Error messages were English sentences the admin looked up by their wording, so a
message with a value in it ("At least 30 days") stayed English, and changing a sentence silently broke its translation
(point 19). And the import check covered code, not data: front doors exported their tables, about 25 service files
read or joined another part's tables, every feature was always on, and a core feature that kept failing had nothing
like a plugin's health and alert (point 20).

## What it decides
1. **TypeScript on Node**, bundled with esbuild and run without `node_modules` apart from native packages. One language
   end to end: the Zod schemas validate the admin's forms, the API, the frontends' types and AI input. A second backend
   language would need generated types and validation written twice, and JSON Schema cannot express Zod's transforms
   (trimming, lowercasing emails). Any developer who works on the admin can work on the backend.
2. **The auth design kept from the Go attempt**: a dummy password hash for timing-safe sign-in (scrypt), the last-admin
   guard under row locks, and a fresh session issued in the same transaction after a password change. Better Auth's
   own part is in [0010](0010-permissions.md).
3. **One core package, `@shadestack/core` (folder `shade/`), organised by feature.** Each feature is one folder with up
   to three parts (shared, server, admin) and its feature manifest (point 20.4); one folder per field kind, which
   entries look up and never switch over ([0008](0008-content.md)); the kernel in a folder of its own. One migrations
   history, started again from one baseline before any client ran SHADE; from then on migrations only add
   ([0004](0004-an-instance.md)), with the renames of point 18 as the one exception while nothing is live. Beside it:
   the API, the admin and the published packages; the SVG allow-list is a package without dependencies, so core's
   media library needs no node tree for it.
4. **Folder rules, checked by lint**: the shared part imports nothing from server or admin; admin never imports server
   (no database code or secrets in the browser); a feature uses another only through its front door (point 6); core
   never imports a plugin, and plugins use core only through the plugin SDK
   ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). Every package is linted.
5. **The kernel and the modules** (the layers went on 2 December 2026, [0019](0019-kernel-modules-and-flavours.md)
   point 1). Core is the **kernel** (the service context, errors, permissions, the database, the plugin loader, the
   vault, the background-work runners and the ports as interfaces only; [0007](0007-postgres-and-redis.md),
   [0013](0013-capabilities-shade-gives-plugins.md) points 12 and 21) with its **runtime library** (errors, logging,
   traces, metrics, time, ids and formats: kernel files that load only each other), the **modules**
   ([0019](0019-kernel-modules-and-flavours.md) points 2 and 3), each made of one or more parts and either always on or
   switched, and the **entry points** (the packages' assembly). The kernel imports no module. A part uses the kernel
   and the front doors of the parts its feature manifest names (point 20.4), whatever their module; no module imports
   an entry point. An always-on module needs a switched one only where the map names the pair with its reason, a list
   that only shrinks as the pairs are inverted. [0002](0002-what-belongs-in-core.md) point 1's four kinds say why a
   part belongs in core. One map lists the runtime library and every part with its folder and what it is for, and one
   list of module manifests (pure data, read statically like the feature manifests) every module with its parts and
   whether it is always on; changing either is a change in review, with its reason in the pull request.
6. **Front doors.** A part is entered through its index files; its other files are internal. A front door exports only
   the part's referenceable tables (point 20.2). The kernel's files are all front doors, and the entry points may
   reach anywhere, since assembling the packages is their job. No runtime cycles apart from those the map lists as
   intended (none at present); type-only imports count for direction, not for cycles.
7. **Inverting a dependency** is done one of three ways, the same everywhere, wherever a part must not need the one
   that has the answer: a **registry** the asking part keeps and the answering part registers into ("who uses this?"
   questions, the paths registry, save and publish checks, the provider registry, the manifest's feature parts); an
   **event** one part sends and others listen to; a **port** on the service context, an interface the kernel declares,
   implemented by a **driver**. Types the kernel must name are declared by the part that owns them, by module
   augmentation. A plugin manifest's parts are **core parts**, which the kernel handles, and **feature parts**, each
   declared by its feature with how it is checked and registered; a plugin manifest part is not the feature manifest of
   point 20.4.
8. **The architecture test**, part of `pnpm test`, reads every import with the TypeScript compiler and fails on the
   kernel importing a module, the runtime library loading the rest of the kernel, a module importing an entry point,
   an import past a front door, an import of another part's table (point 20.2), a new runtime cycle between files, a
   part missing from the map, code that breaks its feature manifest (point 20.4), a part in no
   module or in two, an always-on module with a switch, an always-on module needing a switched one the map does not list (and a listed
   pair the code no longer has), and any part of core named after the website's parts or an import of one. It has no
   rule on cycles between modules: modules start in one order the kernel sets, never in the order of their needs.
   Canary cases prove each check can fail.
9. **The baseline ratchet** lists what still breaks the rules, and has been empty since 11 November 2026. A new
   violation fails the test; a fixed one still listed fails too, until the baseline command takes it out. That command
   only removes entries; rewriting the cycle section is for changes to the rules, in review. The door and
   table sections may never list a line again, not even when it is rewritten (points 20.1 and 20.2): the test fails
   when they do, and the command refuses to run while the code has such a finding.
10. **The API is its own Hono app, `apps/api`, laid out like Laravel**: one routes file per route group, thin
    controllers, middleware, bootstrap, console commands, the drivers that need an outside client or a worker thread,
    the sandbox, and one config module. The layout is a familiar one for a developer who takes over (Laravel, Directus;
    [0001](0001-what-shade-is.md) point 7). Hono, not Nitro: one kind of server code, routes defined in code (plugin
    routes are added at start, Nitro's are files fixed at build time), in-memory tests and web-standard requests. SHADE
    already has its own configuration, storage drivers and schedules, which is what Nitro would add.
11. **Middleware belongs to route groups**: a route is protected by the group it is in, never by an exception list.
    Public routes get rate limits, idempotency keys and webhook signature checks as middleware.
12. **One module reads the environment** (`config.ts`); console commands read through it. The system's own variables
    the sandbox passes to workerd (PATH and the like) are not configuration. The addresses are
    `SHADE_API_URL` (where the API answers) and `SHADE_ADMIN_URL` (where the team opens the admin and where the team's
    emails link; it defaults to the API's, so one address is enough), both without a path. A frontend's own
    `SHADE_API_URL` names the same thing as that frontend reaches it; `SHADE_ACCOUNT_URL` and `ACCOUNT_API_URL` stay the
    frontend's settings, and the site's own address is the Site URL setting
    ([0016](0016-frontends-and-the-rendering-core.md)). The team's side and the accounts' side are kept apart: they
    never import each other, ids carry their side, and lint checks the words; "member" is never used bare.
13. **The admin is a static single-page app**, served by the API with the admin's security headers on one address by
    default. Better Auth and passkeys need the admin and the team's API on one origin (an httpOnly, SameSite=Lax session
    cookie; passkeys bound to the admin's host). So the admin runs on the API's address or on a subdomain of the same
    domain, routed to the same containers, which serve the admin, sign-in and the team's API there; the team's changes
    are taken only from that origin (no CORS), and an admin screen opened at the API's address is led there. Hosting its
    static files apart from the API (a CDN) is not built: it would need CORS with credentials and the API's address in
    the admin's build. In development the admin's dev server forwards to the API, and one command starts both. The name
    `apps/admin` stays; "Studio" may be UI wording.
14. **MCP is a route group of the API** with its own token, actor and rate limit. Its safety comes from core's
    permission checks (deny by default, drafts only, the `ai` role's limits; [0010](0010-permissions.md)), not from a
    process boundary. If AI traffic ever needs isolating, it becomes a container role of the same image.
15. **The API is versioned**: the content API at `/api/v1/content` (with full-text search, [0008](0008-content.md) point
    12.5) and the account API at `/api/v1/account` (SHADE's own sign-in routes there are in the document,
    [0009](0009-signing-in.md) point 3). These paths are a promise: a breaking change comes as `/api/v2`, beside v1. The
    old unversioned paths answer 404, without aliases. The admin API is no contract; it changes with the admin. The SDK,
    the site, the frontend packages, the plugins' site parts and the payment webhook all use v1. The content API was
    renamed from "public" because that word also named the container role that serves visitors. The promise is checked,
    not left to review: a snapshot of what v1's clients rely on, taken from the OpenAPI document, fails the normal suite
    on a breaking change (saying it comes as `/api/v2`) and on an additive one until the snapshot is written again, so
    every change shows in review; a change no rule names is recorded as additive, never passed unseen. Before the first
    release, as with the SDK's names ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6), a breaking change
    may go into the snapshot deliberately with a release note; from the first release it may not, and the release stops
    on any breaking change. Plugins' routes and the admin API are not in the snapshot.
16. **The OpenAPI 3.1 document** is served by every container role, without a token, built from the routes themselves:
    each described route carries the Zod schemas its controller parses with, so a route cannot drift from its
    description, with no dependency. The public and account routes of enabled trusted plugins are in it; untrusted plugins'
    routes stay out. Responses are described in words until their types become Zod schemas. With a token the content API
    takes (on the `public` container role a read token only), the document also gives the answers of the collection
    reads that token may read, answered privately and never cached; an invalid token is refused (401). Without one it
    shows no instance's content model: a collection's field names go only to a token that may read them. A frontend's
    types are written from it by a command of the client package, not in the container, since a frontend's developer
    seldom has a shell on the instance. The contract snapshot (point 15) holds core's collections only, and core has
    none built in, so it does not change.
17. **The architecture rules** (`AGENTS.md`), unchanged: thin routes; every service takes a `ServiceContext` and checks
    permission first; input validated with Zod; writes in one transaction with an audit entry; errors as `ShadeError`
    codes; deny by default.
18. **The naming pull requests.** The names of 21 October 2026 (the glossary, shade-docs
    `content/1.start/3.glossary.md`) reached the code in small pull requests, each leaving typecheck and tests green and
    each with its docs PR. Until 0.1.0 a rename is made in place, stored names included, as a plain generated migration
    with no alias and no test on data ([0004](0004-an-instance.md) point 6); SDK names change directly with a release
    note ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). The history is squashed into one baseline (17
    November 2026, and again just before 0.1.0). What applied migrations' tags and earlier audit entries' summaries say
    keeps its old name, and test names change with the code they test. A plugin package built before the capabilities
    declaration is refused, without its signed capabilities, uses and adminPlaces ([0011](0011-trusted-and-untrusted-plugins.md)). Every earlier name and
    the pull request that changed it: `shade/ARCHITECTURE.md`, "Earlier names".
19. **Error messages by key.** A refusal carries a key the admin translates, beside the English sentence.
    - 19.1. **A `ShadeError` may carry a key and parameters**, and so may each validation issue; the API sends them
      beside the message. The English sentence stays: the log, the API's other clients and the OpenAPI document keep
      reading it. A helper called with nothing says its own sentence by its shared key.
    - 19.2. **The admin translates by key** when it has the text, from the feature's or the plugin's texts, and falls
      back to the sentence otherwise. Two stored outcomes with a value keep their patterns: they are stored sentences,
      not errors thrown.
    - 19.3. **Plugins** may use keys under their own name, from their admin texts, and a check refuses a key that is not
      theirs or not in their texts. A plugin's sentence-keyed translations keep working until 1.0 and are then
      deprecated ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md): the SDK's names change only with a
      deprecation).
    - 19.4. **Core's messages are all keyed.** Every fixed sentence of core, the API and the packages the website plugin
      passes on has a key, the developers' messages too; the sandbox bridge's answers to a plugin's code stay
      sentences. A test refuses a fixed sentence without its key and checks that every key a service uses is in English
      and Dutch.
20. **Features as locked boxes.** Each of core's parts keeps its code and its tables to itself, says what it needs, and
    can, where it is optional, be switched off or paused without a deploy.
    - 20.1. **The front-door baseline is zero and stays there.** The parts that lacked a door got one, and no change
      adds a door line, even when the baseline is rewritten, without a change to this record.
    - 20.2. **Each feature owns its tables.** Only its own services read, write or join them; another part asks through
      the owner's services, which take a database and no actor (every caller checked first) and are not among the
      services core exports to the apps. The team owns its two tables although the kernel declares them, so every part
      keeps its foreign keys without using the team. Two things stay allowed: **a foreign key** to a table's primary
      key, when the owner lists that table as referenceable, so the database keeps the reference whole; and **one
      gatherer** of every table for the plugin SDK, the apps and the tests, never for core's parts. An import of another
      part's table outside a table file is a finding however it is reached, and the baseline's table section may list
      nothing. A list that showed names reads its own rows, asks for the names once and merges them in memory; where
      that shows in a measured hot path, the owner offers a service that returns the joined shape. Alert rules pass
      filters, not SQL. Where a lower part needs a higher one's answer (errors needs the team's people), it defines the
      question and the higher part registers the answer. Postgres holds the same line under row-level security
      ([0019](0019-kernel-modules-and-flavours.md) point 8.2): a part opens one of its tables to another module only by
      declaring it in its `feature.ts` (`policies`, with the verbs and why), and the declarations are the exceptions to
      this point. As built (3 December 2026), core declares none between its own modules: every cross-module read goes
      through the owner's front door; the declared exceptions are the kernel's for plugins' tables (the plugin
      manager's backup, export and clean-up, content's collection tables, accounts' scope and profile tables) and the
      search index, which is open to every module ([0019](0019-kernel-modules-and-flavours.md) point 8.2.1).
    - 20.3. **Events where the caller needs no answer.** A part that only tells others something happened emits an
      event (written in its transaction and heard by subscribers, [0014](0014-one-event-bus-and-realtime.md)) instead
      of calling into them. A call stays a call where the caller needs the answer in its transaction (a publish check, a
      permission, a "who uses this?" question). This is how parts already talk; it needed no step of its own.
    - 20.4. **A feature manifest.** Each part of a module declares itself in
      `feature.ts`, pure data: the parts whose front doors it imports, the tables it owns and which of them a foreign key
      may point at. Whether a module can be switched off is in the module list, not in `feature.ts` (point 20.5). The kernel has none: it is the base every part
      plugs into. The check reads the manifests' literals, never imports them, has no baseline, and fails on any
      mismatch with the code or a foreign key to a table its owner keeps private. What a feature provides is not listed: its front doors, events, screens, schedules and queues already say
      it, and a hand-kept copy would be noise the test cannot check cheaply.
    - 20.5. **A switch per module.** A module that is not always on can be off for an instance, once it has its switch (`switch: true` in its entry in `shade/exports/modules.ts`, which a module that is always on never has). Six have it today: data, files, notify, realtime, search
      ([0008](0008-content.md) point 12) and webhooks; the other modules that are not always on get theirs as they are
      ported. Never the kernel or any always-on module (`always: true`). Off is a setting, not a build option; its tables and rows stay.
      Only admins switch, never a custom role, a plugin, an automation token or MCP; switching a module that has no switch
      is refused and a stored row for it ignored. One switch runs at a time, does nothing when the state already is the
      asked one, is audited and announced, and every container follows it as it follows the plugin switch
      ([0007](0007-postgres-and-redis.md)). Off, the module's routes answer not found, the admin hides its screens, its
      schedules skip, its immediate subscribers skip, its queued jobs and durable deliveries wait (kept, to run when it
      is on again; jobs already running finish), and a plugin's call through a capability that names it is refused, so a
      plugin that needs it fails safely and its health shows the errors; retention's purge keeps running for its data.
      The Settings card asks before switching off, saying what stops and that the data stays. (to be built) A rebuild
      request when a feature the site uses is switched off.
    - 20.6. **A fault boundary per feature.** The worker's health round measures every feature every 5 minutes as a
      plugin is measured, with the same thresholds ([0013](0013-capabilities-shade-gives-plugins.md) point 19): a failed
      last run of its schedules, a queued job of its queues that gave up in the last 7 days, and 10 or more errors in
      this hour and the hour before. Not counted yet: errors of a feature's routes (a visitor can make a route fail) and
      browsers' reports; a durable subscriber's delivery that gave up counts as a job that gave up. Evidence from before
      an admin's last resume is not held against the feature. An optional feature that crosses a threshold is paused, as
      the system only, audited, announced and alerted ([0018](0018-errors-alerts-and-security-testing.md) point 7).
      Paused, every gate of point 20.5 stops, but routes and plugin calls answer unavailable (503) and the admin keeps
      the screens; it stays paused until an admin resumes it, the round skips features that are not on, so nothing
      flaps, and switching a feature off clears its pause. A required feature is never paused: it is listed with its
      problems, and 10 minutes of problems raise the alert once per stretch. (to be built) Counting the errors of a
      feature's routes, and a threshold per feature.
    - 20.7. **In two phases**, as built: points 20.1 and 20.2 first (the doors, then the table check with its baseline,
      then the service calls that emptied it), then the manifest, with the switch and the fault boundary on top of it.

## Rejected alternatives
- **Go or Rust**: the gain was ~50–60 MB RSS per instance. Visitors rarely reach the backend, and the database and
  payment providers dominate latency. The cost was two toolchains, a TS → JSON Schema → Go pipeline and validation
  re-implemented by hand; the owner must be able to maintain it.
- **Nine packages by layer**: four of them under 350 lines; none of the compared projects split one server by layer.
- **The API inside Nuxt / Nitro**: two kinds of server code, one inside the other; Nuxt upgrades touched the backend;
  7 MB more idle and 12 MB more under load.
- **Core features shaped as plugins, with routes in the feature folders**: routes live in the API as controllers;
  services stay in the features.
- **A separate MCP server**: it would need its own database connection, auth and plugin loader.
- **Aliases for old API paths**: nothing was live; one set of paths is simpler for proxies.
- **Rules only in the docs**: every shortcut looked small; only a failing test stopped them.
- **Keeping `PUBLIC_URL`**: it named one address for two things, the admin and the API; nothing is live, so the rename
  breaks no deployment.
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
- **A schema per feature in Postgres** (point 20): enforces table ownership in the database, but every query and
  migration would change, and core's parts share one connection and role, so a grant would protect nothing at runtime.
- **Forbidding foreign keys across features** (point 20): the database would no longer keep references whole; a
  foreign key is a promise about one column, not a read.
- **Events for everything** (point 20): a caller that needs an answer in its transaction (a check that can refuse a
  publish) can't wait for an event after commit.
- **Feature flags as build options or environment variables** (point 20): switching would need a deploy, and every
  instance runs the same image ([0004](0004-an-instance.md) point 5).
- **Pausing a feature where its failure is recorded** (point 20.6): the health round is the one place that sees all
  three counts, runs on one worker and is already how plugins "need attention".
- **Listing what a feature provides in its manifest** (point 20.4): its front doors, hooks, screens, schedules and
  queues already say it; a hand-kept copy could drift unchecked.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An import across the kernel's boundaries, outside a part's needs, past a front door, or into a cycle; a part outside the module list, or an always-on module needing a switched one the map doesn't list | The architecture test, with canaries proving each check fails | `test/scripts/architecture/architecture.test.ts`: "adds no import into another part’s internals or tables, or into a cycle", "keeps the kernel out of the modules, the runtime library to itself and the modules out of the entry points", "puts every part in one module, and lets an always-on module need a switched one only where the map lists the pair", "lists the pairs of an always-on module needing a switched one that are allowed today, and no other", "finds a deep import and a runtime cycle, and ignores type-only cycles", "maps every part of the core"; canaries "finds a part in no module, a part in two, and a module listing the kernel, an entry point or an unknown part", "finds a new always-on module needing a switched one, a pair that is gone, and one without a reason", "reads the module list from its literals and refuses anything else" |
| The baseline hiding new violations | The ratchet only shrinks; the door and table sections may list nothing (points 9, 20.1) | `architecture.test.ts`: "lists only what still breaks the rules in the baseline", "lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one", "lists no import past a front door in the baseline", "lists no import of another part’s table in the baseline" |
| A part of core growing a website part again | The test refuses the website's part names and imports of them | `architecture.test.ts`: "has none of the website’s parts and imports none", "finds a website part in core and every import of one (decision 0012)" |
| A part reading another part's personal data around its owner's checks (a join on `team_members`, the audit log; point 20.2) | Tables read only by their owner's services, each caller checked first; the table check | `architecture.test.ts`: "finds an import of another part’s table through front doors and re-exports, and allows the owner, foreign keys and the gatherer", "counts the team’s tables, declared in the kernel, as the team’s" |
| A feature using a part, or owning a table, it doesn't declare; a foreign key to a table its owner keeps private (point 20.4) | The feature manifest check | `architecture.test.ts`: "keeps the code to the feature manifests", "finds code that breaks a feature manifest", "reads a feature manifest from its literals and refuses anything else", "registers every feature’s feature.ts with the kernel’s switch" |
| A route protected only by an exception list, or not at all | Middleware per route group; every route checked against every actor | `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, the sweep in `access-sweep.ts`, the table in `access-table.ts`): "answers every route as the table says, for every actor" |
| The OpenAPI document drifting from the routes | Built from the routes' own schemas; every described route is a served one | `apps/api/test/http/openapi.versioned.test.ts`: "describes the public and visitor routes of v1, from the schemas the routes parse with"; `access-sweep.ts`: "lists every route of the OpenAPI document among the routes it checks (decision 0003)" |
| An old unversioned path still answering | The aliases are gone | `openapi.versioned.test.ts`: "answers on /api/v1, and the old paths are 404" |
| A registration missing, so "who uses this?" answers nothing | The entries part's answers checked once SHADE has loaded | `shade/test/modules/content/references/server/references.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| Database code or secrets reaching the browser | Folder rules in lint | `pnpm lint`; no test |
| A rename dropping a custom role's actions or a stored name | Until 0.1.0 nothing is stored to drop: renames are made in the schema and the baseline is generated from it; a database with an earlier history is refused (point 18, 0004 point 6) | `shade/test/kernel/db/migrate.test.ts`: "fails with a reset message when core's history lacks the baseline" |
| A key the admin has no text for (point 19) | The admin falls back to the sentence; the test fails on a missing key or a fixed sentence without one | `apps/admin/test/checks/messages.test.ts`: "has every error key the API sends in English and Dutch (decision 0029)", "sends no fixed sentence without its key" |
| A plugin's key landing in another's or core's texts (point 19.3) | `checkPluginTexts` refuses a key not under the plugin's name | `shade/module-sdk/test/tools/texts.test.ts`: "says what is missing or left over" |
| Clients that read only the message losing it (point 19.1) | The English sentence stays beside the key | `apps/api/test/http/errors.test.ts`: "sends an error's key and values beside its message (decision 0029)" |
| A switched-off feature still answering (point 20.5) | Its routes, screens, schedules, queues and listeners are gated by the switch every container follows; a plugin's call into it is refused | `apps/api/test/routes/modules.test.ts`, `shade/test/kernel/module-switch.test.ts`, `shade/test/kernel/schedules/scheduler.test.ts`, `shade/test/kernel/queue/consumer.test.ts`, `shade/test/kernel/events.test.ts`, `shade/test/kernel/queue/queue.test.ts`, `e2e/tests/modules.spec.ts` |
| An operator switching off a part security relies on (audit, errors, team; point 20.5) | Those modules are always on and have no switch; the switch is refused for them | `shade/test/modules/settings/settings/server/module-switches.test.ts`: "refuses a module that has no switch, and one that does not exist", `shade/test/kernel/modules/module-switches.test.ts`: "ignores a stored row for a module that cannot be switched off or paused" |
| A paused feature hiding a security signal (point 20.6) | Pausing is audited (`modules.pause`, `modules.resume`) and alerted (`module-health`); required modules are never paused, only reported; only the worker's round pauses, as the system | `shade/test/kernel/modules/fault-boundary.test.ts`: "pauses a switchable module at 10 errors in the hour, not at 9: stored, audited, announced, alerted", "reports a module without a switch and never pauses it; its alert comes after 10 minutes, once per stretch"; `shade/test/kernel/modules/module-switches.test.ts`: "does not pause twice, a module that is off, or one without a switch, and refuses anyone but the system"; `shade/test/modules/errors/errors/server/alerts.test.ts`; `e2e/tests/modules.spec.ts` |
| Visitors making a feature fail on purpose, to pause it (point 20.6) | Only the errors of a feature's schedules and queued jobs count, never its routes'; a paused feature stays paused for an admin to resume | `fault-boundary.test.ts`: "keeps a paused module paused until an admin resumes it: no flapping, no second audit entry, no second alert", "leaves a module that an admin switched off alone, and does not count what goes wrong with others" |

## Revisit when
- Profiling shows the API process, not the database, limits a real client (and only with a maintainer fluent in the
  other language).
- The admin must run on another registrable domain than the API, or its static files must come from a CDN (point 13),
  or a container role needs a runtime other than Node.
- MCP traffic needs its own process (then a container role of the same image, point 14; old 0031).
- The modules should become packages, or the rules outgrow the test (then dependency-cruiser or similar, whose
  baselines work the same way). If core is split into packages, each feature manifest becomes its package's public API
  (point 20).
- A feature needs another's table for a report that can't be answered through services without a measured cost, or a
  screen built from the owners' lookups is measured slow (point 20.2).
- 0.1.0 is released: from then on SDK and database renames follow the deprecation rule of
  [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) and [0004](0004-an-instance.md), and
  plugins' `errors.nl.json` heads for its deprecation at 1.0 (point 19.3).
