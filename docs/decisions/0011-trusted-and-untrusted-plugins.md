# 0011 — Plugins are trusted or untrusted, and declare what they do

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built. Changes: [history](history/0011.md).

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
  source and sign it with a key of their own ([0001](0001-what-shade-is.md) point 15.2). Nothing in
  core assumes RG Digital or Coolify ([0004](0004-an-instance.md)).
- Old 0044 point 3 said an unsigned package runs sandboxed. It does not: a package's Node code cannot be sandboxed, so
  an unsigned, unapproved package is not run at all, and only sandbox packages (format 1) are untrusted (point 1).
- Old 0034 and old 0040 let a sandbox package declare blocks built from SHADE's blocks. The block system is gone
  ([0015](0015-pages-are-typed-data.md)); what plugins show on a site comes as starter components, as data
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
- What a plugin may do is one capabilities declaration ([0011](0011-trusted-and-untrusted-plugins.md)), replacing the
  sandbox's three capabilities and the signed abilities list. This record keeps how plugins arrive and run.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): trusted and
  untrusted are the only names of the two kinds (was signed and unsigned, native and sandboxed, installed and uploaded,
  "full access"); **sandbox package** (format 1, was "plugin file") and **server package** (format 2, was "package");
  "the sandbox" is only the runtime; `schedules` (was `jobs`); `kv` (was key-value storage); user routes and user roles
  (was visitor routes and visitor groups); team members (was editors).
- The plugin switch, custom roles and the sandbox reload are announced between containers through Redis instead of
  polling ([0007](0007-postgres-and-redis.md)). Plugin data
  stays in Postgres; the old idea of a SQLite file per sandboxed plugin is dropped there.

A plugin's consent screen is where an admin learns what a plugin will do on their instance. Until 20 October 2026 SHADE
said it in three lists, each grown in its own step:
- **The sandbox's capabilities**: `content:read`, `email:send` and `network:request` with `network.hosts`, chosen from a
  fixed list in the plugin file; its blocks and admin pages listed from the file itself.
- **The signed abilities** of a package, written by `shade-plugin build` from the manifest and covered by the
  signature: `visitorRoutes`, `visitorGroups`, `visitorTables`, `personalData`, `publicRoutes`,
  `readRoutes`, `rebuilds`, `outsideSources`, `jobs`, `uses`, `sharedCollections` and `sharedVisitorGroups`; and beside
  them `adminPlaces`, listed for information.
- **`uses`**: the core actions a plugin's own actor may perform.

Two kinds of plugin, three lists, and a consent screen built from whichever applied. Dimitri chose (20 October 2026) one
declaration for both kinds of plugin ([0011](0011-trusted-and-untrusted-plugins.md)), from which the consent screen and
the Plugins page are generated. `uses` stays, for core's actions. On 21 October 2026 he settled the capabilities'
names (point 11), and that the manifest's `services` key goes: a plugin that needs email, payments or user accounts says
so as a capability.

Names in this record follow the glossary (shade-docs `content/1.start/3.glossary.md`): the capabilities of point 11
(was the abilities kinds and the sandbox's capabilities); `content.read` (was `site.read`); `rebuild.request`,
`rebuild.read`, `rebuild.trigger` and `build.report` (was `deploy.request`, `deploy.read`, `deploy.trigger` and
`deploy.report`); user routes and user roles (was visitor routes and visitor groups); a plugin's schedules (was its
jobs); team members (was editors); manifest parts (was slots); untrusted and trusted plugins (was uploaded and signed).
[0003](0003-the-code-and-the-api.md) point 18 lists the pull requests that renamed the code.

Before the plugin actor, a plugin's background jobs (now its schedules) ran as the system actor with the **admin** role
(`apps/api/src/bootstrap/runtime.ts`), and its public and visitor routes with no actor at all, so permission-checked
services refused them and plugins avoided core's services or made up an actor. Neither was a decision, only how it was
built. The plugin actor below replaced both.

The review of 20 October 2026 found two things the old records never said, recorded here: old 0059 made `deploy.request`
(now `rebuild.request`) grantable to plugins (then a list, `PLUGIN_GRANTABLE_MCP_FORBIDDEN`; since 16 November 2026
the classes of the two actions, `never-ai` without `never-plugin`, [0010](0010-permissions.md) point 4), and the grants to publish and delete the site's pages (`collections.pages.publish`,
`collections.pages.delete`) went with the pages: they are now the website plugin's own collection actions, which only it
can hold. The theme and redirect actions likewise became the website plugin's own
([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).

Decided with Dimitri on 18 October 2026 (old 0055), first built the safer way and then opened: `media.upload` (and then
the pages' publish and delete) became grantable to plugins, each with plain consent words. Core's `collections.forms.*`
was never grantable, and plugins got form submissions through forms an admin connected; both left with the forms
plugin on 18 November 2026 (0014 point 14; batch E3a).

**Untrusted plugins.** An untrusted plugin ([0011](0011-trusted-and-untrusted-plugins.md)) runs in the `workerd` sandbox
and reaches SHADE only through the bridge. It runs only when something calls it: a visitor on one of its public routes, a
hook it hears (a scheduled publish reaches it on the worker container role too), or SHADE's own health check
(`GET /__shade/health`, [0013](0013-capabilities-shade-gives-plugins.md) point 19). Some plugins an agency would happily run
untrusted need timed work: refreshing a cache of an outside service's data every hour, sending the admins a weekly
digest, tidying their own kv. Without schedules they must be trusted, or wait for a visitor to wake them. Timed work is
a new kind of power for code SHADE does not trust: it runs with nobody's request behind it, so its cost and its outside
calls are SHADE's to bound, not a visitor's to cause (point 20). Of the capabilities built on 31 October 2026, `live`,
`notify`, `files`, `webhooks` and `queue` were first for trusted plugins only, by default rather than by a reason given
for each; the refinement review of 4 November 2026 ([0013](0013-capabilities-shade-gives-plugins.md) point 2) asked for the
reasons (point 21).

## Decision
1. **Two kinds of plugin.**
   - **Trusted**: a server package that a trusted key signed (point 5) or that an admin approved (point 6). It runs
     inside the API's process, with its own tables and migrations, routes, schedules, the events it hears, admin screens, collections,
     a site part (`head`), contributions to other plugins, MCP tools and core's capabilities. Its declaration
     ([0011](0011-trusted-and-untrusted-plugins.md)) bounds what core grants it (`uses`, what it may do acting as itself,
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
     ([0008](0008-content.md)); its admin screens, compiled ahead to ES modules that take
     the admin's Vue, components and composables from the host, with its own scoped stylesheet
     ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); its site and shared sources, which the frontends'
     build fetches; its texts in both languages (`labels.nl.json`, `errors.nl.json`, its admin texts, the name of its
     email source); its declaration, signed with the rest.
   - Installs, updates and removals take effect after a restart the admin asks for. A plugin is updated on its own,
     without a new SHADE image, in the same waves as SHADE's updates ([0004](0004-an-instance.md)).
   - A server package says which SHADE versions it works with (`shade`); SHADE refuses one made for another version. Its
     versions, the SDK's promise and plugins that require plugins are in
     [0012](0012-the-plugin-sdk-and-how-plugins-connect.md).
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
   ([0005](0005-releases-docs-and-the-native-flake.md)), each plugin depends on a published version and is released on its own.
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
     ([0011](0011-trusted-and-untrusted-plugins.md));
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
     ([0018](0018-errors-alerts-and-security-testing.md)). It runs after the next restart, like a signed package.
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
     `POST /__shade/events/<name>`; [0014](0014-one-event-bus-and-realtime.md)), `adminPages`, what it hands other plugins
     (`contributes`, plain JSON), and `code`: one ES module in the Workers format
     (`export default { fetch(request, env) }`), which may import `shade`, a small module SHADE adds (`connect(env)`),
     to call SHADE.
   - **The runtime**: `workerd` (Apache-2.0), one child process per plugin, started only while at least one untrusted
     plugin is on, in every container role, the worker's included, so the events a schedule causes (a scheduled publish) reach
     untrusted plugins there as on the admin ([0004](0004-an-instance.md) point 3). Each plugin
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
     first: the same rules as a trusted plugin's `pluginFetch` (point 13). A
     refusal is counted for the plugin.
   - **What it gets**: its own `kv` storage (in Postgres), its own settings with secrets, and what its declaration
     allows: reading published content and the read models of plugins by their path, emailing the instance's admins
     (never other addresses, so no spam or phishing in the client's name), calling its hosts, live updates of its public
     GET routes, notifications to the instance's admins (point 21), and
     admin pages described with fields.
   - **Contributions, as data**: what it hands other plugins (`contributes`, such as starter components for the
     website editor, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)) is plain JSON under a plugin's name and a
     key, checked for shape by the loader and for content by the receiver, so no plugin code reaches visitors.
   - **Admin pages described with fields**: a slug, a title in Dutch and English, an icon and fields, rendered by SHADE
     as a form under the plugin's sidebar group, for admins only, saved into the plugin's kv under the page's slug.
     No plugin code runs in the admin.
   - **What it does not get**: writing content, drafts, team members or user accounts, form submissions, orders or any
     personal data, user routes, user roles, `uses`, `requires` and `shares`, admin parts in Vue, and the event
     `errors.error.reported`. Private files, outgoing webhooks and the job queue stay with trusted plugins
     (point 21). Schedules run in its sandbox, at most 5, never more
     often than every 15 minutes (point 20). A later decision may open another of these as a
     capability of its own (old 0034's "later" list named writing content and jobs); never what a trusted plugin can do.
     Its `on` events carry ids only, an entry's only for a collection with a public API.
   - **Decided by its capabilities** (16 November 2026, batch B4a of [0002](0002-what-belongs-in-core.md) point 7):
     what an untrusted plugin may have is one property of each capability
     (point 11), not a second path through the manifest. Its parts are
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
     [0007](0007-postgres-and-redis.md) point 3). A plugin the watchdog stops is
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
     ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). The site rebuilds when a plugin that shows anything there
     is switched (a head part, collections, user routes). Switching is serialised by a Postgres advisory lock
     (`shade:plugins`), which it keeps: it guards a transaction on records, not work in flight
     ([0007](0007-postgres-and-redis.md)). So a plugin and one it requires cannot be
     switched off together.
   - **Settings**: the manifest declares a schema; the admin generates the form with the standard field components.
     Values are stored in `plugins.settings`; secrets in `plugins.secrets`, sealed with AES-256-GCM, the key derived
     from `APP_SECRET` through HKDF (`shade/kernel/vault.ts`, `ctx.vault`). A secret is sent once and never returned;
     leaving it out keeps it, `null` clears it. A plugin with incomplete settings shows "Needs setup" and cannot be
     switched on. A plugin reads its own settings only ([0011](0011-trusted-and-untrusted-plugins.md)).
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
     ([0017](0017-privacy-and-the-european-market.md)).
9. **The SDK is a contract, not a sandbox.** `@shadestack/plugin-sdk` is the one entry a plugin imports; behind it core
   can change ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). In the words of the old record, kept as they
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
11. **One `capabilities` declaration in the manifest** (and in a sandbox package) replaces the sandbox's three
   capabilities and the signed abilities kinds. Each entry names a capability, says whether it is **required** or
   **optional**, and gives its **parameters**. SHADE fixes for each capability, in one property of its definition
   (`untrusted`), what an untrusted plugin may have of it: nothing (trusted plugins only), all of it, all of it and a
   trusted plugin nothing (`'only'`), or all of it within limits on its parameters and lines (no user routes, no
   wildcard hosts, no sockets); a declaration asking for what its kind may not have is refused at load and at install.
   The same property decides which manifest parts an untrusted plugin may have
   (point 7; 16 November 2026, batch B4a of
   [0002](0002-what-belongs-in-core.md)), so trust is no second path through the manifest. The schema is strict: a capability or parameter this SHADE doesn't know is refused, never ignored, so
   nothing goes unshown.

   The capabilities, with the names Dimitri settled on 21 October 2026 and those added since:

   | Capability | What it lets the plugin do | Allowed for | Parameters | Was |
   | --- | --- | --- | --- | --- |
   | `http` | routes anyone can call; routes for users too, with `users` | both (untrusted: public and session routes only) | each route, its auth and its rate limit, and a public `GET` route's cache (`cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, in its line: `GET /card.svg (public, cached 300 s, stale 60 s)`) | `publicRoutes` |
   | `schedule` | timed work, by interval or cron expression ([0013](0013-capabilities-shade-gives-plugins.md) points 10 and 13) | trusted (untrusted: to be built, point 20) | each schedule; its interval, or a cron expression with its time zone (the site's when none is given) | `jobs` |
   | `kv` | its own key-value storage with atomic counters, in Postgres; keys for one user, found, exported and erased with their account ([0013](0013-capabilities-shade-gives-plugins.md) point 14) | both (untrusted: nothing about a person) | `maxKeys` (default 10 000, at most 100 000), `maxValueBytes` (default 256 KB, at most 1 MB), and what it keeps (`data`) | untrusted plugins' kv, the bridge's `kv.*` (was `storage.*`) |
   | `cache` | its own cache of values it can rebuild, in Redis, cleared when the content they depend on changes ([0007](0007-postgres-and-redis.md) point 3) | trusted (untrusted keep kv with `ttlMs`) | `maxKeys` (default 1000, at most 10 000), `maxValueBytes` (default 64 KB, at most 1 MB) | — |
   | `queue` | a job queue with retries and dead letters, for its `jobs` ([0007](0007-postgres-and-redis.md) point 8) | trusted | each queue's `retries`, `backoffMs`, `concurrency` and `timeoutMs`; `data` | — |
   | `process` | long-running work on the worker container role, each in a worker thread (manifest part `processes`, [0013](0013-capabilities-shade-gives-plugins.md) point 12); the worker runs what the signed declaration says | trusted | each process's mode (`singleton` or `per-instance`), `memoryMb` (default 64) and `maxRestarts` (default 10) | `services` (supervised services) |
   | `network` | call these hosts over https (point 13); with `streams`, keep long-lived connections out of a process: WebSockets (`wss://`) and https streams ([0014](0014-one-event-bus-and-realtime.md) point 13; was the `connections` capability, [0002](0002-what-belongs-in-core.md) point 9.5) | both; `streams` trusted only | the host names (`*.example.com` for trusted plugins only); `fromSettings`, settings whose address it may call (trusted only); `streams`, the hosts with their protocol (`wss://feed.example.com`, `https://*.example.com`), each a `stream …` line, worded apart on the consent | `network:request` and `network.hosts` (untrusted) |
   | `files` | private file storage, in Postgres ([0013](0013-capabilities-shade-gives-plugins.md) point 17) | trusted (point 21.3) | `maxBytes`, `data` (what it keeps, its retention) | — |
   | `webhooks` | outgoing signed webhooks with a delivery log ([0013](0013-capabilities-shade-gives-plugins.md) point 16) | trusted (point 21.4) | the events it sends | — |
   | `events` | hear other plugins' events, through `on` ([0014](0014-one-event-bus-and-realtime.md) point 12) | trusted | the events it hears (`hears commerce.order.paid`) | — |
   | `realtime` (was `live`, [0002](0002-what-belongs-in-core.md) point 9.1) | two channels, worded apart on the consent since they are trusted differently: updates to browsers (server-sent events, [0014](0014-one-event-bus-and-realtime.md) point 11) and a trusted plugin's two-way connections with visitors (the manifest part `realtime: { sockets }`, [0014](0014-one-event-bus-and-realtime.md) point 15) | both (untrusted: updates of its public `GET` routes, no sockets; point 21.1) | the routes with `realtime` (`GET /order-status`), each socket (`socket /rooms/:room (user)`) | — |
   | `notify` | notifications, at once or at a set time ([0013](0013-capabilities-shade-gives-plugins.md) point 20) | both (untrusted: to the instance's admins only; point 21.2) | channels (`email`) | — |
   | `email` | send email through the email provider; addresses that bounced or complained are held back ([0013](0013-capabilities-shade-gives-plugins.md) points 4 and 22) | both (untrusted: to the instance's admins only) | — | `email:send` (untrusted); the manifest's `services: ['email']` |
   | `programs` (was `services`) | call the client's programs through the host with `callProgram`, by name ([0006](0006-programs-and-shade-desk.md) point 2) | trusted | the names (`{ names: ['price-model'] }`), each a line | — |
   | `users` | user roles and their abilities ([0014](0014-one-event-bus-and-realtime.md)), routes for users knowing who they are, tables referring to user accounts, a profile table, roles plugins requiring it may check | trusted | roles, scopes, abilities (`can`), `canGive`, each user route with the ability it needs, the tables, the profile table, the shared roles | `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`; `services: ['visitor-accounts']` |
   | `content` | read published content and plugins' read models; for a trusted plugin also serve read models under `/api/v1/content/<plugin>` and keys of the site data | both (untrusted: reading only) | paths, keys | `content:read` (untrusted), `readRoutes` |
   | `rebuild` | take part in every rebuild of the frontends | trusted | — | `rebuilds` |

   Payments, kv, files and notify take the plugin from the context SHADE gave its code
   (`pluginOfContext`, point 16), never from an argument a plugin could set to another plugin's name. A call to a
   program a plugin's `programs` doesn't name is refused and counted for the plugin, as every capability refusal.

   The declaration has other entries, whose names were not part of the 21 October list:

   | Entry | What it lets the plugin do | Allowed for | Parameters | Was |
   | --- | --- | --- | --- | --- |
   | `adminPages` | admin pages described with fields, admins only | untrusted | the pages | listed from the sandbox package |
   | `personalData` | personal data sources | trusted | the sources, retention | `personalData` |
   | `allowedSources` | outside addresses its site parts and admin screens load from (manifest part `allowedSources`) | trusted | `<site\|admin> <kind> <source>` | `outsideSources` |
   | `sharedCollections` | collections plugins requiring it may be granted | trusted | the collections | `sharedCollections` |
   | `adminPlaces` | where it shows in the admin, for information | trusted | widgets, panels, settings sections | `adminPlaces` |

   **Health is not a capability.** SHADE measures every plugin's health from what it observes, and a plugin's own
   `health` check needs no declaration ([0013](0013-capabilities-shade-gives-plugins.md) point 19).

   **The manifest's `services` key goes away.** Needing email or user accounts is a capability (`email`,
   `users`; payments were one until the payments plugin took them over on 18 November 2026), and capability settings replace the "foundation services": a plugin is switched on only once
   the capabilities it needs are set up, and a capability cannot be switched off while a plugin that is on needs it (the
   provider registry, [0013](0013-capabilities-shade-gives-plugins.md)). What SHADE gives behind each capability is in
   [0013](0013-capabilities-shade-gives-plugins.md), client services in [0006](0006-programs-and-shade-desk.md)
   point 2. A plugin that needs a container next to SHADE names the program it requires in `programs`; there is no
   side container capability ([0002](0002-what-belongs-in-core.md) point 9.4).
   The declaration is the core part `capabilities`, with its types, registry and checks in
   `shade/kernel/plugins/capabilities/`; each feature registers the definitions of the capabilities it gives
   (`registerCapability`), and `features/plugin-manager/server/capability-definitions.ts` those without a provider of
   their own. A capability whose definition says it is not available on this instance is refused when required and
   skipped when optional, as "not offered yet"; a name SHADE does not know is refused. A package carries its signed
   declaration, `uses` and `adminPlaces`; one without them (built before the declaration, with signed `abilities`) is
   refused.
12. **How the declaration is agreed to.**
   - `shade-plugin build` checks the manifest against the declaration and writes it into the package, where the
     signature or the approval hash covers it ([0011](0011-trusted-and-untrusted-plugins.md)).
   - The install consent and the Plugins page are generated from it, in English and Dutch, each capability in plain
     words with its parameters. For a trusted plugin the consent also says plainly that it can do anything the
     API's process can: read and change everything.
   - **One install screen** (16 November 2026, batch B4b of [0002](0002-what-belongs-in-core.md) point 7): a server
     package signed by a trusted key, one an admin approves and a sandbox package are agreed to on the same screen, in
     the same order: the plugin and who vouches for it (the key that signed it, the approving admin, or nobody), what
     trusting it means, its capabilities with what an update newly asks for marked and a switch for each optional one,
     what its own actor may do, what it builds on and where it shows in the admin. Where the plugin becomes trusted (a
     signed server package, an approval) the admin confirms by typing its name; a sandbox package, which stays in the
     sandbox, with a checkbox (Dimitri, 17 November 2026). An approval adds its checks and signing in again
     (point 6) to that screen.
   - Installing sends what the admin agreed to; installing refuses unless that covers every capability the installed
     version did not have (all of them on a new install). The installed version is read inside the install's
     transaction, under a lock. Each feature part of the manifest lists its own part of the declaration
     (`ManifestPart.capabilityLines`, `shade/kernel/plugins/manifest-parts.ts`), so the list grows with the feature
     parts, not in one place. The actions its own actor may perform (`uses`, point 14) are signed beside the declaration
     and asked again the same way.
   - **An update that asks for more asks again**: a new capability, a new host, route, role, ability or table, a wider
     parameter, or an optional capability made required. Taking something away asks nothing. Entries that are for
     information (`adminPlaces`) are listed, new ones marked, and ask nothing: they give the plugin no data access it
     did not have.
   - **Optional capabilities**: the admin may leave one off at install and switch it on later from the Plugins page
     (`plugin_capabilities`, audited `plugins.capability`); the plugin works without it, and SHADE refuses what it
     gives while it is off (`requireCapability` for trusted plugins' providers, `needCapability` on the sandbox's
     bridge; FORBIDDEN, counted for the plugin, point 18).
   - **At start, the API leaves out a package whose manifest does more than its declaration** (`unlistedCapabilities`,
     `unlistedAdminPlaces`): the admin agreed to the list, not to the code. One bad package never stops the instance. A
     package built before a kind existed lists nothing of it, and loads while its manifest declares none.
13. **Every plugin declares its outbound hosts.** For untrusted plugins the gate enforces them (only these hosts, over
   https, never IP addresses or local names). For trusted plugins the SDK's `fetch`, `pluginFetch(ctx, url, init)`,
   calls only the `network` capability's hosts over https on the default port, or the origin of a `fromSettings`
   setting's current value read at every call, with 10 seconds and 5 MB; a refusal is FORBIDDEN in the capability
   refusal's words and counted for the plugin. Both refuse any address inside the server's network, checked on every
   redirect and pinned for the connection (to each checked address in turn while one cannot be reached, so a host
   listing an IPv6 address first works on a server without IPv6); code that reaches past the SDK is not stopped (point
   10). A plugin calls its build hook through `pluginFetch`. **Every call out of a plugin, trusted or untrusted, also counts
   against a limit per plugin and per destination host** (batch C5, `kernel/outbound-limit.ts`, beside the breaker of
   [0018](0018-errors-alerts-and-security-testing.md) point 13): 120 calls a minute in a fixed window, on the instance's
   Redis counters, so every container shares it. Over the limit the call is refused at once, never queued: an
   `OutboundFailure` with reason `throttled` and `retryAt` (the end of the minute) for a trusted plugin, a 429 with
   `Retry-After` and reason `throttled` for an untrusted one's `fetch`. It is checked before the breaker, which never
   sees it, and it is no refusal by the capability (nothing is counted in `plugin_refusals`). A plugin may declare fewer
   (`network.callsPerMinute`, 1 to 120, refused above 120), and an admin may set fewer for any plugin on the Plugins page
   (`plugin_outbound_limits`, audited `plugins.outbound-limit`); the lowest of the three holds and none can raise the
   default. Core's own callers keep their breakers, not this limit. When Redis does not answer, each container counts its
   own, as the breaker does (calls go out). The Plugins page lists, beside the breakers, each plugin's calls in the last
   minute and the calls refused in the last hour for each host. The limit is **experimental** (point 16 of
   [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)'s rule) until a second, different plugin adopts it; its
   first user is error forwarding, whose send over the limit is `'kept'` and recorded. The outside sources a plugin's site parts and admin screens
   load from are declared too, and feed the pages' content security policy; a `script` source names one host, never
   `*.` its subdomains, which could be any tenant of a shared host.
14. **`uses`: what a plugin's own actor may do with core's actions.** The manifest's `uses` lists actions (`PluginUse`);
   the plugin actor gets exactly those (`setPluginGrants`, checked by `can`), nothing by default
   (`ROLE_PERMISSIONS.plugin` is empty).
   - A use is a core action, an action of one of core's collections or of the plugin's own
     (`collections.<slug>.<verb>`), one of the plugin's own actions (declared in `permissions.actions`), or an action of
     a collection a plugin it requires shares ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). Another
     plugin's action or unshared collection, a repeat or anything else is refused at load; an action SHADE does not know
     is refused once the catalog is registered, and the whole load is undone.
   - **Grantable core actions** (`PLUGIN_GRANTABLE_CORE_ACTIONS`): `content.read`, `media.read`, `media.upload`,
     `media.update` and `rebuild.request`. Publishing and deleting entries of any collection (the
     plugin's own, a required plugin's shared ones) are grantable: the content services are for them.
   - **Never grantable** (the classes `admin`, `never-plugin`, `in-person` and `reauth`, under `CEILINGS.plugin`,
     [0010](0010-permissions.md) point 4; a program's `uses` the same, `CEILINGS.program`), refused by the
     loader and by `decide()` whatever was set:
     - everything under `team.`, `tokens.`, `audit.`, `errors.`, `plugins.`, `features.`, `maintenance.` and
       `programs.`;
     - `settings.read`, `settings.update`, `private.read` and `users.roles` (giving user roles);
     - the forms plugin's inbox actions, `forms.submissions.read` and `forms.submissions.delete` (built 18 November
       2026, batch E3a; [0013](0013-capabilities-shade-gives-plugins.md)): they are the plugin's own actions, so no other
       plugin holds them, and the AI has neither; they reach every visitor's form submissions (personal data);
     - the rest of MCP's forbidden list ([0010](0010-permissions.md)): `media.delete`,
       `releases.read`, `releases.manage`, `rebuild.read`, `rebuild.trigger` and `build.report` (`never-plugin`). Of
       what MCP never reaches only `media.upload` and `rebuild.request` are grantable (`never-ai` alone), each with
       consent words of its own; `loader.test.ts` checks that the rest stays refused.
   - A plugin's `permissions.grants` cannot grant to the `plugin` role (one plugin cannot grant every plugin), and
     `registerActions` refuses it; a collection's `access` has no `plugin` key.
   - Untrusted plugins have no `uses`: their reach is their capabilities.
15. **Consent words say all a grant allows** (`pluginUseText`), in English and Dutch, under "Acts on its own, in its
   background work, its data sources and its routes for users and for anyone, and may then …": a text per grantable
   core action, per collection verb with the collection's name (and whose collection it is when shared: "Read Shelf
   items, drafts included (shared by the shelf plugin)"), and one for the plugin's own actions. `media.update` also
   replaces and crops files ("Change media in the library: replace and crop its files, and edit alt text, focal point
   and name"); `content.read` reaches the published site's entries and settings, data sources and what is scheduled to
   publish; `media.upload` is "Upload images, PDF files and fonts to the media library"; `rebuild.request` is "Ask for a
   new build of the site and the other frontends after a change of its own". `uses-words.test.ts` pins them all, in
   both languages.
16. **The plugin actor.** `Actor.role` includes `'plugin'` (`shade/kernel/actor.ts`). A plugin's work that no team
   member started runs as `pluginActor(name)`:
   `{ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:<name>', plugin: name }`. `SYSTEM_ACTOR_ID` lives in the kernel
   (`shade/kernel/actor.ts`).
   - **Its schedules**: the kernel's `Scheduler` (the worker container role) gives a plugin's schedule its own actor,
     whatever the context factory gives: it makes the schedule's context with `asPlugin`, on the run's transaction, so a
     schedule is a recorded plugin context too. Its queued jobs
     ([0007](0007-postgres-and-redis.md) point 8) run as the plugin the same way.
   - **Core's own work is not a plugin's.** Core's schedules (retention, email retries, media clean-up, scheduled
     publish, alerts) and the queue's core jobs act as the system actor
     ([0010](0010-permissions.md) point 16), which holds only `SYSTEM_ACTIONS`; a scheduled publish
     acts as the team member who scheduled it. A system context made over a plugin's context is no plugin's
     (`pluginOfContext` answers null), so the system's actions never mix with a plugin's capabilities, and nothing
     about the system actor widens a plugin.
   - **Its public and user routes**: the dispatcher (`apps/api/src/http/controllers/plugins.ts`) sets the plugin's
     actor. On a user route the user is no actor (`request.user`; [0009](0009-signing-in.md)).
   - **Its webhooks** act as the plugin itself (`asPlugin`, `shade/kernel/context.ts`): a provider's webhook (the
     payments plugin's, whose changes other plugins hear as durable events, also as their own actor) is nobody's doing,
     not the admin's who switched it on.
   - **Session and token routes, and hooks a team member caused**, act as the team member, token or system that caused
     them, with their own rights. A plugin's grants never add to a team member's.
   - **Another plugin's hook**: when plugin A acts as itself (its schedule writes a post), plugin B's hook for it acts
     as B, with B's own grants, audited as `plugin:B` (`forPlugin` swaps a foreign plugin actor for the hook's own). A
     plugin never acts with another plugin's grants.
   - **Its data sources** run with the context of whoever asked (a read token, the preview, a team member), through
     `forPlugin`. A source that needs the plugin's own grants asks with the SDK's `actAsPlugin(ctx)`. Its read models run
     as the plugin's reader, reading only ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
   - **The context helpers**: `forPlugin` runs plugin code for whoever caused the event, with their rights, and
     `asPlugin` acts as the plugin's own actor.
   - **Personal data sources, guards and `onEnable`/`onDisable`** get the caller's context unchanged: the admin who
     looks up, erases or exports, opens the turn-off flow or switches the plugin (or the user's own context for their
     export).
   - **Which plugin a context is for is core's record, not `ctx.plugin`**, which a plugin's code could set on a context
     of its own making. `forPlugin` and `asPlugin` record each context they make, with its plugin, in a
     module-level `WeakMap`, and `pluginOfContext(ctx)` reads the nearest one along the prototypes (so a transaction's
     context derived with `Object.create(ctx, { db: { value: tx } })` is still the plugin's). `actAsPlugin` throws for a
     context core did not make (a copy, or one made up) and for one whose `ctx.plugin` differs from the record.
     `getPluginSettings` gives the settings of the recorded plugin only, FORBIDDEN on any other, with no fallback to
     `ctx.plugin`. Core's own code reads settings with `readPluginSettings`, which is not in the SDK. A plugin's MCP
     tools get no plugin context and read no settings (old 0050).
   - A plugin actor is nobody signed in: services any signed-in team member may call (their own account, the admin's
     plugin list and package files, the review queue, error reports from the admin) refuse it (`assertSignedIn`).
     `pluginActor` stays out of the SDK: with it one plugin could name another.
17. **The audit log names a plugin by its role, never by a name.** A plugin actor's entries have no actor id, the name
   `plugin:<name>`, and the plugin in its own column, `audit_log.actor_plugin` (set only when the actor's role is
   `plugin`). The audit screen shows "Plugin <name>" only from that column. A person's name may not start with `plugin:`
   ([0010](0010-permissions.md)).
18. **A plugin's refusals are counted per plugin.** A refusal of a plugin acting as itself carries the plugin
   (`permissionRefused`, `refusedPlugin`); the API's error handler and `recordError` (a schedule or hook that failed on
   one) count it in `plugin_refusals` per plugin and hour. The refusal's message names the plugin. The alert is about no
   account (its `actor_ids` stays empty). The `plugin-refusals` alert names the plugin at 10 refusals within an hour
   (`PLUGIN_REFUSAL_SURGE`), throttled, switchable and purged like every rule
   ([0018](0018-errors-alerts-and-security-testing.md)). The accounts' rule, `permission-refusals`, counts accounts
   only: anyone on the internet can make a public route try what its `uses` leave out, so a plugin's refusals must never
   raise "an account that …".
19. **What this is not.** The SDK is a contract, not a sandbox ([0011](0011-trusted-and-untrusted-plugins.md)). A
    trusted plugin can do anything the API's process can: it could import core's files or make up an actor of its
    own. The declaration and `uses` make the honest path the easy one and show the admin what the plugin says it does;
    they do not stop trusted code that sets out to do more. Core's record of the contexts it made keeps the SDK's own
    calls from taking a plugin's word for which plugin it is; it is no wall against code that reaches past the SDK. For
    untrusted plugins the declaration is enforced at the gate. So for outgoing calls: what is enforced is every call
    through `pluginFetch` and every untrusted plugin's `fetch`; what is a convention is that a trusted plugin uses
    `pluginFetch` at all. `shade-plugin build` warns when a plugin's own code calls the global `fetch` or imports Node's
    network modules, and the approval checks list them for an admin, but neither stops it.
20. **Schedules for untrusted plugins** (built 17 November 2026, batch C6 of
    [0002](0002-what-belongs-in-core.md), whose point 12 has core build its primitives ahead of their users; experimental
    until a second plugin uses them, as that plan's "Built with a user" says). It opens one item of
    [0011](0011-trusted-and-untrusted-plugins.md)'s "what it does not get" list, as that point allows.
    - 20.1. **The `schedule` capability opens to untrusted plugins**, with the limits below. A sandbox package declares
      its schedules in its manifest (`"schedules": [{ "name": "refresh-cards", "intervalMinutes": 60 }]`, or with
      `"cron"` and an optional `"timeZone"`) and declares the `schedule` capability, as a route needs `http`; each is a
      line of the consent in a trusted plugin's words (`refresh-cards (every 3600 s)`), so a new one, or one that runs
      at another time, asks the admin again. Trusted plugins keep [0013](0013-capabilities-shade-gives-plugins.md) point
      14 unchanged.
    - 20.2. **How a run happens.** The worker container role's `Scheduler` ([0013](0013-capabilities-shade-gives-plugins.md)
      point 12), with its Redis lease per due time, calls the plugin's sandbox at `POST /__shade/schedules/<name>`, as
      it calls `/__shade/health`, with no body and no actor: what the run calls goes through the bridge as the plugin
      itself. The sandbox answers when the run is done. A due time is skipped while the previous run of that schedule
      goes on, and while the plugin is off. Stopping to allow untrusted plugins blocks uploads only (point 7), so
      the schedules of plugins already installed run on, as their routes answer. The untrusted plugins come and go
      without a restart: at each reload of them (every 5 seconds at most), the worker takes the schedules of a plugin
      switched off or removed off its `Scheduler` before the sandbox stops it, calling off a run under way (it is no
      failure), and adds those of a plugin switched on once its sandbox runs.
    - 20.3. **Limits.** At most every 15 minutes, by interval or cron: a cron expression whose times of day can come
      closer than 15 minutes, across midnight included, is refused at upload and again whenever the plugin loads (on
      the spring night the clocks jump, a time that doesn't exist runs at the jump and may come closer, once a year).
      At most 5 schedules per plugin, checked by the package's schema and again by the capability at load. One run of a schedule at a time; the plugin's runs share its one sandbox
      process and its heap cap. 10 seconds a run, as any call into the sandbox
      ([0011](0011-trusted-and-untrusted-plugins.md)); past it the run is abandoned and counts as failed, and the
      watchdog applies as always. Nothing beyond what the plugin has already: its kv, its declared hosts through the
      egress, reading published content, and emailing the instance's admins, each with the bridge's own limits and its
      rate limit per plugin.
    - 20.4. **What admins see.** Each schedule is on the consent and the Plugins page. How each run ended counts on the
      plugin's health card, as trusted plugins' schedules do; a failed run is in the error log as a trusted plugin's
      failed schedule is: source `job`, with the plugin, and the schedule as its scope.
    - 20.5. **What building it takes**: the manifest field in the sandbox package format (format 1 gains it; packages
      without it are unchanged), the scheduler calling the sandbox, the consent lines and the tests in the threat model.
21. **More capabilities for untrusted plugins.** Each capability built on 31 October 2026 got a reason for whether an
    untrusted plugin may have it.
    - 21.1. **`realtime` opens to untrusted plugins** (its updates channel; was `live`). A realtime update says only "ask
      again" to pages that may already read the route ([0014](0014-one-event-bus-and-realtime.md) point 11); it
      carries no data. A sandbox package's public `GET` route may say `realtime: 'order:{id}'` (its `:params` as
      `{name}`, never cached); a page asking it for updates listens, as for a trusted plugin's route. The bridge's
      `realtime.send { topic }` (the `shade` module's `shade.realtime.send`) tells those pages the topic changed. A
      package that still says `live` (its capability, a route's `live`) is refused as unknown, and `shade.live.send` is gone (batch K2).
      Sockets stay with trusted plugins: their messages carry data.
    - 21.2. **`notify` opens to untrusted plugins for the instance's admins only**, as emailing the admins already is: a
      message to the admins now or at a set time, never to another address. The bridge's `notify.admins { subject,
      text, at?, key? }` sends one notification per active admin (at most 50), now or at `at` under `<key>:<admin id>`;
      `notify.cancel { key }` calls every copy off (`cancelNotificationsUnder`). The `shade` module gains
      `shade.realtime.send(topic)`, `shade.notify.toAdmins(subject, text, { at, key })` and `shade.notify.cancel(key)`. Each
      call checks its capability first and counts against the bridge's rate limit per plugin (`sandbox.calls`).
    - 21.3. **`files` stays trusted only**: a file can hold a person's data, and finding, exporting and erasing it goes
      through the plugin's personal data part, which untrusted plugins do not have
      ([0017](0017-privacy-and-the-european-market.md)). It stays so until they have one.
    - 21.4. **`webhooks` and `queue` stay trusted only**: both send or run work on the worker that outlives the request,
      which the sandbox's limits do not cover yet.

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
  it requires ([0006](0006-programs-and-shade-desk.md) point 2).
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
  ([0007](0007-postgres-and-redis.md)).
- **A marketplace now.** Clients install from their operator; third-party plugins at scale need a review step first.

- **Jobs (now schedules) as the system admin, routes with no actor.** A plugin's own work had every right or none.
  Replaced by the plugin actor with exactly its `uses`.
- **A plugin role that plugins grant to each other** (`permissions.grants.plugin`, `access.plugin`): one plugin would
  grant every plugin.
- **A consent that says only that the plugin can do anything.** True for trusted plugins, but it hides what a plugin
  does when nobody is signed in, and to whom it reaches; the consent lists the declaration as well.
- **Capabilities in two or three lists** (the sandbox's, the signed abilities, `adminPlaces`). Two consent screens to
  keep apart, and nothing to say what a capability means for each kind. One declaration, with what each capability gives an untrusted plugin.
- **Granting `collections.forms.*` for leads.** It reached every submission and where notifications go; plugins hear the
  forms plugin's event instead (0014 point 14).
- **Team members with the editor role connecting forms to plugins.** Not built: the admin's per-form connection waits
  until after 0.1.0 (0014 point 14).
- **Counting a plugin's refusals for the accounts' alert.** Anyone could raise it through a public route.
- **Trusting `ctx.plugin`.** A plugin's code can set it; core keeps its own record.
- **Payments and calendars named by a `source` argument.** A plugin could set it to another plugin's name; the plugin
  comes from the context SHADE gave its code.
- **Untrusted plugins doing timed work on the next visitor's request** (point 20): unpredictable, slows that visitor's
  request, and never happens on a quiet site.
- **Untrusted processes** (point 20): a long-running loop is the opposite of the sandbox's short calls and would need a
  supervisor in the sandbox; schedules give the same use within limits that already exist.
- **Untrusted schedules with no limit beyond the sandbox's own** (point 20): a schedule every minute from many plugins
  would keep the worker busy for code nobody trusts; 15 minutes covers caches and digests.
- **Building untrusted schedules before an untrusted plugin needs them** (point 20):
  [0002](0002-what-belongs-in-core.md) point 14.
- **`files` for untrusted plugins with a small quota, for files without personal data** (point 21.3): nothing would find,
  export or erase them if one did hold a person's data.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An unsigned or tampered server package running as trusted | Only packages a trusted key signed install and load; a change after signing breaks the signature | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/plugin-sdk/test/tools/package.test.ts`: "signs a package so an instance trusting the key accepts it, and refuses it once changed"; `shade/test/features/plugin-manager/server/signatures.test.ts`: "refuses a file changed after signing, and counts unknown keys and no signature as unsigned", "writes the same JSON whatever the order of the keys" |
| A plugin claiming trust in its manifest or package | Trust is worked out from the package and the instance's state only (`trustOf`); a `trust`, `trusted` or `approval` key is refused | `shade/test/kernel/plugins/trust.test.ts`: "never reads trust from the manifest: trust, trusted and approval keys are refused", "does not run a server package that no trusted key signed and nobody approved"; `packages.test.ts`: "works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0011)" |
| A signed sandbox package running as trusted | The package's format sets the ceiling: a sandbox package is untrusted whoever signed it | `trust.test.ts`: "keeps a sandbox package untrusted, even when a trusted key signed it" |
| A package whose key the operator removed still running | Every start checks packages again and leaves out what no longer checks out, saying why | `packages.test.ts`: "loads at start only what still checks out against the trusted keys", "says why it left a package out at start, on the Plugins screen too, and asks no restart for it" |
| A changed package keeping its approval | The approval is for one hash; another hash is untrusted until approved again; a new version waits while the approved one runs | `shade/test/kernel/plugins/trust.test.ts`: "trusts an approved package only for its hash: one changed byte is untrusted again"; `shade/test/features/plugin-manager/server/approvals.test.ts`: "leaves a package changed after its approval out at the next start: one changed byte is another hash (decision 0011)", "keeps the approved version running until a new version is approved" |
| Approval with a stolen session, or unseen | Signing in again with the password and two-factor or a passkey, never the password alone; an admin with neither is refused; failures audited and limited; an alert to every admin | `shade/test/features/plugin-manager/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "limits signing in again to five attempts per team member in a quarter hour, each failure audited", "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert"; e2e `plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0011)" |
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
| Trusted code calling out past `pluginFetch` | Not stopped (point 9): the build warns its author, the approval checks show it | `shade/plugin-sdk/test/tools/package.test.ts`: "warns when a plugin's own code calls out past pluginFetch: the global fetch or node's network modules (point 13)"; `shade/test/features/plugin-manager/server/approval-checks.test.ts`: "flags calls of the global fetch and node network modules, past pluginFetch (point 13), not a method named fetch" |
| Another process on the server calling an untrusted plugin | Its port answers only SHADE | `host.test.ts`: "answers only SHADE: another process on the server gets 403 from the plugin's port" |
| An untrusted plugin using the server's CPU or memory | A process each, a heap cap, a watchdog that stops it and switches it off | `host.test.ts`: "runs each plugin in its own process, and the watchdog stops one that uses too much CPU (decision 0011)", "caps the V8 heap of each plugin process", "averages CPU over the window and checks resident memory at once"; `untrusted.test.ts`: "is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0011)" |
| Uploads without the admin allowing them, or an update quietly asking for more | The switch is off by default; an update asking more asks again | `untrusted.test.ts`: "refuses uploads until an admin allows them", "installs after the typed consent, switched off, in the catalog", "asks again when an update asks for more, and keeps the switch and settings"; e2e `plugins-untrusted.spec.ts`: "uploads a plugin, consents, runs it in the sandbox and removes it" |
| A signed sandbox package's update losing its signature unseen | It counts as unsigned and is warned about | `untrusted.test.ts`: "installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0011)"; e2e `plugins-untrusted.spec.ts`: "installs a plugin signed with a trusted key while uploads are off" |
| Untrusted code reaching visitors or the admin | What it contributes is plain JSON, checked by the loader and the receiver; admin pages from fields; no Vue parts | `shade/test/kernel/plugins/contributions.test.ts`: "checks a manifest's contributions on their own: plain JSON under plugin names and keys, within the size limit"; `shade/test/features/plugin-manager/server/contributions.test.ts`: "hands the receiver what trusted and untrusted plugins that are on give it, and leaves out what doesn't fit"; `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "leaves admin parts to plugins with full access: an uploaded plugin may not have them" |
| An untrusted plugin asking for user routes, `uses`, form submissions, `requires` or `shares`, or user roles | Not parts it may have; refused at load | `shade/test/kernel/plugins/loader.test.ts`: "refuses user routes in an uploaded plugin: they keep public and session routes (decision 0009)", "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0013)", "leaves requires and shares to plugins with full access: an uploaded plugin may not declare them", "refuses every part an uploaded plugin may not have, not only the ones listed once"; `shade/test/features/accounts/server/manifest.test.ts`: "is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)" |
| An untrusted plugin taking a trusted plugin's name | Refused | `untrusted.test.ts`: "refuses the name of a built-in plugin" |
| A plugin's name inside core | The plugin names rule | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A switched-off plugin's schedules still running | Schedules of a plugin that is off wait | `shade/test/kernel/schedules/scheduler.test.ts`: "skips schedules of plugins that are off" |
| Someone other than an admin installing, switching or removing plugins | `plugins.manage`, admins only, no custom role, never a plugin | `plugins.test.ts`: "leaves plugin management to admins" |
| One failing plugin leaving others half-registered | Loading is all or nothing per plugin, and keeps those loaded before | `loader.test.ts`: "is all-or-nothing: a failing plugin leaves nothing registered", "keeps the plugins loaded before when registering fails halfway" |
| A catalogue package installing without its checks or consent | The step fetches each file as the operator put it there and sends it through the upload's routes: the same check, consent and trust; only a name the folder lists is read, never a path from the request | `shade/test/features/plugin-manager/server/catalogue.test.ts`: "lists each package with the path a manual upload of it takes", "gives a package’s file exactly as it is, and only one the folder lists"; e2e `plugin-setup.spec.ts`: "a new instance asks what the site is for, preselects plugins and installs each through its install screen" |

Not covered: trusted code that sets out to get around SHADE's checks (point 9).

| Threat | Defence | Proven by |
| --- | --- | --- |
| A package gaining user identity, users' data or new routes without the admin knowing | The consent lists the signed declaration; installing needs consent to all that is new | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only with consent to what it can do, and asks again when an update can do more (decision 0011)", "takes effect after a restart: listed as waiting until this process runs that version"; e2e `plugins-packages.spec.ts`: "a package installed with full access runs on the instance, and an update waits for a restart" |
| A package whose declaration hides what its code does | The signature covers the declaration; the build refuses a manifest that needs more; at start a manifest that does more is left out; a package without a signed declaration is refused | `shade/plugin-sdk/test/tools/package.test.ts`: "writes what the plugin can do beyond the admin into the package, covered by its signature (decision 0011)", "refuses a manifest whose parts need a capability it does not declare, naming it (decision 0011)"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, so the API refuses to load it"; `shade/test/features/plugin-manager/shared/packages.test.ts`: "needs what `shade-plugin build` always writes: its capabilities, uses and admin places" |
| A declaration with a kind this SHADE cannot show | The schema is strict | `packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/test/kernel/plugins/capabilities.test.ts`: "refuses a capability or parameter this SHADE does not know" |
| An untrusted plugin taking a capability allowed only for trusted plugins | "Allowed for" checked at load and install | `capabilities.test.ts`: "refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin", "refuses process, queue, files, webhooks, payments, users, rebuild and forms in a sandbox package, and allows schedule, realtime and notify (points 20 and 21)", "refuses user or token routes in http for an untrusted plugin, and keeps public and session routes", "lets an untrusted plugin read content and email the instance's admins, and nothing more of either"; `shade/test/features/plugin-manager/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working"; `shade/test/kernel/plugins/loader.test.ts`: "refuses every part an uploaded plugin may not have, not only the ones listed once", "refuses processes in an untrusted plugin, as a part and as a capability (decision 0013 point 12)" |
| A trusted plugin calling a host it did not declare through the SDK | `pluginFetch` refuses undeclared hosts, plain http and other ports, checks every redirect, and counts each refusal for the plugin | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "follows a redirect only to what it may call, checking every hop", "refuses a plugin without the network capability, or with it switched off, counted; and any context core did not make for a plugin" |
| A trusted plugin's call reaching the server's own network (cloud metadata, the database, Redis), by an address, a DNS answer or DNS rebinding | Every address a host resolves to must be public, in IPv4 and IPv6, mapped, decimal and octal forms included; the connection goes to the address checked | `network.test.ts`: "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside"; `shade/test/kernel/outbound.test.ts`: "refuses internal addresses written as IPv4, IPv6, mapped, decimal, octal and hexadecimal", "refuses a host whose DNS answer points inside, even when another of its addresses is public", "resolves once and connects to the address it checked, so DNS rebinding cannot swap it", "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included" |
| A setting turned into a way out | Only the origin of a `fromSettings` setting's current value, read at every call; an internal address only for the site runner's `/rebuild` when the plugin asks, never after a redirect | `network.test.ts`: "allows a setting's host at call time, as the admin changes it", "lets only the site runner's /rebuild from a setting be internal, when asked" |
| A plugin flooding a host with calls (a loop, or a bug), or using SHADE's address to attack a third party | Every plugin's calls count per host in a fixed minute; over the limit the call is refused at once and never sent, whether the plugin is trusted (`pluginFetch`) or untrusted (`/egress`); a plugin may declare fewer and an admin may set fewer, never more than the default | `shade/test/kernel/outbound-limit.test.ts`: "are refused at once over the limit, with when to try again, and never sent", "count per plugin and per host: another host and another plugin have their own"; `network.test.ts`: "refuses a call at once over the plugin's limit, never sends it, and counts no refusal (point 13)"; `apps/api/test/sandbox/bridge.test.ts`: "answers 429 with when to try again once the plugin is over its limit for a host, and sends nothing more (point 13)" |
| A plugin getting past its limit by changing the host's spelling or its path, or an admin or plugin raising it | The counter is per host with its port, never the path or query; the lowest of the default, the declaration and the admin's holds, and the schema refuses above the default | `outbound-limit.test.ts`: "a host with another port is another host, and the path and query make no difference", "is the lowest of the default, what a plugin declared and what an admin set, never above the default"; `network.test.ts`: "lets an admin lower a limit, never raise it, and reads it at the next call; it shows on the page with the use" |
| A throttled plugin tripping the host's breaker, or a flood of throttled calls starving other plugins | The limit is checked before the breaker, which never sees a throttled call; each plugin has its own counters | `outbound-limit.test.ts`: "never count as failures for the breaker: it stays closed however often a plugin is throttled" |
| An optional capability the admin left off used anyway | SHADE refuses what it gives while it is off, counted for the plugin | `shade/test/features/plugin-manager/server/capabilities.test.ts`: "refuses what a skipped capability gives, with the reason, counted for the plugin", "switches an optional capability on without asking again when nothing widens" |
| An untrusted plugin calling what it was not given | Every bridge call checked against what the admin approved | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "lets the plugin call only what it was given", "refuses realtime and notify calls to an untrusted plugin without the capabilities"; `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin writing to someone other than the admins (point 21.2) | The bridge's only notify calls address the active admins | `untrusted.test.ts`: "gives an untrusted plugin live updates of its routes, and notifications to the admins only (decision 0028)" |
| An untrusted plugin's realtime update carrying data (point 21.1) | An update says only "changed"; the page asks the route again, which checks as always | same test; `apps/api/test/http/realtime.test.ts`: "streams a route that answers a whole Response, as an untrusted plugin's do, and passes the Response on otherwise (decision 0028)" |
| A runaway schedule of an untrusted plugin: running more often or longer than allowed (point 20) | 15 minutes at least, by interval or cron, 5 schedules, checked at upload and at load; one run at a time; 10 seconds a run, then a failed run; the sandbox's heap cap and CPU watchdog as for any call | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "takes at most 5, by interval or cron, none more often than every 15 minutes, each name once", "refuses a cron expression that can run more often than every 15 minutes, or that SHADE cannot read", "runs as a call into its sandbox, never a stored package that runs too often", "refuses more than 5 schedules at the loader too, the second wall (point 20)"; `shade/test/kernel/schedules/cron.test.ts`: "finds the shortest time between two runs, across hours and midnight"; `apps/api/test/sandbox/host.test.ts`: "runs a schedule as the plugin itself: done when it answers 2xx, failed otherwise, and called off by the worker (point 20)"; `shade/test/kernel/schedules/scheduler.test.ts`: "skips a tick while the previous run goes on" |
| An untrusted plugin's schedule used to evade its egress rules or limits: reaching what the plugin may not (point 20) | It runs in the sandbox, as the plugin itself, through the bridge's checks: only its kv, declared hosts over the egress, published content and the admins' email, with the bridge's rate limit per plugin; no actor, so no team member's rights | `apps/api/test/flows/sandbox-schedules.test.ts`: "asks the admin for its schedules, runs them in the sandbox as itself, records the failed one, and stops when switched off or removed" (its report emails the admins without the capability: refused); `host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin's schedule outliving its switch-off or its removal (point 20) | Due times skipped while it is off; at the next reload of the untrusted plugins its schedules leave the worker's scheduler, a run under way called off, before its sandbox stops | `sandbox-schedules.test.ts` (same test); `scheduler.test.ts`: "removes a schedule while it runs: no new due time, its run in progress called off and rolled back, no error (point 20)", "removes a cron schedule while its timer waits for the time zone, setting no new timer", "skips schedules of plugins that are off"; `apps/api/test/bootstrap/untrusted.test.ts`: "tells its listeners once the switches are read, before the sandbox syncs, and again after" |
| An untrusted plugin's schedule failing unseen (point 20) | A failed or over-time run counts on its health card and in the error log, as a trusted plugin's | `sandbox-schedules.test.ts` (same test) |
| An untrusted plugin's new schedule added without the admin knowing (point 20) | Each schedule is a consent line of the `schedule` capability, which the package must declare; a new one, or one at another time, asks again | `untrusted.test.ts`: "shows its schedules on the consent, asks again for a new or changed one, and runs each in its sandbox (point 20)", "skips a run while its optional schedule capability is off (decision 0011)" |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit ([0009](0009-signing-in.md)), and the plugin may only do what it declared and the admin agreed to | `apps/api/test/http/controllers/plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A plugin's schedule or public route doing more with core's content than agreed | `can` gives a plugin actor exactly its `uses` | `loader.test.ts`: "gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared"; `shade/plugin-sdk/test/server.content.test.ts`: "refuses a plugin’s actor without the grant and allows it with the grant"; `plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A schedule keeping an admin's rights | The `Scheduler` replaces the factory's actor | `shade/test/kernel/schedules/scheduler.test.ts`: "hands a plugin's schedule its own actor whatever the context factory gives, and core's schedules the factory's (decision 0011)"; `plugins.actor.test.ts`: "runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list" |
| A public or user route running as nobody or as an admin | The dispatcher sets the plugin's actor | `plugins.actor.test.ts`: "runs a public route as the plugin’s own actor, not as nobody and not as an admin", "runs a user route as the plugin’s actor too; the user is still no actor" |
| A provider's webhook running as nobody, or as the admin who switched the plugin on | `asPlugin` on public routes; durable events as the hearing plugin's own actor | `shade/test/kernel/plugins/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it"; shade-plugin-payments `test/server/service.test.ts`: "follows Mollie on webhooks, and states each change once as an event" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only the recorded plugin's actor | `server.content.test.ts`: "lets a data source read with the plugin’s own grants through actAsPlugin, and with nothing more" |
| A plugin's code naming another plugin in a context of its own making, to use its grants or read its settings | Core records the contexts it makes (`pluginOfContext`) | `server.content.test.ts`: "never lets a plugin’s code pick the plugin actAsPlugin acts as"; `shade/test/features/plugin-manager/server/plugins.test.ts`: "keeps secrets encrypted and never sends them back" (the spread, the missing name and the bare `{ db, vault }`) |
| Plugin B's hook using plugin A's grants, audited as A | `forPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin when a plugin acting as itself caused it, else as the caller (decision 0011)"; `server.content.test.ts`: "runs another plugin’s hook as that plugin, with its own uses and its own name in the audit log" |
| A plugin lifting a team member above their rights in a session route or hook | Those keep the team member's actor | `server.content.test.ts`: "keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them" |
| A manifest asking for admins' actions, private collections, or the rest of MCP's forbidden list | Refused at load; `can` refuses them whatever was set | `loader.test.ts`: "can never grant what stays with admins: users, roles, tokens, settings, plugins, the logs, private collections, the rest of MCP’s forbidden list"; `shade/test/kernel/permissions.test.ts`: "hold exactly what their plugin was granted, and never what stays with admins" |
| A grant of another plugin's action or unshared collection, an undeclared own action, or an unknown action | Refused at load; the load is undone | `loader.test.ts`: "refuses another plugin’s actions, undeclared own actions, repeats and what is not a list", "grants core’s collections and the plugin’s own, never another plugin’s", "refuses an action SHADE does not know at load, and keeps the plugins loaded before", "grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required" |
| One plugin granting every plugin | The loader and `registerActions` refuse grants to the plugin role | `loader.test.ts`: "refuses default grants to the plugin role: no plugin grants every plugin"; `permissions.test.ts`: "are never given actions through a plugin's or a collection's default grants" |
| A plugin uploading media, publishing and deleting entries, or rebuilding the site without the admin knowing | Only with the grant in its signed `uses`, each worded on the consent; audited as `plugin:<name>` | `server.content.test.ts`: "uploads media as the plugin itself only with media.upload, and reads the library only with media.read", "publishes and deletes pages as the plugin itself only when its uses list them"; `shade/test/features/content-delivery/server/rebuild.test.ts`: "needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/features/plugin-manager/server/packages.uses-words.test.ts`: "words uploading media, and publishing and deleting any collection’s entries, plainly" |
| A consent that says less than a grant allows | Each grant's words say what it reaches | `uses-words.test.ts`: "says all a grant allows: media.update replaces and crops files, content.read reaches data sources and schedules", "words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch" |
| An update quietly gaining grants or user roles | Each is in the signed list; the consent marks what is new and asks again | `packages.test.ts`: "asks again when an update's own actor may do more (decision 0011)", "asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0009)"; `shade/test/features/accounts/server/manifest.test.ts`: "lists the roles on the consent, one line per scope, ability and canGive, so an update that widens them asks again" |
| Code doing more with grants than its signed list | Left out at start | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more than its signed list (decision 0011)" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on and the shared collections it uses | `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0012)"; e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins and the shared collections it uses, and it is left out at start while the other is missing (decision 0012)" |
| An update quietly adding places in the admin, or code showing in more places than listed | Listed for information, signed, checked at start | `packages.test.ts`: "lists where an update shows in the admin for information, and asks nothing again for it (decision 0012)", "lists where it shows in the admin, and finds the places its signed list leaves out (decision 0012)"; `plugin-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0012)"; `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "asks no new consent: its parts run in the admin with the editor’s own rights, so they are listed for information only" |
| A person passing their work off as a plugin's, or an account given the plugin role | `actor_plugin` from the role; `TeamMemberName` refuses `plugin:`; `TeamRole` refuses `plugin` | `shade/test/features/team/server/team.test.ts`: "never lets a person pass as a plugin: no "plugin:" names, and the audit log marks a plugin by its role (decision 0011)"; `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0010)" |
| A plugin actor getting into services meant for any signed-in user | `assertSignedIn` refuses the plugin role | `team.test.ts`: "refuses a plugin acting as itself where any signed-in user may go (decision 0011)"; `shade/test/features/content-delivery/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin has no review queue) |
| Anyone raising the accounts' alert through a public route | A plugin's refusals are counted per plugin | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0011)" |
| A broken or pushed plugin refused unseen | The `plugin-refusals` rule | `shade/test/features/errors/server/alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0011)", "counts a plugin’s refusal reported from its job or hook for that plugin", "skips the plugin refusal rule when an admin switched it off" |
| Writes that cannot be traced to a plugin | Core's services audit them with `plugin:<name>` and `actor_plugin` | `server.content.test.ts`: "audits every write with the plugin’s name, through core’s own validation" |
| An untrusted plugin asking for grants | Not parts it may have | `loader.test.ts`: "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)" |

## Consequences
- Clients get plugins, installed per instance and updated on their own; the image stays one for every client.
- Words: "trusted" and "untrusted" replace "signed" and "unsigned", "native" and "sandboxed", "installed" and "uploaded"
  (and "full access") in the docs, the admin and the code; "sandbox package" and "server package" name the files. The
  package `format` keeps its values (a version number), and the admin API's area is `/api/plugins/untrusted` (renamed in batch K2);
  the audit action is `plugins.untrusted` ([0003](0003-the-code-and-the-api.md) point 18). Test names keep their old words until the
  code they test changes.
- The advisory list the approval's vulnerability check reads (`advisories.ts`) is brought up to date by hand before
  each release until a release step does it.
- The sandbox's dependency `workerd` has a native binary per operating system and needs glibc: the image is Debian slim,
  not Alpine.
- The developer docs have a page on writing an untrusted plugin (a sandbox package); the user guide explains uploading
  and the consent.
- Its tables: `plugins`, `plugin_packages` (the installed server packages), `plugin_approvals` and `plugin_package_pending`,
  `untrusted_plugins` and `untrusted_plugin_settings`, and `plugin_backups`; every plugin's kv is in `plugin_kv`.

- The consent screen and the Plugins page read one declaration for both kinds of plugin: the manifest part and its
  schema, what each capability gives an untrusted plugin, optional capabilities and the generated screens. The abilities list, the
  sandbox's capabilities and the manifest's `services` were migrated into it; a package without a signed declaration is
  refused.
- The official plugins' schedules, public routes and event handlers use their own tables, settings and core's
  capabilities (email), which check no permission, so most need `uses: []`. Their audit entries say
  `plugin:<name>` instead of "System".
- A plugin may upload media, publish and delete entries, and ask for rebuilds as itself, when its `uses` list them and
  the admin agreed.
- `rebuild.request` is grantable (the website plugin's `requestRebuild` needs it); MCP still never reaches it.
- A plugin's code that copies its context (`{ ...ctx }`) cannot call `actAsPlugin` with the copy; deriving one with
  `Object.create(ctx, …)` still works.
- An untrusted plugin can keep a page up to date and remind the admins of something later, without being trusted (point
  12); the bridge gained two calls, each checked against the capability first.
- Once point 20 is built, untrusted plugins can keep caches fresh and send digests without becoming trusted. The worker
  container role then calls into the sandbox on a timer; the sandbox runs in every container role already, so nothing
  new needs deploying. [0011](0011-trusted-and-untrusted-plugins.md)'s "what it does not get, for now" loses schedules
  in the same change.

## Revisit when
- Clients want plugins from third parties at scale: a review step or a marketplace, not just a key or an approval.
- A plugin needs a part this model can't load at runtime.
- An operator wants untrusted plugins with more than the sandbox gives: a capability of its own
  ([0011](0011-trusted-and-untrusted-plugins.md)), never trust without a signature or an approval.

- A capability is needed that the declaration can't parameterise.
- `content.read` proves too wide for a grant (it reaches settings, data sources and scheduled publishes): split it.
- An admin's per-form connection of forms to plugins is wanted after 0.1.0 (0014 point 14); editors could do it only through a forms action of
  its own, outside the plugins' grants.
- An untrusted plugin needs schedules more often than every 15 minutes, or runs longer than 10 seconds (point 20).
- Untrusted plugins get queues ([0007](0007-postgres-and-redis.md) point 8), which may
  suit some timed work better than schedules (point 20).
- Untrusted plugins get a personal data part: then `files` may open to them (point 21.3).
