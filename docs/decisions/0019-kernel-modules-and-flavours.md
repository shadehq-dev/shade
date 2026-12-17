# 0019 — A small kernel, first-party modules and flavours

**Status: Accepted** (2 December 2026, Dimitri; point 15 on 3 December 2026; point 15.8's rename landed 17 December 2026). Built: point 3.1's move (contacts are in their own folder; since RS10a `business` also has its switch with the fiscal-records guard), point 2.5 (the country contract in `business`'s `country` part and the `country-nl` module, RS10b), the module manifests with the architecture test of point 1 (the layers are gone; every module, contacts always on among them, is listed as data in `shade/exports/modules.ts`), point 1.1's jobs (the queue's outbox, relay and modules' jobs, and the data-migration runner, are the kernel's; their screens and admin actions are the operations module's: `shade/kernel/queue/README.md`, `shade/kernel/upgrades/README.md`) and its event bus (the catalogue, emitting one in its change's transaction, subscriptions and their delivery, and the `events` table, are the kernel's: `shade/kernel/events/`; the failed-deliveries screen and resend are the errors module's, reading the kernel's records through its front door) and its module switch, fault boundary and provider readiness (the `module_switches` and `provider_settings` tables, where a row naming no module stops the start, and the round that pauses a failing module, counting errors and raising its alert through ports the errors part sets, audited through the audit part's writer; the health screens and the settings screens stay in their modules: `shade/kernel/README.md`, `shade/kernel/providers/README.md`); point 1.3 for permissions (each module declares its own actions, default grants, system grants and steps in a `shared/permissions.ts`, gathered in `shade/exports/permissions.ts`; the kernel keeps the mechanism, `modules.manage` and no module's list) and, since RS10f, for the context (`kernel/service-ports.ts`: the service ports are registered with the kernel at start, and the kernel's `ServiceContext` names no module); point 8.3's cost (the principal and a module's capability state are read once per request or queued job's try, and dropped when it ends, so one long try keeps its reads until it ends, as a request does; a schedule run is a transaction and keeps nothing: `shade/kernel/README.md`); point 8.1's scoped handle, in part (the kernel's handle, scoped to an owner, `kernel` or `package:<name>`, and the one tenant, `main`, which it sets on the connection inside each statement's transaction; the contexts the kernel makes for its own work and for modules carry it (the system's, the root's, and a module's for the caller or as itself), and the content API's reads run in one read-only transaction as the kernel; a request's own context, and with it the admin's routes and the public routes outside the content API, still carries the unscoped handle: request contexts are scoped as modules move onto their `db(ctx)` accessors, before row-level security is turned on; the architecture test refuses the driver, the client and `.$client` outside the files that open and close pools before any context exists, and the scope's settings named anywhere but the handle's own file, or a role named outside the kernel; each module's front door takes the caller's context and runs its statements through its own `db(ctx)`, so they run as that module, and the architecture test refuses a front-door function that takes a handle first, a module reaching another's accessor, and `ctx.db` in module code outside the files a list that only shrinks names; the policies of point 8.2 read the settings: `shade/kernel/README.md`); point 8.2's row-level security and point 12's tenant check (every table under it, by owner and tenant, deny by default, the start and `doctor` checking it: `shade/kernel/README.md`, "Row-level security"); point 9's audit and refusals on the bus (RS4b–RS4d), point 6.1's release keys and the catalogue's release job (RS6a, RS6h), point 7's programs in their own module (RS10e); the modules are ported (RS9a–RS10f, the module manager being `packages`), and the SDK contract is frozen for the tag (0012). Point 15's rename landed 17 December 2026 — "plugin" names nothing of SHADE's: repositories `shade-module-<name>`, the SDK `@shadestack/module-sdk`, `.shade-module.json` and `module.mjs`, the principal `package:<name>` — and amended the records it names in place: [0011](0011-trusted-and-untrusted-modules.md) points 1, 2, 3, 10, 16 and 17 and its title, [0012](0012-the-module-sdk-and-how-modules-connect.md) points 2 and 23 and its title, [0013](0013-capabilities-shade-gives-modules.md)'s title, [0010](0010-permissions.md) points 1 and 26, [0002](0002-what-belongs-in-core.md) points 3, 5 and 19, [0001](0001-what-shade-is.md) point 4. The record amends
[0001](0001-what-shade-is.md) points 3 and 10; [0002](0002-what-belongs-in-core.md) points 1, 5, 7, 12, 19 and 24;
[0003](0003-the-code-and-the-api.md) points 3, 5 to 9 and 20; [0004](0004-an-instance.md) points 1, 3, 4, 10 and 12 and
its programs threat row; [0005](0005-releases-docs-and-the-native-flake.md) point 1;
[0006](0006-programs-and-shade-desk.md) points 2.4 and 2.6; [0007](0007-postgres-and-redis.md) points 2, 3 and 5;
[0008](0008-content.md) points 1 and 9; [0009](0009-signing-in.md) point 22; [0010](0010-permissions.md) points 1, 6 and
7; [0011](0011-trusted-and-untrusted-modules.md) points 1, 5 and 10;
[0012](0012-the-module-sdk-and-how-modules-connect.md) points 2, 4, 10 and 22;
[0013](0013-capabilities-shade-gives-modules.md) points 12, 16, 17 and 21; [0014](0014-one-event-bus-and-realtime.md)
points 4, 5 and 7; and [0018](0018-errors-alerts-and-security-testing.md) point 6. It replaces the shapes of the one
permission model and the one event bus where they differ from points 1, 8 and 9 below. The trust refactor of
[0002](0002-what-belongs-in-core.md) point 7 stays, for the operator's own plugins; that point only gains the official
signer beside it (point 6). Each amendment is made in the pull request that builds it, not before. The plan is
shade-workspace `plans/restructure-kernel-modules-flavours-2026-12-01.md`; the audit that maps every part of SHADE to
its module and flavour, with the evaluation's performance items and gaps, the measured baseline and Dimitri's answers to
its questions, is shade-workspace `plans/restructure-audit-2026-12-02.md`, kept there because the baseline is internal.
Changes: [history](history/0019.md).

## Context
SHADE is cut in horizontal layers today ([0003](0003-the-code-and-the-api.md) point 5: kernel, foundation, business,
content, content-delivery, management, entry). The layers keep imports in order, but they don't say what an instance
is made of. A shop and a practice's booking site run the same set of parts, and swapping one part for another means
touching every layer it crosses. Setting up a website today takes a key pair of the operator's own, building and
signing the website and forms packages, and installing them by hand.

Dimitri asked on 1 December 2026 for one more change of shape before 0.1.0: a small kernel, everything else a module,
instances described as flavours, and the security rules applied in one place so they hold the same way in every module
and flavour. On 2 December he kept the official plugins out of the image: it stays minimal, and people install what they
need by following the guide. He accepted it that day, with his answers to the audit's questions. Nothing is in
production, so no migration is needed. It changes the shape only: the stack, the container roles and the features stay.

## What it decides
1. **A small kernel.** "Kernel" means this from now on; the layers of [0003](0003-the-code-and-the-api.md) point 5
   go, and the architecture test holds the new boundaries instead.
   1. It holds identity and sessions, the permission model ([0010](0010-permissions.md)), the event bus
      ([0014](0014-one-event-bus-and-realtime.md)), jobs (queue, schedules, leases, processes), configuration with the
      vault, the module loader with each module's switch and fault boundary, and the scoped data handle (point 8).
      It also keeps the boundary rules every module obeys the same way: the outbound guard, internal networks,
      breakers and the verification of incoming webhooks.
   2. Under it, a small runtime library every module may use: errors, logging, traces, metrics, time, ids.
   3. It knows nothing about content, commerce, email, search or the admin, and names no module. Built since RS10f: the kernel's `ServiceContext` carries no module's port (`rebuild`, `files`, `previews`, `programHost`, `mail` are gone from it); the ports are registered with the kernel at start (`kernel/service-ports.ts`) and read through the owning module's front door, and `ALWAYS_NEEDS_SWITCHED` is empty, so the architecture test refuses any new always-on-to-switched pair.
2. **Everything else in core is a first-party module, in the image.** Users see these modules as built in.
   1. Content, media, search, email, notifications, backups, privacy and retention, audit views, the instance export,
      maintenance and status, the team and accounts, the admin shell and the business layer each become a module.
   2. A module owns its tables, migrations, routes, admin screens, events and policies, and declares itself in a module
      manifest, pure data like today's feature manifests ([0003](0003-the-code-and-the-api.md) point 20.4).
   3. It reaches another module through its front door or the bus, never its tables (that record's point 20.2 holds).
   4. The image holds the kernel and these modules, and no plugin or package. Beyond them it knows the official
      catalogue's address, the public keys it trusts and the release's list of revocations (points 5 and 6).
   5. Country rules become a kind of module with one fixed contract: invoice numbering, the fields an invoice needs,
      retention periods and VAT rules. Several may be on at once; Dutch rules come first, other countries when a
      client needs them; the EU's VAT rates are data for every member state ([0001](0001-what-shade-is.md) point 25).
      *As built (17 December 2026, batch RS10b):* the contract `CountryRules` and the registry are the `business`
      module's `country` part (`shade/modules/business/country/`), with the EU's defaults (`EU_COUNTRY_RULES`) while
      no country module is on; `country-nl` (`shade/modules/country-nl/`, `switch: true`) registers the
      Netherlands' rules when on — the gap-free yearly invoice series with the first number of a series as an option,
      the seven-year retention of fiscal records, the Dutch invoice fields and the Dutch VAT rates on top of the EU's
      — and a fiscal document names the country whose rules made it (the `country` column of `fiscal_records`,
      migration 0053; the tables stay the `business` module's).
3. **Always on, or switched per instance.** The modules every instance needs stay always on: team, settings, audit,
   privacy and retention, contacts, errors, operations, backups, the export, content, media, delivery, email and the
   admin shell. Every other module can be switched off without a deploy, keeping its tables, as
   [0003](0003-the-code-and-the-api.md) point 20.5 does for features today.
   1. Contacts ("one contact per person, kept by core", [0002](0002-what-belongs-in-core.md) point 24) are a module of
      their own, always on, because forms and privacy's look-up and erasure go through them. The
      business layer is off in the website and bare flavours, and on wherever a flavour or a plugin needs it: the shop
      and bookings flavours, or a plugin that says so. It stays on while it holds fiscal records in retention.
      *As built (17 December 2026, batch RS10a):* `business` has its switch (`switch: true`), and switching it off is
      refused (CONFLICT, saying until when) while any fiscal record is within its retention period — the first
      built-in user of the kernel's generic switch-off guard hook (`registerSwitchOffGuard`), and the dependents
      check refuses it while an installed module that is on requires it; installing or enabling a module that
      `requires` it switches it on (the cascade).
4. **Official plugins stay installed packages.**
   1. Website, forms, commerce, payments, appointments, editorial, import, analytics, error forwarding and the Dutch
      services keep their own repositories, records and release lines, and a fresh instance has none
      ([0011](0011-trusted-and-untrusted-modules.md) point 2, [0001](0001-what-shade-is.md) point 4 hold).
   2. They reach SHADE through the public SDK only, as any plugin does, and core's code and tests still name none
      ([0011](0011-trusted-and-untrusted-modules.md) point 3 holds). A change to the SDK lands in them in the same step.
   3. Each package names the SHADE versions it works with, and installing refuses a mismatch, as today.
5. **Flavours are signed data in the official catalogue.**
   1. A flavour is a manifest: the official packages it installs, with version ranges, the default language, default
      settings (point 3's switches among them) and optional sample content: a few neutral pages, products or a service,
      marked as samples and removable in one action. First: website, shop, bookings; "bare" installs nothing.
   2. The official catalogue is a static index of the official packages, with their hashes, and of the flavours,
      signed by the release key (point 6), published again with every release of an official package and of SHADE,
      so a plugin's fix never waits for an image. The image ships no package.
   3. On the first run the owner chooses a flavour or bare. The instance sets the language first, then fetches the
      packages, checks each against the index and its signature, and installs them in the order their requirements
      give, along the path a manual upload takes, then restarts itself as an admin's restart does
      ([0004](0004-an-instance.md) point 7). Packages are kept in the database, so a restart downloads nothing.
   4. An unattended install names its flavour in the environment. An offline one points at a mirror of the catalogue
      or installs a package file from the console. The docs stay the guide, and a flavour is its one-step path.
   5. The fetch is the owner's choice ([0001](0001-what-shade-is.md) point 10): only after a flavour or a catalogue
      install is chosen, through the kernel's outbound path, sending nothing about the instance. Bare calls nothing.
   6. This replaces the first-run catalogue of [0011](0011-trusted-and-untrusted-modules.md) point 10: its purposes
      become flavours, and the folder in the image becomes the mirror.
   7. The catalogue's signed files, and no source, are published in a public repository of their own and served from
      the project's own address in the EU by default, with GitHub as a fallback the owner can allow. Every plugin in
      a public flavour has a public source repository before that flavour ships.
   8. *As built (16 December 2026, batch RS6h):* the release job is the workspace's `pnpm module-catalogue`
      (`shade-workspace/scripts/module-catalogue`): it builds each official module with `shade-module build --release`
      (a direct `fetch` in the module's own code is an error in a release build, a warning otherwise), signs the
      packages, the flavours, the sample content and the revocation list with the release key asked for at run time
      (never stored by the script), writes the index and the revocation list, and copies the signed files, and no
      source, into a checkout of `shade-catalogue` for the maintainer to push; a dry run signs with a throwaway test
      key. The website module's Google-Fonts import goes through the SDK's network capability (`moduleFetch`).*
6. **Trust by who signed, never by where a package lives.**
   1. **Official**: the project signs its packages, the catalogue and the flavours with a release key when it
      releases them, on the maintainer's own machine: the main key never on a server, the backup kept offline
      ([0011](0011-trusted-and-untrusted-modules.md) point 5). The image carries the public keys only, a
      main and a backup; a new key comes only with a new image. An official server package installs trusted with no
      key pair of the operator's and no approval; the consent screen still shows its capabilities.
      *As built (16 December 2026, batch RS6a):* the image carries them in `shade/kernel/modules/release-keys.json`,
      read at start and never from the environment; `trustOf` works the signer `official` out of a server
      package signed by a release key (`kind: "package"` inside the signed bytes), trusted with no approval, beside
      `signature` and `approval`; the install, consent and Plugins screens label the signer "Official", and
      `module_packages.signer` keeps the signer a package was installed under. Tests put a test key list in
      through a test-only setter of `@shadestack/core/testing`, which no production entry point exports (the
      architecture test holds it); the production list is empty until the project's keys exist, so no package is
      official and everything works as without them.
   2. **The operator's**: keys the operator lists, or an admin's approval, as
      [0011](0011-trusted-and-untrusted-modules.md) points 5 and 6 decide, for the operator's own server plugins. Such
      a plugin runs trusted exactly as an official one does; only the signer's label differs.
   3. **Everything else** runs in the `workerd` sandbox only, through the capability-scoped host API. A signature on a
      sandbox package says who made it, never more.
   4. Each release ships a list of revoked keys and package hashes, signed by the release key; an instance that uses
      the catalogue also reads it from there. A list only adds revocations, and trust never waits on a fetch. A
      revoked package is left out at the next start, as when its key is removed.
   5. A release key is revoked only by the other one: the backup revokes the main key, and the main key can never
      revoke the backup, so a leaked main key cannot take away the way back.
   6. "Trusted" and "untrusted" stay the words for how code runs ([0011](0011-trusted-and-untrusted-modules.md)
      point 1); "official" names who signed, on the install screen and the Plugins screen.
7. **Programs are a third case, not a trust level.** The client's programs ([0006](0006-programs-and-shade-desk.md)
   point 2) run in containers, so the container isolates them, not `workerd`.
   1. An admin still approves and starts each one, and it reaches SHADE only with its program token on the
      capability-scoped API. The approval keeps its own ceremony, no longer borrowed from plugins.
   2. A program runs in a plain container with its limits and confinement; gVisor goes, since a program may be in
      any language and the admin who approves it knows what is added. No program is called trusted, and the host's
      records change with it, as does the programs row of [0004](0004-an-instance.md)'s threat model.
   - *As built (16 December 2026):* the `trusted` flag and `isolation` are gone from SHADE's `programHost` registrations
     (`kernel/ports.ts`, `modules/programs/programs/server/host.ts` and `memory-host.ts`, the API's adapter and the tests); a
     registration is `{ declaration }` only, and shade-programs runs every program in a plain container as a non-root
     user (shade-programs#34, plus the non-root run flag).*
8. **Security at the data boundary.**
   1. No module gets the raw database client; the architecture test makes the import impossible. Every request and
      job gets a scoped data handle carrying the actor, their capabilities and a tenant (point 12).
   2. A module declares the policies of its own entities, and every read and write goes through them. Postgres
      row-level security sits underneath, so a bug in one policy cannot open another module's data.
      - 8.2.1. *As built (3 December 2026).* Each table has one owner: the module whose part lists it in its
        `feature.ts` (`kernel` for the kernel's own, `package:<name>` for a plugin's), and Postgres passes a statement
        on it only when the scoped handle runs it as that owner in the one tenant. Another owner reaches it only where
        the table's part declares it (`policies`: the table, the owner, the verbs and why), and the kernel opens a
        plugin's tables to the plugin manager (read and delete: the uninstall's backup, the export, the clean-up), its
        collection tables to content, an account scope or profile table, or one whose rows go with an organisation, to
        accounts, and the tables a plugin's `keptVersions` names to content, for select. `contacts` is opened for
        select to each plugin whose tables refer to it. A plugin reads accounts only through two narrow views the
        owner makes in the same step, `accounts_for_packages` (`id`, `email`) and `organisation_members_for_packages`
        (`organisation_id`, `account_id`), with `security_barrier`: they show rows to a plugin whose tables refer to
        accounts or organisations, none to any other owner, and no role but the owner writes through them; a column
        grant could not do it, since every owner runs as the one running role. A third, `entry_trash_for_packages`
        (`collection`, `entry_id`), shows the trash to a plugin with collections for the SDK's `notInTrash`, which is
        what `trashedEntryIds` already answers any plugin. Core functions that work on a plugin's own rows for it (a
        lifecycle's `move`, `publishMany`'s `around`) run those statements as that plugin. The owner writes the policies
        after core's and plugins' migrations, anew from the declarations each time, never into the migration history.
        Deny by default: a table nobody declares gets row-level security and no policy, a statement run without the
        handle sees and writes nothing, and every container refuses to start while a guarded table has row-level
        security off (`doctor` says which). The search index alone is left open to every owner: its policy made search
        more than four times slower, and the search service, its only door, checks owner and tenant itself; the
        architecture test keeps that list from growing. Row-level security guards against a bug in a module, not
        against hostile code: anything in the API's process, a trusted plugin included, could set another owner
        itself ([0011](0011-trusted-and-untrusted-modules.md) point 1).
   3. The permission model of [0010](0010-permissions.md) moves into the kernel as it is, reshaped, never doubled. A
      capability check costs at most one query a request, cached for the request.
9. **Audit and refusals hear the bus.**
   1. The audit log and the refusal recorder ([0018](0018-errors-alerts-and-security-testing.md) point 6) become
      subscribers of the bus instead of calls each feature must remember. Outgoing webhooks stay one subscriber.
      **Built 16 December 2026 (RS4d):** a refusal is `kernel.refusal.recorded`, an immediate-only, core-only event
      outside any transaction (`emitImmediate`, a new kernel function for events with no change to commit with) —
      never stored in `events`, never durable, never heard by a plugin or a webhook, never part of a chain. The
      kernel's `recordRefusal` (in `kernel/events/refusals.ts`) emits it and is the one recorder; the audit module's
      immediate subscriber applies the window rule (one entry for the first refusal of a subject in its window, the
      marker on the counters port) and the errors module's keeps the surge counts per account and plugin per hour
      for the alert rules. Recording never throws and never changes the answer: a subscriber that fails is logged.
      `recordModuleRefusal` keeps its SDK name and signature and emits the same event.
   2. An audit entry is still written in the transaction of the change it records, before any other subscriber runs,
      so no change commits without it. This amends [0014](0014-one-event-bus-and-realtime.md) point 7 ("the audit log
      is a record, not a bus"). **Built 3 December 2026 (RS4b):** the bus has a third, in-transaction kind of delivery
      (`shade/kernel/events/subscriptions.ts`, `IN_TRANSACTION_SUBSCRIBERS`, holding `audit`; a module or plugin
      registering one is refused at start), `recordAudit` and `recordAuditAlone` live in the kernel
      (`shade/kernel/events/audit.ts`) and emit an audit record on the bus, and the audit module's in-transaction
      subscriber writes `audit_log` in the same transaction. Without that subscriber the kernel refuses the record
      (it throws), never drops it. The kernel's writer port for audit from RS1f is gone: the fault boundary, the module
      switch and the upgrades call the kernel's `recordAudit` like everyone else. **Built 16 December 2026 (RS4c):**
      every core call site imports `recordAudit` from the kernel (`kernel/events/index.ts`; the audit module's front
      door no longer re-exports it, and the architecture test refuses an import of `modules/audit/audit/server/audit.ts`
      outside the audit module), and an event declaration may carry its audit line (`audit: { action, summary(data) }`,
      or `false` with a reason, on `defineEvent` and on a module's `emits`): emitted, the bus records the entry in the
      change's transaction, so the places that both emit and record drop the second call.
10. **Declare an entity once, generate the rest.**
    1. A module declares each entity in Zod; from it come the table, the API routes, the permission names, the admin
       list and form views, the export format and the events. Hand-written code is for behaviour, with escape hatches
       for custom routes, custom admin views and hand-written migrations.
    2. The collection generator ([0008](0008-content.md) point 1) is the start: a collection becomes an entity with
       content's behaviour (drafts, versions, languages, publishing).
    3. A field may declare that it refers to another entity or holds personal data. From that the generator keeps a
       references index, a personal-data index and counters, replacing the referrer scans, privacy's text scans and the
       counts on every write; references then hold data, not only questions ([0008](0008-content.md) point 9).
    4. Admin-defined content types stay closed: developers write declarations, admins don't.
11. **Postgres-only small profile, Redis optional.** (after 0.1.0, unless a measurement before it shows Postgres close
    to Valkey: Valkey stays required for 0.1.0, and this step changes no public SDK name.)
    1. Every port of [0007](0007-postgres-and-redis.md) point 3 gets a Postgres driver: the queue with `SKIP LOCKED`,
       messages and realtime fan-out with `LISTEN/NOTIFY`, the cache in unlogged tables, leases, counters and breakers
       in rows. Rate limits fail closed under both drivers.
    2. Valkey stays an optional driver behind the same ports, chosen by an explicit setting, and the staging instance
       stays on it. The small profile becomes one `all` container and Postgres.
    3. `LISTEN/NOTIFY` needs a session connection, so it does not work behind PgBouncer in transaction mode; the
       supported setups have no pooler, and the docs and `doctor` say so. What a wipe loses
       ([0007](0007-postgres-and-redis.md) point 5) is written down for each driver.
12. **A tenancy seam, not tenancy.** One instance stays one business ([0004](0004-an-instance.md) point 1). The scoped
    data handle carries a tenant from the start, leaving room for a schema per tenant later without touching module
    code, but exactly one tenant is enforced. No tenant management, routing or billing. Organisations
    ([0009](0009-signing-in.md) points 21 and 22) group accounts inside the one tenant; they are never tenants.
    As built (3 December 2026): the tenant is a setting the handle carries, `main`, not a column; the handle refuses
    any other, and every table's policies check it again, so a statement naming another tenant, or none, is refused
    by Postgres too.
13. **What stays the same.** Node, TypeScript, pnpm, Zod 4, Drizzle over postgres.js, PostgreSQL 18, Hono, the Nuxt
    admin with Nuxt UI, Better Auth, `workerd`, one image with the `admin`, `public`, `worker` and `all` roles (only
    `admin` migrates), the plugins' own repositories and packages, Apache-2.0, the readable export, Dutch and English,
    and every security, privacy and backup feature. No feature is removed.
14. **How it is built.**
    1. In steps, each leaving every test green, browser and accessibility suites included: the kernel and its
       architecture test, the permission model, the scoped data handle, the bus with audit and refusals, the entity
       declarations, release signing with the catalogue and the flavours, the Postgres drivers, then the modules ported,
       the website flavour first with a full run and restore drill on the staging instance before the rest. Each step
       amends the records it changes in its own pull request.
    2. The scoped data handle may cost at most 10% on the content API and the site pages, measured against the
       baseline; past that the work stops and the trade-off goes to Dimitri. The security scans and the penetration
       test ([0018](0018-errors-alerts-and-security-testing.md) points 9 and 10) run against the restructured code.
15. **One concept: the module.** Whatever adds behaviour to SHADE is a module: core's modules, the business and country
    modules, the official packages and a client's own (Dimitri, 3 December 2026). Point 4 holds as "official modules
    stay installed packages", [0011](0011-trusted-and-untrusted-modules.md) point 3 as "a built-in module never names an
    installed one", [0010](0010-permissions.md) point 26 as a rule between modules. Programs are not modules (point 7).
    1. **Three properties, not kinds.** *Source*: built in (in the image) or installed (a package). *Required*: always
       on, for built-in modules only (point 3). *Trust*: trusted or untrusted, for installed modules only, in
       [0011](0011-trusted-and-untrusted-modules.md) point 1's words; owners' text alone may say an untrusted module
       "runs in a sandbox", a narrow exception to its words to avoid, never a name.
    2. **Source decides authority, never trust.** A built-in module acts as the system actor with only the system
       grants it declares. An installed one acts as `package:<name>` under the ceiling [0010](0010-permissions.md)
       point 4 gives plugins (the classes they may never hold), even when official and trusted; its admin text may read
       "<Name> (installed module)". Neither ever acts as the other.
    3. **Three edges stay apart.** `needs`: the front doors a built-in part imports; `requires`: the modules one can't
       run without (installed ones with a range within one major); grants (capabilities and `uses`): what installed
       code may do, agreed on the consent screen. No cycles; an always-on module requires only always-on ones, a
       built-in one never an installed one.
    4. **Enabling cascades; disabling is refused.** Enabling also switches on what a module requires, shown first, all
       or nothing, refused naming any setup missing (this amends [0012](0012-the-module-sdk-and-how-modules-connect.md)
       point 10, which refused the switch-on). Disabling is refused while an enabled module requires it, naming them; a
       module may guard its own switch-off, as `business` does for fiscal records (point 3.1).
    5. **Off never stops privacy or retention.** A module switched off or paused keeps its tables, and privacy's look-up
       and erasure and retention's purge still run over its data, built in or installed.
    6. **The module manager is the module `packages`.** It installs, checks, approves and removes installed modules.
    7. **A flavour signs its resolved list.** The release job resolves a flavour into one list of modules (each
       installed one with its exact version and hash, in requirement order) and signs it with the release key; the
       instance checks it again at install and fetches nothing it doesn't name (point 5).
    8. **The words change later.** "Plugin" stops naming anything of SHADE's: repositories `shade-module-<name>`, the SDK
       `@shadestack/module-sdk`, official modules `@shadestack/module-<name>`, the files `.shade-module.json` and
       `module.mjs`, the principal `package:<name>` for `plugin:<name>` ([0011](0011-trusted-and-untrusted-modules.md)
       points 16 and 17), "module" in Dutch too; "package", "signed", "approved" and "official" keep their meanings. It
       lands with the second migration squash, before anything is published, amending the records the Status line names;
       until then the code, the SDK and the records say plugin, but for the operator's install command,
       `shade module install`, a subcommand of the server's `shade` script from the start; authors keep a separate tool
       (`shade-plugin`, then `shade-module`).

## Rejected alternatives
- **Keep the layers and add flavours on top**: a flavour would still be a list of plugins over a core that holds every
  part, and the parts it leaves out would still run their code.
- **Build the official plugins into the image**: every instance would carry a shop and a booking system it never uses,
  and an official plugin's fix would wait for a new image. The image stays minimal (Dimitri, 2 December 2026).
- **Ship the official packages in the image**: the same weight, and a package then updates only with the image.
- **Decide trust by where a package comes from**: a download address can be spoofed or mirrored; a signature checked
  against keys in the image cannot.
- **Drop the operator's keys and approval**: a client's own server plugin would then have no way to run, and the
  sandbox can't carry everything a client's system needs yet.
- **Check every package against an online registry at each start**: SHADE needs no outside service to run
  ([0001](0001-what-shade-is.md) point 10), and an instance offline must keep its plugins.
- **Give programs a trust level**: a container is a different boundary from `workerd`, and calling it trusted would
  give the word two meanings again.
- **Write audit entries after the commit, as an ordinary durable subscriber**: a crash between the commit and the
  delivery would leave a change without its entry for a while; the audit trail must never lag the change.
- **Drop Redis outright**: busier instances need it for counters and fan-out, and the staging instance already runs it.
- **Multi-tenancy now**: one instance is one business; the seam costs one field, tenancy would cost every module.
- **Generate behaviour too**: rules that differ per entity belong in code a person reviews, not in a declaration.
- **One rewrite**: every step ships with its tests, and the website flavour runs on staging before anything else moves.

## Threat model
| Threat | Answer | Test |
|---|---|---|
| A module reads or writes another module's data, or any data, with the raw client | Modules never get the client; the architecture test refuses the import; row-level security on every table | The import and `.$client`: `test/scripts/architecture/architecture.test.ts` ("the scoped database handle rule"); `shade/test/kernel/upgrades/row-security.test.ts`: "lets an unscoped statement and another tenant see and write nothing, and the running role not write the migration history" |
| A bug in one module's policy opens another module's rows | Postgres row-level security underneath, by module and tenant, opened only by a declaration | `shade/test/kernel/upgrades/row-security.test.ts`: "gives every table of core the policies its declarations say, as the committed snapshot does", "opens a table to another owner only for the verbs declared, and shuts it again when the declaration goes"; the declarations: `architecture.test.ts`, "finds row-level policies on a table the part does not own and an unguarded table nobody listed" |
| A plugin reads an account's password, sessions or other columns | Plugins get no policy on `accounts` or `organisation_members`; two narrow views show only the ids and the address, only to plugins whose tables refer to accounts or organisations, and only their owner writes through them; `doctor` checks their columns, barrier and writers | `shade/test/kernel/upgrades/row-security.test.ts`: "shows the narrow views of accounts to a plugin whose tables refer to them, and nothing else to anyone"; `apps/api/test/console/doctor.database.test.ts` |
| A table is left without row-level security | Every container's start refuses it and `doctor` names it | `row-security.test.ts`: "leaves no table of the schema without row-level security"; `apps/api/test/console/doctor.database.test.ts` |
| A forged or altered catalogue, flavour or package | The index and every flavour are signed by the release key, every package by its signer and matched to the index's hash; one that fails is refused | To be built (today's package signatures: `shade/test/kernel/modules/trust.test.ts`) |
| An older, vulnerable official version is offered again | The revocation list names its hash, and a list only adds; install refuses a version outside the flavour's range | To be built |
| The release key leaks | Only the backup key can revoke the main key, and the main key can never revoke the backup; the next release and the catalogue's list carry the revocation | To be built |
| The catalogue fetch tells someone about the instance, or reaches the server's network | A fixed address with nothing about the instance in it, through the kernel's outbound guard; bare makes no call | To be built |
| A flavour's sample content brings personal data | Sample content is neutral and checked by the release, and is ordinary content the owner can delete | To be built |
| A client's server package runs in-process unsigned and unapproved | Refused at install and at every start, as today | `shade/test/kernel/modules/trust.test.ts` |
| A sandbox package reaches past its capabilities | The gate and the host API, as today ([0011](0011-trusted-and-untrusted-modules.md) point 7) | The sandbox tests in `apps/api/test/sandbox` |
| A change commits without its audit entry once audit hears the bus | The audit row is written in the change's transaction, before the commit | To be built |
| A tenant other than the one is named, or none | The handle refuses any tenant but the instance's, and row-level security checks it again | The handle: `shade/test/kernel/data/scoped.test.ts` ("refuses a tenant other than the one, and an owner that is no module or plugin"); Postgres: `shade/test/kernel/upgrades/row-security.test.ts`, "lets an unscoped statement and another tenant see and write nothing, and the running role not write the migration history" |
| The fault boundary stops pausing, alerting or auditing once it names no module | The errors part sets its two ports and the audit part its writer when they load; without them the round and `pauseModule` refuse, never run unseen; a pause is stored in Postgres and read again after Redis comes back | `shade/test/kernel/modules/fault-boundary.test.ts`: "pauses a failing module through the ports: the errors part's count in, its alert out"; `shade/test/kernel/modules/module-switches.test.ts`: "never pauses unaudited: without the audit part's writer it refuses and stores nothing", "pauses a switchable module as the system: stored with why, audited, announced and followed by every container" |
| Switching a module off drops a client's data | Switching a module off keeps its tables and rows, as the module switch does today | To be built (today's switch: `shade/test/kernel/module-switch.test.ts`) |
| Rate limits let a burst through on the Postgres driver | Counters fail closed under both drivers, held by the ports' one contract test | To be built |
| A blanked setting switches drivers without anyone asking | The driver is an explicit setting; a missing or unknown one stops the start | To be built |
| Realtime or the containers' messages stop silently behind a pooler | `doctor` checks that `LISTEN` works; the docs name the supported setups | To be built |
| A program acts as anything but itself | Its token, its declared actions, the content and data APIs only ([0006](0006-programs-and-shade-desk.md) point 2.5) | The programs tests in `shade/test/modules/programs/server` |
| An installed module, official and trusted, acts with a built-in module's authority | Source decides: it acts as its own principal under the ceiling of [0010](0010-permissions.md) point 4, never as the system actor (point 15.2) | Today's ceiling for plugins: `shade/test/kernel/permissions.test.ts`, "hold exactly what their plugin was granted, and never what stays with admins"; the source rule to be built |

## Revisit when
- The image's size or start time grows past what a small server holds ([0004](0004-an-instance.md) point 10).
- The release key has to be replaced, or the catalogue's host changes.
- A client asks for a private catalogue of its own plugins.
- A client asks for several businesses in one instance.
- A client's program needs a stronger boundary than a plain container gives.
- The scoped data handle's cost passes 10% on the content API or the site pages.
- The host API can carry everything an official plugin needs, so official plugins could run in the sandbox.
