# 0007 — Plugins are trusted or untrusted

**Status: Accepted** (21 October 2026). Built. Consolidates how plugins reach an instance and how far they are
trusted: old records 0044 (installed plugins), 0034 and 0040 (the sandbox, signatures, blocks and admin pages), 0011
(switching on and off, settings, the guided turn-off, uninstall), 0031 points 1 and 2 (the SDK and the native and
sandboxed kinds, EmDash as prior art), with old 0050's "What this is not", old 0053 point 8, old 0055 point 2, old 0056
point 9, old 0057 point 6 and old 0017's amendment (clients get plugins).

## Context
A client's system is SHADE, the official plugins it needs and a plugin of its own ([0001](0001-what-shade-is.md)).
Plugins started as a catalog built into every image and switched on and off by admins. Then every plugin became a
package installed per instance, so a client owns the code made for them; a package signed by a trusted key runs inside
the API and can do anything the API's process can. Beside it, plugins an admin uploads run in a `workerd` sandbox with
a few capabilities. The old records named these two kinds three ways: native and sandboxed, signed and unsigned,
installed and uploaded.

Why uploads are allowed at all (old 0031, Dimitri): SHADE is self-hosted. Owners should choose what they run, with
SHADE regulating what custom plugins can do. An SDK alone cannot enforce that: a plugin in the API's process could
import a database driver, read the environment or the disk. So code nobody reviewed runs in a separate process behind a
gate, and trusted code is signed or approved.

Dimitri chose (20 October 2026) to name them by what they are given:
- **trusted**: runs in the API's process and can do anything that process can;
- **untrusted**: runs in the sandbox (the `workerd` runtime) with only what it was given.

Whether a plugin is trusted rests on two facts about its package: it is **signed** by a key the operator trusts, or
**approved** by an admin. Those are facts, never names of a kind.

What changed against the old records:
- A signature is one way to become trusted. The other is an admin approval flow the operator switches on per instance
  (point 6). Signing alone no longer defines the kind.
- Trust is the operator's: whoever runs the instance sets the trusted keys, and none is trusted by default. The public
  key that signs the official plugins is published in the docs; an operator may trust it, or build a plugin from its
  source and sign it with a key of their own ([0057](0057-an-open-project-for-the-business.md) point 4.2). Nothing in
  core assumes RG Digital or Coolify ([0002](0002-an-instance-anywhere-docker-runs.md)).
- Old 0044 point 3 said an unsigned package runs sandboxed. It does not: a package's Node code cannot be sandboxed, so
  an unsigned, unapproved package is not run at all, and only sandbox packages (format 1) are untrusted (point 1).
- Old 0034 and old 0040 let a sandbox package declare blocks built from SHADE's blocks. The block system is gone
  ([0014](0014-pages-are-a-typed-node-tree.md)); what plugins show on a site comes as starter components, as data
  ([0013](0013-website-editing-is-an-official-plugin.md)).
- What a plugin may do is one capabilities declaration ([0008](0008-one-capabilities-declaration.md)), replacing the
  sandbox's three capabilities and the signed abilities list. This record keeps how plugins arrive and run.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): trusted and
  untrusted are the only names of the two kinds (was signed and unsigned, native and sandboxed, installed and uploaded,
  "full access"); **sandbox package** (format 1, was "plugin file") and **server package** (format 2, was "package");
  "the sandbox" is only the runtime; `schedules` (was `jobs`); `kv` (was key-value storage); user routes and user roles
  (was visitor routes and visitor groups); team members (was editors).
- The plugin switch, custom roles and the sandbox reload are announced between containers through Redis instead of
  polling ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). Plugin data
  stays in Postgres; the old idea of a SQLite file per sandboxed plugin is dropped there.

## Decision
1. **Two kinds of plugin.**
   - **Trusted**: a server package that a trusted key signed (point 5) or that an admin approved (point 6). It runs
     inside the API's process, with its own tables and migrations, routes, schedules, the events it hears, admin screens, collections,
     a site part (`head`), contributions to other plugins, MCP tools and core's capabilities. Its declaration
     ([0008](0008-one-capabilities-declaration.md)) bounds what core grants it (`uses`, what it may do acting as itself,
     its hosts on the SDK's fetch), not what its code can technically do: it can do anything the API's process can, and
     the consent screen says plainly that it can read and change everything.
   - **Untrusted**: a sandbox package, written for the sandbox and run in `workerd` behind a gate (point 7). It reaches
     only what its declaration lists and the admin approved.
   - A server package that is neither signed by a trusted key nor approved does not run: there is no way to run a
     server package's Node code in the sandbox. A sandbox package is always untrusted, whoever signed it.
   - **SHADE works trust out, never the plugin.** `trustOf` (`shade/kernel/plugins/trust.ts`) decides from the package
     and the instance's state only (its format, its signature against the trusted keys, the approvals, a development
     folder), at install and at every start. Nothing a plugin writes is read for it: a manifest, sandbox package or
     server package with a `trust`, `trusted` or `approval` key is refused (`trustClaimProblems`, beside the strict
     schemas).
2. **Every plugin is installed; none is built in.** A plugin is one package file, installed on an instance in the admin
   (or by the operator). The official plugins are server packages like any other; a fresh instance has none.
   - A server package (format 2, `<name>-<version>.shade-plugin.json`, made by `shade-plugin build`) holds: its server
     code, one bundled ES module (`plugin.mjs`) loaded by the API on the instance's own SDK, `zod` and `drizzle-orm`
     (`SHARED_MODULES`, through a Node resolve hook; a package importing other modules SHADE doesn't share is left out,
     reason `modules`); its SQL migrations, applied on install and update, only adding (removing a plugin keeps its
     tables until an admin deletes its data); its collections' generated tables
     ([0005](0005-collections-fields-languages-and-media.md)); its admin screens, compiled ahead to ES modules that take
     the admin's Vue, components and composables from the host, with its own scoped stylesheet
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)); its site and shared sources, which the frontends'
     build fetches; its texts in both languages (`labels.nl.json`, `errors.nl.json`, its admin texts, the name of its
     email source); its declaration, signed with the rest.
   - Installs, updates and removals take effect after a restart the admin asks for. A plugin is updated on its own,
     without a new SHADE image, in the same waves as SHADE's updates ([0002](0002-an-instance-anywhere-docker-runs.md)).
   - A server package says which SHADE versions it works with (`shade`); SHADE refuses one made for another version. Its
     versions, the SDK's promise and plugins that require plugins are in
     [0009](0009-the-sdk-contract-and-where-plugins-appear.md).
   - At start the API loads what still checks out and leaves out the rest, with the reason on the Plugins screen and in
     the log (`invalid`, `signature`, `approval` for an approved package whose approval no longer holds, `shade`,
     `modules`, `capabilities`, `requires`), so one bad package never stops an instance.
3. **Core never knows a plugin.** No code, table, migration, text, build step or test of core names a plugin or reaches
   into a plugin's folder; core only offers the manifest parts any plugin fills. A plugin brings its collections'
   tables, its texts, its styles and its tests (unit and Postgres tests with `@shadestack/plugin-sdk/testing`, browser
   tests that install the package on a test instance). Core's tests use fixture plugins
   (`shade/test/testing/fixtures/plugins`: `content-probe`, `dev-probe`, `entry-probe`, `lead-probe`, `loader-test`,
   `package-probe`, `process-probe`, `slot-probe`, `task-probe`, `test-consent`, `user-probe`), never a real one.
   `scripts/plugin-names.mjs` keeps it true: an ESLint rule for code and a check of every other file, with the official
   plugins' names and those in the workspace's `plugins/` folder; `website`, an everyday word, is flagged only as the
   plugin names itself (`website-…`, `website_…`, `website.…`, `plugins/website`). Outside a plugin's own folder, a
   plugin's name may only appear in comments. Providers follow the same rule: a provider (a payment provider, an email
   host, a storage service) is named only in its driver and its settings, never in the code that uses the port, so
   another driver replaces it without touching its callers.
   - A plugin's browser tests run on the test instance with the plugin installed: `SHADE_E2E_PLUGINS` names the plugins,
     and `@shadestack/e2e/plugin-config` gives a plugin's Playwright config. `checkPluginTexts` (the SDK's testing
     entry) checks a plugin's texts the way core checks its own.
   - A plugin may not take a name core reserves (`RESERVED_NAMES` in `shade/kernel/plugins/loader.ts`: core's action
     namespaces, parts, built-in collections and URL prefixes, among them the areas for managing plugins under
     `/api/plugins`: `catalog`, `packages`, `uploads`, `capabilities`, `trust`, `approvals`, `processes` and
     `health`). `analytics` left that list when analytics became a plugin (old 0047).
4. **Plugins live in their own repositories, joined in one workspace.** `shade` holds core, the SDK and the fixtures.
   Each official plugin has its own repository under `shadehq-dev` (`shade-plugin-website`, `shade-plugin-commerce`,
   `shade-plugin-appointments`, `shade-plugin-analytics`, …), moved out with its history; a client's plugins live in
   the client's own repository. `shade-workspace` holds them as git submodules with one pnpm workspace, so locally the
   plugins use the SDK straight from `shade/` and one `pnpm dev` runs SHADE with every plugin loaded from its folder.
   While core and the plugins change together, a change lands in every repository it touches at once (one pull request
   each, merged together, the pointers moved with them). Once the SDK is published
   ([0020](0020-releases-licence-and-names.md)), each plugin depends on a published version and is released on its own.
5. **Trusted by a signature.**
   - The operator lists the keys an instance trusts in `SHADE_TRUSTED_PLUGIN_KEYS`: `name=<Ed25519 public key>`,
     separated by commas or lines. No registry, no outside service, no licence check.
   - A package carries `signature: { key, value }`: an Ed25519 signature of the file without its `signature`, as
     canonical JSON (keys sorted), checked with Node's own crypto. A file changed after signing is refused. An unknown
     key or no signature is no trust.
   - At every start each package is checked again against the trusted keys; one that no longer checks out (its key
     removed) is left out with the reason.
   - The signing key is guarded: the private key is never in a repository or on a server; signing happens on one
     machine, or in a CI job with the key as a secret. A leaked key is removed from `SHADE_TRUSTED_PLUGIN_KEYS` on every
     instance and a new one is made. Whoever signs plugins makes a backup key pair from the start, kept offline apart
     from the main key, and every instance trusts both public keys: with the main key lost or leaked, the plugins are
     signed again with the backup at once, without waiting for a new key to be trusted everywhere. Tools:
     `plugin-keys` (a key pair) and `sign-plugin <file> <private key>` in the API's console, and `shade-plugin sign`
     (key from `SHADE_PLUGIN_SIGNING_KEY`).
   - A client who leaves adds their own key and signs their own plugins from then on ([0001](0001-what-shade-is.md)).
   - The Plugins screen shows the instance's trust, for admins (`GET /api/plugins/trust`, `plugins.read`): first, in
     plain words, what trusted and untrusted plugins may do, how many of each kind run and whether untrusted plugins
     are allowed; then, in technical details closed until opened, the keys it trusts by name and fingerprint (the
     first 8 characters of each key's SHA-256, never the key), whether approvals are on, whether development
     folders are loaded, and each approved package's hash.
6. **Trusted by approval.** For operators who don't sign, an approval flow the operator switches
   on per instance: `SHADE_PLUGIN_APPROVAL`, off by default, read only from the environment by `config.ts` (no database
   row and no admin switch, so an admin session can't switch it on). Off, none of `/api/plugins/approvals` exists and
   approved packages are left out at start (reason `approval`). With it on, an admin may install a package no trusted
   key signed (`shade/features/plugin-manager/server/approvals.ts`; the Plugins screen's Approvals panel):
   - the package is uploaded and waits (`plugin_package_pending`, one version per name, audited
     `plugins.approval-requested`); nothing in it runs, and the checks below are worked out from the file alone. A
     sandbox package is never approved: it stays untrusted (point 7);
   - the admin signs in again with their password and with two-factor (a code or a backup code) or a passkey, never the
     password alone. An admin with neither is told to set one up first, and cannot approve until they have. Signing in
     again gives a ticket: 32 random bytes kept in the cache only as their SHA-256, for five minutes, used once, bound
     to the team member, the session and the package's hash. Five attempts per team member a quarter hour; each
     failure is audited (`plugins.approve-failed`). Approving checks the findings, the consent and what the package
     builds on before it takes the ticket (and the consent again under the lock), so a consent item left unticked
     costs no sign-in again;
   - SHADE shows the automated checks: what `shade-plugin build` checks (no environment variables read, no import of the
     SDK's testing entries, only shared modules imported, the code doing no more than its declaration, a stylesheet
     scoped to the plugin), the modules it imports (`importedModules`) and its declaration
     ([0008](0008-one-capabilities-declaration.md));
   - the admin acknowledges each finding of the checks, agrees to its capabilities as at install, and confirms by
     typing the plugin's name;
   - SHADE shows a vulnerability check too: the packages bundled into it (`bundled`, written by `shade-plugin build`)
     against the advisory list shipped with each SHADE release (`advisories.ts`, "as of" its date; "unknown" for a
     package that doesn't list them). It makes no outside call and, like the other checks, it is information. What the
     code does beyond its declaration can't be read without running it, so the screen shows the declaration and every
     start holds the code to it (point 2's `capabilities`);
   - SHADE records the package's hash (SHA-256 of the file's canonical JSON), the approver, the time and the checks
     (`plugin_approvals`), installs it with its approval (`plugin_packages.approval_id`, no signature), audits it
     (`plugins.approve`) and raises the `plugins` security alert to every admin
     ([0019](0019-errors-alerts-and-security-testing.md)). It runs after the next restart, like a signed package.
   - An admin may revoke an approval (`plugins.revoke`, the same alert): the plugin is switched off at once in every
     container (its processes and schedules stop with it), can't be switched on again, and is left out at the next start.

   Any change to the code makes it untrusted until approved again: a package whose hash is not approved and that no
   trusted key signed is left out at start. The approved version keeps running until the new one is approved. **The
   checks are information, not a sandbox.** They catch mistakes and show what the code says it does; they do not stop
   code that sets out to do more. Approving makes the package trusted, as signing does.
7. **Untrusted plugins run in the sandbox.**
   - **The sandbox package**: one JSON file, `<name>.shade-plugin.json` (format 1): `name` (kebab-case, not a trusted
     plugin's name), `version`, `description`, `author`, its declaration (its hosts among it), `settings` in SHADE's
     settings format with `secrets`, `routes` (`{ method, path, auth: 'public' | 'session', rateLimit }`),
     `formatVersion: 2` (the only version read; version 1's `hooks` were removed in batch K2), `on` (the catalog events it hears, with the `subscribe` capability, each in its ids view at
     `POST /__shade/events/<name>`; [0051](0051-one-event-bus.md)), `adminPages`, what it hands other plugins
     (`contributes`, plain JSON), and `code`: one ES module in the Workers format
     (`export default { fetch(request, env) }`), which may import `shade`, a small module SHADE adds (`connect(env)`),
     to call SHADE.
   - **The runtime**: `workerd` (Apache-2.0), one child process per plugin, started only while at least one untrusted
     plugin is on, in every container role, the worker's included, so the events a schedule causes (a scheduled publish) reach
     untrusted plugins there as on the admin ([0002](0002-an-instance-anywhere-docker-runs.md) point 3). Each plugin
     listens on its own port on 127.0.0.1 and answers only SHADE. It has no `process`, no file system and no
     environment; it is started with only what `workerd` needs, never the API's secrets.
   - **Its only way out is a gate**: a second, SHADE-written worker is both its `SHADE` binding and its
     `globalOutbound`. The gate adds the plugin's identity and a random token per start that the plugin never sees, and
     sends everything to the API's **bridge** on 127.0.0.1: `/rpc` for calls into SHADE, each checked against what the
     admin approved; `/egress` for its `fetch`, only to its declared hosts, over https, with a time and size limit.
     Hosts are public host names, never IP addresses or names of the local network. The egress also resolves the host
     itself, refuses it when any of its addresses is inside the server's network (private, loopback, link-local and the
     cloud metadata service, carrier-grade NAT, unique-local, multicast, reserved, in IPv4 or IPv6, mapped forms
     included), connects to the address it checked, and follows redirects itself, at most five, each checked like the
     first: the same rules as a trusted plugin's `pluginFetch` ([0008](0008-one-capabilities-declaration.md) point 3). A
     refusal is counted for the plugin.
   - **What it gets**: its own `kv` storage (in Postgres), its own settings with secrets, and what its declaration
     allows: reading published content and the read models of plugins by their path, emailing the instance's admins
     (never other addresses, so no spam or phishing in the client's name), calling its hosts, live updates of its public
     GET routes, notifications to the instance's admins ([0008](0008-one-capabilities-declaration.md) point 12), and
     admin pages described with fields.
   - **Contributions, as data**: what it hands other plugins (`contributes`, such as starter components for the
     website editor, [0013](0013-website-editing-is-an-official-plugin.md)) is plain JSON under a plugin's name and a
     key, checked for shape by the loader and for content by the receiver, so no plugin code reaches visitors.
   - **Admin pages described with fields**: a slug, a title in Dutch and English, an icon and fields, rendered by SHADE
     as a form under the plugin's sidebar group, for admins only, saved into the plugin's kv under the page's slug.
     No plugin code runs in the admin.
   - **What it does not get**: writing content, drafts, team members or user accounts, form submissions, orders or any
     personal data, user routes, user roles, `uses`, `requires` and `shares`, admin parts in Vue, and the event
     `errors.error.reported`. Private files, outgoing webhooks and the job queue stay with trusted plugins
     ([0008](0008-one-capabilities-declaration.md) point 12). Schedules run in its sandbox, at most 5, never more
     often than every 15 minutes ([0008](0008-one-capabilities-declaration.md) point 11). A later decision may open another of these as a
     capability of its own (old 0034's "later" list named writing content and jobs); never what a trusted plugin can do.
     Its `on` events carry ids only, an entry's only for a collection with a public API.
   - **Decided by its capabilities** (16 November 2026, batch B4a of [0049](0049-what-belongs-in-core.md) point 7):
     what an untrusted plugin may have is one property of each capability
     ([0008](0008-one-capabilities-declaration.md) point 1), not a second path through the manifest. Its parts are
     allowed when each capability they need (the lines they give) is one an untrusted plugin may have, within its
     limits, so a user route, a socket or a read model is refused by its capability. Parts that need no capability
     stay open (who it is, its declaration, settings, health check and contributions; Dimitri, 16 November
     2026); any other part, and one that gives no lines, is refused, deny by default.
   - **Its routes**: public ones under `/api/v1/user/<name>/…`, each with a rate limit; session ones under
     `/api/plugins/<name>/…`, which get the team member's id and role.
   - **Limits**: 10 seconds per call into the plugin, 1 MB per bridge call, a rate limit per plugin on the bridge. Each
     process's V8 heap is capped through `workerd`'s `v8Flags` (`--max-old-space-size`, `SANDBOX_MEMORY_MB`, 128 by
     default). A watchdog in the API reads each process's CPU time and resident memory every few seconds (Linux `/proc`,
     where the image runs): over `SANDBOX_CPU_PERCENT` of one core averaged over a minute (50 by default), or resident
     memory over twice the heap cap, the process is stopped and the plugin switched off, with the reason on the Plugins
     screen ("Stopped: it used too much CPU"), in the audit log (`plugins.limit`) and in a security alert. On Windows
     and macOS (development) only the heap cap applies. A stopped process gets 3 seconds after SIGTERM, then SIGKILL. A
     process that stops by itself goes to the error log as source `sandbox`, once: that container does not start it
     again until its code changes or it is switched off and on. One that never came up (it failed to start) is tried
     again at each re-read, and logged once until it starts.
   - **Upload and consent**: off by default. The Plugins screen's switch for untrusted plugins ("Allow untrusted
     plugins"), for admins, with a warning; without it, uploads are refused. Upload, consent (the declaration in plain
     words, Dutch and English), confirm by typing the name; installed switched off, then switched on. An update asking
     for more asks again. Removing deletes the plugin, its settings and what core keeps for it (its kv and its planned
     notifications to the admins, through the same list an uninstall uses, point 8) after a typed confirmation, with an
     export of its kv offered first. Every step is audited.
   - A sandbox package may carry a signature too, made the same way. One signed by a trusted key installs while uploads
     are off, and the consent says who signed it; it still runs in the sandbox, untrusted, and consent is still asked: a
     signature says who made it, not what it may do. A key the instance doesn't trust counts as unsigned, and the
     consent screen says so. An update of such a plugin that is unsigned, or signed by another key, counts as unsigned
     and is warned about.
   - The Plugins screen gives every plugin a trust badge, as SHADE worked it out, in plain words: *Trusted* or
     *Untrusted*. Tapped or clicked, it says in one sentence what that means, and who signed or approved the package
     where that is known (a signed sandbox package stays untrusted). A plugin that needs more memory than its cap runs
     out of memory in its own process only; the API and other plugins carry on.
   - Installing, switching or removing one reloads the sandbox in that process; the other containers follow at once,
     told through Redis (the `sandbox` and `plugins` messages,
     [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3). A plugin the watchdog stops is
     switched off the same way, so it stops in every container. Untrusted plugins don't wait for the 60-second safety
     re-read of the rest: every container compares the untrusted plugins' switch and versions with Postgres every 5
     seconds, in one small query, and reloads its sandbox only when they changed, so a stop or switch reaches every
     container within 5 seconds even when its message is lost.
8. **Lifecycle, for both kinds.**
   - **On and off at runtime**, by admins (`plugins.manage`). A `plugins` row holds each plugin's state and settings; no
     row means off. No rebuild and no migration at switch time.
   - **Off means unreachable, enforced on the server**: routes answer 404; schedules and AI tools stop, the events it hears wait; its
     permissions are refused (`can` refuses actions of plugins that are off, for admins too); its admin pages, sidebar
     entries and parts are hidden. The switch (`shade/kernel/plugins/switch.ts`) is browser-safe: the server sets it
     from the `plugins` table, the admin from the catalog endpoint; because `can` refuses, sidebar entries and plugin
     collections disappear without checks of their own. Item pages of a switched-off plugin's collections leave the
     site: their templates are skipped, so a build never trips over a collection it may not read
     ([0013](0013-website-editing-is-an-official-plugin.md)). The site rebuilds when a plugin that shows anything there
     is switched (a head part, collections, user routes). Switching is serialised by a Postgres advisory lock
     (`shade:plugins`), which it keeps: it guards a transaction on records, not work in flight
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). So a plugin and one it requires cannot be
     switched off together.
   - **Settings**: the manifest declares a schema; the admin generates the form with the standard field components.
     Values are stored in `plugins.settings`; secrets in `plugins.secrets`, sealed with AES-256-GCM, the key derived
     from `APP_SECRET` through HKDF (`shade/kernel/vault.ts`, `ctx.vault`). A secret is sent once and never returned;
     leaving it out keeps it, `null` clears it. A plugin with incomplete settings shows "Needs setup" and cannot be
     switched on. A plugin reads its own settings only ([0008](0008-one-capabilities-declaration.md)).
   - **Hooks**: `onEnable`, `onDisable`, and `onUninstall` (after the backup, before the data goes; throwing stops the
     uninstall).
   - **Turning a plugin off is a guided flow** (`shade/features/plugin-manager/server/turn-off.ts`): (1) an impact
     report: its collections' entries and public item pages in every language, open business it reports (unpaid orders,
     upcoming bookings), plugins that require it, and the data kept, with counts; (2) its guards, which can block
     (bookings in the next 24 hours) or warn, a failing guard counting as blocking; (3) temporary redirects (302) for
     its item pages while it is off, removed when it is on again; (4) an optional export of its data; (5) no typed
     name: its data is kept, so only uninstalling asks for it; (6) carrying it out: everything of it stops, redirects
     go live, the site rebuilds, an audit entry records the choices, other admins are emailed in their own language
     when email is set up; (7) afterwards "Off, data kept", with turn on again, export or uninstall. A plain switch off
     takes the same path.
   - **Uninstall** is the only destructive step, and needs `plugins.manage`. It is refused while the plugin is on, or
     while a plugin that requires it is on. A backup comes first: a JSON copy of its settings without
     secrets, its tables, its collections' entries and what core keeps for it, in `plugin_backups` in the same database
     (not a full database backup), which admins can download or delete and are asked to delete when no longer needed,
     since it may hold personal data. The backup reads the collections without the plugin's own permissions, which are
     refused while it is off. Then `onUninstall` runs, its tables are truncated and its entries deleted (versions and
     translations follow); the tables stay, empty. What core keeps for it is forgotten in the same transaction, each
     feature saying how (`registerPluginOwnedData`, `shade/kernel/plugins/owned-data.ts`): its kv, private files,
     calendars and bookings, planned notifications, queued jobs not finished, who has its user roles and the forms
     connected to it. Its payments (bookkeeping records with their own legal period) and its webhook deliveries (the
     delivery log, purged by its retention) are kept, as the audit log is. Its name is typed again.
   - Privacy requests (find, export, erase a user's or visitor's data) reach plugins that are off too
     ([0018](0018-privacy-and-the-european-market.md)).
9. **The SDK is a contract, not a sandbox.** `@shadestack/plugin-sdk` is the one entry a plugin imports; behind it core
   can change ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). In the words of the old record, kept as they
   were: "A trusted plugin (decision old 0044) runs inside the API's process with full access: it could import core's
   files or read memory. The SDK's surface is the contract and keeps honest code from reaching too far by accident; it
   is not a sandbox. Untrusted code runs as an uploaded plugin, in its own process (decisions old 0034, old 0040)."
   The quotation keeps its old words: "full access" there means trusted, "an uploaded plugin" untrusted. Against
   trusted code that sets out to get around SHADE's checks, the defence is who may sign or approve, and the review
   before. The same holds for its outgoing calls: `pluginFetch` is the documented, required way, and
   SHADE enforces its rules on every call through it; a trusted plugin that calls Node's `fetch` or `node:https`
   itself is not stopped. `shade-plugin build` warns its author, and the approval checks show an admin the calls of
   the global `fetch` and the network modules a package imports. That is a convention made visible, not a wall.
   Middleware is the same: the manifest has no part for it (`server` takes only routes, under the plugin's own prefix),
   and the loader refuses a key it doesn't know, so no plugin adds checks or changes to core's requests through SHADE.
   A trusted plugin could still patch the API's process from its own code; that freedom is kept on purpose (14
   November 2026).

10. **A plugin catalogue for the first run.** The operator may put a folder of plugin packages in the image
   (`SHADE_PLUGIN_CATALOGUE`): one `<name>.json` per package and `purposes.json`, which names what a site may be for,
   the packages each purpose preselects and the packages always offered. While no plugin is installed, the admin's
   dashboard leads an admin to a first-run step (`/setup`) that asks what the site is for, preselects those packages
   and lets the admin change them. Each chosen package then goes the way a manual upload of its file goes, one at a
   time, after the chosen ones it requires: the same check, consent screen and trust, so an untrusted package shows as
   it would on upload, never hidden. Skipping, or going through it, ends the step for good (`plugin_setup`). Core
   reads only the folder (no outside call) and names no plugin: the names and the purposes' texts are the
   catalogue's. The SHADE workspace's release step builds the catalogue from the official plugins' signed packages
   (`scripts/plugin-catalogue.mjs`: content, a shop and bookings, with one package always offered; the plan's "Decided ahead",
   row Release, 18 November 2026), not yet wired into a release (batch RL1, 24 November 2026).

**Prior art: Cloudflare's EmDash** (MIT, Astro-based, 1.0 in September 2026), which also runs on Node without
Cloudflare's services: native plugins in the main process with full access, shipped with a redeploy; sandboxed plugins
installed from the admin with only the capabilities approved in a consent dialog (new ones in an update approved again),
in `workerd` as a child process, reaching EmDash only through a bridge that checks every call, outgoing requests only to
listed hosts, no database access (their own collections and key-value storage), admin screens described in JSON, only
native plugins rendering on the site, and plugins from signed registry records. Its Node runner had no CPU or memory
caps (a 30-second wall time). SHADE took the split, the runtime and the bridge, and differs where noted: storage through
SHADE, admin pages from SHADE's own field definitions, nothing of a plugin on the site but data, and caps per process. EmDash's
registry is on the AT Protocol, its admin JSON is Block Kit, and on Cloudflare its sandbox runs in Dynamic Workers.

## Rejected alternatives
- **A catalog built into every image.** Every client got every plugin's code, a client could not own the code made for
  them, and nobody else could ship a plugin. Replaced by installed packages.
- **Unsigned uploads that can do anything, as WordPress has.** Reaching the database and the vault's secrets from code
  nobody reviewed is WordPress's main security problem. Trusted code is signed or approved.
- **Isolating plugins with a Postgres role and schema each, a Node permission-model process, and admin screens in a
  sandboxed iframe** (the first sketch). Large, and `workerd` gives a stronger boundary for what untrusted plugins need;
  trusted plugins need full use of core's services.
- **Trusted plugins out of the API's process too**, so their code could not patch it (looked at again on 14 November
  2026). It would cost them direct use of the database and core's services and the speed of a call in the same
  process; the freedom of in-process plugins is worth more, and signing or approving stays the defence (point 9).
- **cgroups or a container per untrusted plugin.** They need privileges a hosted container doesn't have; a process per
  plugin with a heap cap and a watchdog does without. A plugin needing a container of its own names the client service
  it requires ([0002](0002-an-instance-anywhere-docker-runs.md) point 14).
- **Running a server package's Node code untrusted.** Node in the API's process cannot be contained; untrusted code is
  written for the sandbox.
- **Trusting by the automated checks alone** (the vulnerability check included). They read the code; they are no
  boundary.
- **Approving with the password alone** (two-factor only where the admin had it, as first written). A stolen or
  guessed password would be enough to make code trusted.
- **A vulnerability check that calls an outside service at approval.** The advisory list ships with each SHADE release,
  so an instance needs no outside service ([0001](0001-what-shade-is.md)).
- **A signature as a licence check, or through a registry or outside service.** Trust is a key the operator lists.
- **A SQLite file per untrusted plugin.** Data stays in Postgres
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
- **A marketplace now.** Clients install from their operator; third-party plugins at scale need a review step first.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An unsigned or tampered server package running as trusted | Only packages a trusted key signed install and load; a change after signing breaks the signature | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/plugin-sdk/test/tools/package.test.ts`: "signs a package so an instance trusting the key accepts it, and refuses it once changed"; `shade/test/features/plugin-manager/server/signatures.test.ts`: "refuses a file changed after signing, and counts unknown keys and no signature as unsigned", "writes the same JSON whatever the order of the keys" |
| A plugin claiming trust in its manifest or package | Trust is worked out from the package and the instance's state only (`trustOf`); a `trust`, `trusted` or `approval` key is refused | `shade/test/kernel/plugins/trust.test.ts`: "never reads trust from the manifest: trust, trusted and approval keys are refused", "does not run a server package that no trusted key signed and nobody approved"; `packages.test.ts`: "works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0007)" |
| A signed sandbox package running as trusted | The package's format sets the ceiling: a sandbox package is untrusted whoever signed it | `trust.test.ts`: "keeps a sandbox package untrusted, even when a trusted key signed it" |
| A package whose key the operator removed still running | Every start checks packages again and leaves out what no longer checks out, saying why | `packages.test.ts`: "loads at start only what still checks out against the trusted keys", "says why it left a package out at start, on the Plugins screen too, and asks no restart for it" |
| A changed package keeping its approval | The approval is for one hash; another hash is untrusted until approved again; a new version waits while the approved one runs | `shade/test/kernel/plugins/trust.test.ts`: "trusts an approved package only for its hash: one changed byte is untrusted again"; `shade/test/features/plugin-manager/server/approvals.test.ts`: "leaves a package changed after its approval out at the next start: one changed byte is another hash (decision 0007)", "keeps the approved version running until a new version is approved" |
| Approval with a stolen session, or unseen | Signing in again with the password and two-factor or a passkey, never the password alone; an admin with neither is refused; failures audited and limited; an alert to every admin | `shade/test/features/plugin-manager/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "limits signing in again to five attempts per team member in a quarter hour, each failure audited", "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert"; e2e `plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0007)" |
| A replayed sign-in: a ticket used twice, from another session, by another admin or for another package | The ticket is single use, five minutes, bound to the team member, the session and the hash | `shade/test/features/plugin-manager/server/approvals.test.ts`: "uses a ticket once, for one session and one package hash" |
| Someone other than an admin approving, or a plugin approving itself | `plugins.manage` and a signed-in team member on every step; `plugins.*` is never a plugin's | `shade/test/features/plugin-manager/server/approvals.test.ts`: "never lets a plugin's own actor approve, install or revoke (plugins.* is never grantable)"; the access sweep (`apps/api/test/sweep/access-sweep.ts`, run by `apps/api/test/sweep/access.test.ts`): "answers every route as the table says, for every actor" |
| Approvals used where the operator never switched them on | `SHADE_PLUGIN_APPROVAL` is off by default and read only from the environment; off, no route exists and approved packages don't run | `apps/api/test/config.test.ts`: "reads SHADE_PLUGIN_APPROVAL as off by default"; `apps/api/test/sweep/access.test.ts`: "ignores approvals and mounts no approval routes while SHADE_PLUGIN_APPROVAL is off"; `shade/test/features/plugin-manager/server/approvals.test.ts`: "answers NOT_FOUND to every approval call while approvals are off", "ignores approvals while SHADE_PLUGIN_APPROVAL is off: an approved package is left out at start, saying so"; `trust.test.ts`: "ignores approvals while SHADE_PLUGIN_APPROVAL is off" |
| A revoked approval still running | Revoking switches the plugin off everywhere, keeps it off and leaves it out at the next start | `shade/test/features/plugin-manager/server/approvals.test.ts`: "leaves a revoked package out at the next start, with the reason" |
| A sandbox package or a package claiming trust getting approved | Only server packages are approved; a claim is refused as at install | `shade/test/features/plugin-manager/server/approvals.test.ts`: "never approves a sandbox package or one that claims trust: they stay what they are" |
| A plugin reading the instance's environment (database URL, `APP_SECRET`) | `shade-plugin build` refuses code that reads environment variables; secrets are sealed settings | `package.test.ts`: "refuses a plugin whose own code reads environment variables: its secrets are encrypted settings" |
| A plugin reading another's secrets, or secrets sent back to the browser | Sealed, sent once, never returned; read only by their own plugin | `shade/test/features/plugin-manager/server/plugins.test.ts`: "keeps secrets encrypted and never sends them back" |
| A package unpacked outside its folder | Paths are checked before unpacking | `shade/test/features/plugin-manager/shared/packages.test.ts`: "refuses a path that would leave the plugin folder when unpacked, and a package without plugin.mjs" |
| An untrusted plugin reaching data, the environment or hosts it was not given | No environment, the gate, calls checked against what was approved, https to its own hosts only | `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https", "passes only what workerd needs to start, never the API's secrets"; `shade/test/features/plugin-manager/server/untrusted.test.ts`: "lets the plugin call only what it was given" |
| An untrusted plugin calling the local network | Hosts are public names, never IP addresses or local names | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "refuses hosts that are IP addresses or names of the local network" |
| An untrusted plugin reaching the local network through a declared name: a DNS answer pointing inside, DNS rebinding, or a redirect | The egress resolves the name once, refuses any internal address, connects to the address it checked and follows redirects itself, each hop checked; refusals counted for the plugin | `apps/api/test/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused", "refuses an undeclared host, http and other ports, counted for the plugin"; `shade/test/kernel/outbound.test.ts`: "resolves once and connects to the address it checked, so DNS rebinding cannot swap it" |
| An untrusted plugin's call holding the API up, or filling its memory | 10 seconds for the whole call, redirects included; at most 5 MB of answer, after decompression | `bridge.test.ts`: "refuses an answer over 5 MB and gives up after 10 seconds", "follows at most five redirects, and refuses the sixth" |
| Trusted code calling out past `pluginFetch` | Not stopped (point 9): the build warns its author, the approval checks show it | `shade/plugin-sdk/test/tools/package.test.ts`: "warns when a plugin's own code calls out past pluginFetch: the global fetch or node's network modules (decision 0008 point 3)"; `shade/test/features/plugin-manager/server/approval-checks.test.ts`: "flags calls of the global fetch and node network modules, past pluginFetch (decision 0008 point 3), not a method named fetch" |
| Another process on the server calling an untrusted plugin | Its port answers only SHADE | `host.test.ts`: "answers only SHADE: another process on the server gets 403 from the plugin's port" |
| An untrusted plugin using the server's CPU or memory | A process each, a heap cap, a watchdog that stops it and switches it off | `host.test.ts`: "runs each plugin in its own process, and the watchdog stops one that uses too much CPU (decision 0007)", "caps the V8 heap of each plugin process", "averages CPU over the window and checks resident memory at once"; `untrusted.test.ts`: "is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0007)" |
| Uploads without the admin allowing them, or an update quietly asking for more | The switch is off by default; an update asking more asks again | `untrusted.test.ts`: "refuses uploads until an admin allows them", "installs after the typed consent, switched off, in the catalog", "asks again when an update asks for more, and keeps the switch and settings"; e2e `plugins-untrusted.spec.ts`: "uploads a plugin, consents, runs it in the sandbox and removes it" |
| A signed sandbox package's update losing its signature unseen | It counts as unsigned and is warned about | `untrusted.test.ts`: "installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0007)"; e2e `plugins-untrusted.spec.ts`: "installs a plugin signed with a trusted key while uploads are off" |
| Untrusted code reaching visitors or the admin | What it contributes is plain JSON, checked by the loader and the receiver; admin pages from fields; no Vue parts | `shade/test/kernel/plugins/contributions.test.ts`: "checks a manifest's contributions on their own: plain JSON under plugin names and keys, within the size limit"; `shade/test/features/plugin-manager/server/contributions.test.ts`: "hands the receiver what trusted and untrusted plugins that are on give it, and leaves out what doesn't fit"; `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "leaves admin parts to plugins with full access: an uploaded plugin may not have them" |
| An untrusted plugin asking for user routes, `uses`, form submissions, `requires` or `shares`, or user roles | Not parts it may have; refused at load | `shade/test/kernel/plugins/loader.test.ts`: "refuses user routes in an uploaded plugin: they keep public and session routes (decision 0011)", "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0010)", "leaves requires and shares to plugins with full access: an uploaded plugin may not declare them", "refuses every part an uploaded plugin may not have, not only the ones listed once"; `shade/test/features/accounts/server/manifest.test.ts`: "is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)" |
| An untrusted plugin taking a trusted plugin's name | Refused | `untrusted.test.ts`: "refuses the name of a built-in plugin" |
| A plugin's name inside core | The plugin names rule | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A switched-off plugin's schedules still running | Schedules of a plugin that is off wait | `shade/test/kernel/schedules/scheduler.test.ts`: "skips schedules of plugins that are off" |
| Someone other than an admin installing, switching or removing plugins | `plugins.manage`, admins only, no custom role, never a plugin | `plugins.test.ts`: "leaves plugin management to admins" |
| One failing plugin leaving others half-registered | Loading is all or nothing per plugin, and keeps those loaded before | `loader.test.ts`: "is all-or-nothing: a failing plugin leaves nothing registered", "keeps the plugins loaded before when registering fails halfway" |
| A catalogue package installing without its checks or consent | The step fetches each file as the operator put it there and sends it through the upload's routes: the same check, consent and trust; only a name the folder lists is read, never a path from the request | `shade/test/features/plugin-manager/server/catalogue.test.ts`: "lists each package with the path a manual upload of it takes", "gives a package’s file exactly as it is, and only one the folder lists"; e2e `plugin-setup.spec.ts`: "a new instance asks what the site is for, preselects plugins and installs each through its install screen" |

Not covered: trusted code that sets out to get around SHADE's checks (point 9).

## Consequences
- Clients get plugins, installed per instance and updated on their own; the image stays one for every client.
- Words: "trusted" and "untrusted" replace "signed" and "unsigned", "native" and "sandboxed", "installed" and "uploaded"
  (and "full access") in the docs, the admin and the code; "sandbox package" and "server package" name the files. The
  package `format` keeps its values (a version number), and the admin API's area is `/api/plugins/untrusted` (renamed in batch K2);
  the audit action is `plugins.untrusted` ([0004](0004-the-code-and-the-api.md) point 18). Test names keep their old words until the
  code they test changes.
- The advisory list the approval's vulnerability check reads (`advisories.ts`) is brought up to date by hand before
  each release until a release step does it.
- The sandbox's dependency `workerd` has a native binary per operating system and needs glibc: the image is Debian slim,
  not Alpine.
- The developer docs have a page on writing an untrusted plugin (a sandbox package); the user guide explains uploading
  and the consent.
- Its tables: `plugins`, `plugin_packages` (the installed server packages), `plugin_approvals` and `plugin_package_pending`,
  `untrusted_plugins` and `untrusted_plugin_settings`, and `plugin_backups`; every plugin's kv is in `plugin_kv`.

## Revisit when
- Clients want plugins from third parties at scale: a review step or a marketplace, not just a key or an approval.
- A plugin needs a part this model can't load at runtime.
- An operator wants untrusted plugins with more than the sandbox gives: a capability of its own
  ([0008](0008-one-capabilities-declaration.md)), never trust without a signature or an approval.

## History
- 20 October 2026: written, consolidating the old records named above; trusted and untrusted named by what they are
  given.
- 21 October 2026: accepted; the names revised (Context).
- 21 October 2026: approving needs two-factor or a passkey (point 6); paths and names follow naming pull requests 2 to
  4; `capabilities` joins the reasons a package is left out; trust is worked out by SHADE and shown (`trustOf`, the
  trust badge, the instance's trust on the Plugins screen).
- 22 October 2026: the plugin switch, custom roles and the sandbox reload are announced through Redis, with a 5-second
  re-read for untrusted plugins; the sandbox runs in every container role, the worker's included; the team and users
  rename; the visitor API became the user API.
- 23 October 2026: the approval flow built (`SHADE_PLUGIN_APPROVAL`); outgoing calls of both kinds under one set of
  rules (`pluginFetch` and the egress, `shade/kernel/outbound.ts`).
- 29 October 2026: blocks removed (editor plan C9): sandbox packages declare none.
- 4 November 2026: untrusted plugins get live updates of their public `GET` routes and notifications to the admins
  (point 7; [0008](0008-one-capabilities-declaration.md) point 12).
- 8 November 2026: point 5 recommends a backup signing key, trusted from the start beside the main one.
- 10 November 2026: turning a plugin off no longer asks for its typed name (point 8).
- 13 November 2026: statuses and paths checked against the code: what untrusted plugins do not get points to 0008
  points 11 and 12; uninstall and removal name what core keeps for a plugin (point 8); the fixtures' and the access
  sweep's paths.
- 14 November 2026: point 9 says plugins add no middleware, and that trusted plugins keep the freedom of the API's
  process; running them out of process too joins the rejected alternatives.
- 16 November 2026: what an untrusted plugin may have is decided by its capabilities, the parts that need none kept
  open (point 7; [0049](0049-what-belongs-in-core.md) point 7, batch B4a; Dimitri).
- 16 November 2026: sandbox packages of format version 2 hear catalog events in `on`, in their ids view, with the
  `subscribe` capability opened to untrusted plugins ([0051](0051-one-event-bus.md), P2b part 4).
- 17 November 2026: the audit action `plugins.uploads` is `plugins.untrusted` (batch K0; [0004](0004-the-code-and-the-api.md) point 18).
- 17 November 2026: the Status names schedules for untrusted plugins as not built, as point 7 and 0008 point 11 say (batch K2, mess
  review 7b).
- 17 November 2026: the admin API's `/api/plugins/uploads` is `/api/plugins/untrusted`, batch K2 (mess review rank 2).
- 17 November 2026: sandbox package format version 1 and its `hooks` (`onEntryPublish`, `onEntryUnpublish`, `onPublish`,
  `onUnpublish`), read until 0.1.0, removed: a package is `formatVersion: 2` with its events in `on` (point 7), batch K2
  (mess review rank 2).
- 17 November 2026: schedules for untrusted plugins built ([0008](0008-one-capabilities-declaration.md) point 11, batch
  C6): the Status says built, and point 7's list no longer names them as to be built.
- 18 November 2026: principles review (Dimitri): point 3 adds that a provider is named only in its driver.
- 19 November 2026: positioning ([0057](0057-an-open-project-for-the-business.md)): no key is trusted by default; the official plugins' public key is published, and any operator may sign a build with a key of their own.
- 24 November 2026: point 10 added, the plugin catalogue and the first-run step (batch RL1; the plan's "Decided ahead",
  row Release).
