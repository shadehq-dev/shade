# 0007 — Plugins are trusted or untrusted

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates how plugins reach an instance and
how far they are trusted: old records old 0044 (installed plugins), old 0034 and old 0040 (the sandbox, signatures,
blocks and admin pages), old 0011 (switching on and off, settings, the guided turn-off, uninstall), old 0031 points 1
and 2 (the SDK and the native and sandboxed kinds, EmDash as prior art), with old 0050's "What this is not", old 0053
point 8, old 0055 point 2, old 0056 point 9, old 0057 point 6 and old 0017's amendment (clients get plugins).

*Amended* in place on 21 October 2026, settled with Dimitri: point 6 (approving needs two-factor or a passkey), its
threat row and a rejected alternative.

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2, 3 and 4 ([0004](0004-the-code-and-the-api.md) point 18):
point 7 (the switch, the badge and the kv), the threat rows' test files and *Consequences*.

*Amended* on 21 October 2026: point 2's reasons a package is left out at start gain `capabilities`, with the
capabilities declaration ([0008](0008-one-capabilities-declaration.md)).

*Amended* on 21 October 2026: trust is visible (the plugin platform's trust pull request): point 1 (SHADE works trust
out with `trustOf`, and refuses a plugin that claims it), point 3 (`trust` is a reserved name), point 5 (the instance's
trust on the Plugins screen), point 7 (a trust badge for every plugin, replacing the *Untrusted* badge) and two threat
rows (trust claimed by a plugin; a signed sandbox package).

*Amended* on 22 October 2026 (messages replace polling, plugin platform design §7.1 item 5): the plugin switch,
custom roles and the sandbox reload are announced between containers through Redis instead of polled (*What changed*;
point 7), as [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3 says. Settled with Dimitri: the
untrusted plugins' switch and versions keep a 5-second re-read, so a sandbox stop or switch reaches every container
within 5 seconds even when its message is lost (point 7).

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): schedules run
on the worker container role's `Scheduler`, whose test now proves that a switched-off plugin's schedules wait (*Threat
model*). The sandbox of untrusted plugins, with its 5-second re-read of their switch, runs in every container role, the
worker's included: a schedule's hooks (a scheduled publish) reach untrusted plugins there as they do on the admin
([0002](0002-an-instance-anywhere-docker-runs.md) point 3).

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the paths and the cited test titles follow the code's new names.

*Amended* on 23 October 2026 (the approval flow pull request, plugin platform design §7.1 item 11): point 6 is built. The setting is `SHADE_PLUGIN_APPROVAL` (off by default, read only from the environment); points 2, 5 and 6, the threat rows on a changed package and on approving with a stolen session, and *Consequences* say how, and new threat rows cover a replayed sign-in, a non-admin, the setting off and a revoked approval.

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`), so a plugin's public routes are under `/api/v1/user/<name>/…`. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 29 October 2026 (editor plan C9, Dimitri, 28 October 2026: "remove now, rebuild next" and the theme on the canvas): a sandbox package no longer declares blocks built from SHADE's blocks. Its manifest has settings, routes, hooks, email and admin pages; the consent no longer lists blocks, a package that declares them is refused at upload, and one installed before loads without them. A trusted plugin's site part keeps only its `head`; what the official plugins showed as blocks comes back as starter components.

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
  (to be built). Signing alone no longer defines the kind.
- Trust is the operator's: whoever runs the instance sets the trusted keys. RG Digital's key is trusted on the instances
  RG Digital runs, on Coolify or anywhere else ([0002](0002-an-instance-anywhere-docker-runs.md)); nothing in core
  assumes RG Digital or Coolify.
- Old 0044 point 3 said an unsigned package runs sandboxed. It does not: a package's Node code cannot be sandboxed, so
  an unsigned, unapproved package is not run at all, and only sandbox packages (format 1) are untrusted (point 1).
- What a plugin may do is one capabilities declaration ([0008](0008-one-capabilities-declaration.md)), replacing the
  sandbox's three capabilities and the signed abilities list. This record keeps how plugins arrive and run.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): trusted and
  untrusted are the only names of the two kinds (was signed and unsigned, native and sandboxed, installed and uploaded,
  "full access"); **sandbox package** (format 1, was "plugin file") and **server package** (format 2, was "package");
  "the sandbox" is only the runtime; `schedules` (was `jobs`); `kv` (was key-value storage); user routes and user roles
  (was visitor routes and visitor groups); team members (was editors). Where code still uses an old name it is renamed
  by the naming pull requests ([0004](0004-the-code-and-the-api.md) point 18).
- The plugin switch, custom roles and the sandbox reload are announced between containers through Redis instead of
  polling ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md); built on 22 October 2026). Plugin data
  stays in Postgres; the old idea of a SQLite file per sandboxed plugin is dropped there.

*Amended* on 23 October 2026 (the `pluginFetch` pull request, plugin platform design §7.1 item 12): point 7's gate
and point 9 say how outgoing calls are held to the declared hosts. An untrusted plugin's `/egress` and a trusted
plugin's `pluginFetch` share one set of rules (`shade/kernel/outbound.ts`): every address a host resolves to must be
public, the connection goes to the address that was checked, redirects are followed by SHADE and checked hop by hop,
10 seconds and 5 MB. The egress checked host names only before: a declared public name that resolved inside the
server's network was let through. Threat rows on an untrusted plugin reaching the local network through DNS or a
redirect, on its calls' time and size, and on trusted code calling past `pluginFetch` join the table.

## Decision
1. **Two kinds of plugin.**
   - **Trusted**: a server package that a trusted key signed (point 5) or that an admin approved (point 6). It runs
     inside the API's process, with its own tables and migrations, routes, schedules, hooks, admin screens, blocks,
     collections, MCP tools and core's capabilities. Its declaration ([0008](0008-one-capabilities-declaration.md))
     bounds what core grants it (`uses`, what it may do acting as itself, its hosts on the SDK's fetch), not what its
     code can technically do: it can do anything the API's process can, and the consent screen says plainly that it can
     read and change everything.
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
     `modules`, `capabilities`, `abilities` for a package built before the capabilities declaration, `requires`), so
     one bad package never stops an instance.
3. **Core never knows a plugin.** No code, table, migration, text, build step or test of core names a plugin or reaches
   into a plugin's folder; core only offers the manifest parts any plugin fills. A plugin brings its collections'
   tables, its texts, its styles and its tests (unit and Postgres tests with `@shadestack/plugin-sdk/testing`, browser
   tests that install the package on a test instance). Core's tests use fixture plugins
   (`shade/kernel/plugins/fixtures`: `content-probe`, `dev-probe`, `entry-probe`, `lead-probe`, `package-probe`,
   `loader-test`, `slot-probe`, `test-consent`, `user-probe`), never a real one. `scripts/plugin-names.mjs` keeps it
   true: an ESLint rule for code and a check of every other file, with the official plugins' names and those in the
   workspace's `plugins/` folder; `website`, an everyday word, is flagged only as the plugin names itself (`website-…`,
   `website_…`, `website.…`, `plugins/website`). Outside a plugin's own folder, a plugin's name may only appear in
   comments.
   - A plugin's browser tests run on the test instance with the plugin installed: `SHADE_E2E_PLUGINS` names the plugins,
     and `@shadestack/e2e/plugin-config` gives a plugin's Playwright config. `checkPluginTexts` (the SDK's testing
     entry) checks a plugin's texts the way core checks its own.
   - A plugin may not take a name core reserves (`RESERVED_NAMES` in `shade/kernel/plugins/loader.ts`: core's action
     namespaces, parts, built-in collections and URL prefixes, among them the areas for managing plugins under
     `/api/plugins`: `catalog`, `packages`, `uploads`, `capabilities` and `trust`). `analytics` left that list when analytics became a
     plugin (old 0047).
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
     instance and a new one is made. Tools: `plugin-keys` (a key pair) and `sign-plugin <file> <private key>` in the
     API's console, and `shade-plugin sign` (key from `SHADE_PLUGIN_SIGNING_KEY`).
   - A client who leaves adds their own key and signs their own plugins from then on ([0001](0001-what-shade-is.md)).
   - The Plugins screen shows the instance's trust, for admins (`GET /api/plugins/trust`, `plugins.read`): first, in
     plain words, what trusted and untrusted plugins may do, how many of each kind run and whether untrusted plugins
     are allowed; then, in technical details closed until opened, the keys it trusts by name and fingerprint (the
     first 8 characters of each key's SHA-256, never the key), whether approvals are on, whether development
     folders are loaded, and each approved package's hash.
6. **Trusted by approval** (built 23 October 2026). For operators who don't sign, an approval flow the operator switches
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
     failure is audited (`plugins.approve-failed`);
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
     settings format with `secrets`, `routes` (`{ method, path, auth: 'public' | 'session', rateLimit }`), `hooks`
     (`onEntryPublish`, `onEntryUnpublish`, `onPublish`, `onUnpublish`), and `code`: one ES module in the Workers format
     (`export default { fetch(request, env) }`), which may import `shade`, a small module SHADE adds (`connect(env)`),
     to call SHADE.
   - **The runtime**: `workerd` (Apache-2.0), one child process per plugin, started only while at least one untrusted
     plugin is on, in each role that serves plugin routes. Each plugin listens on its own port on 127.0.0.1 and answers
     only SHADE. It has no `process`, no file system and no environment; it is started with only what `workerd` needs,
     never the API's secrets.
   - **Its only way out is a gate**: a second, SHADE-written worker is both its `SHADE` binding and its
     `globalOutbound`. The gate adds the plugin's identity and a random token per start that the plugin never sees, and
     sends everything to the API's **bridge** on 127.0.0.1: `/rpc` for calls into SHADE, each checked against what the
     admin approved; `/egress` for its `fetch`, only to its declared hosts, over https, with a time and size limit.
     Hosts are public host names, never IP addresses or names of the local network. Since 23 October 2026 the egress
     also resolves the host itself, refuses it when any of its addresses is inside the server's network (private,
     loopback, link-local and the cloud metadata service, carrier-grade NAT, unique-local, multicast, reserved, in
     IPv4 or IPv6, mapped forms included), connects to the address it checked, and follows redirects itself, at most
     five, each checked like the first: the same rules as a trusted plugin's `pluginFetch`
     ([0008](0008-one-capabilities-declaration.md) point 3). A refusal is counted for the plugin.
   - **What it gets**: its own `kv` storage (in Postgres), its own settings with secrets, and what its declaration
     allows: reading published content and the read models of plugins by their path, emailing the instance's admins
     (never other addresses, so no spam or phishing in the client's name), calling its hosts, blocks built from existing
     blocks, and admin pages described with fields.
   - **Blocks built from existing blocks**: a name, label, icon, fields (text, textarea, richtext, image, link, select,
     toggle, number) and a template of built-in blocks whose text properties may hold `{{field}}`. Registered as
     `<plugin>.<name>` while the plugin is on; the site expands the template with the values when it renders, so no
     plugin code reaches visitors and any framework can render it.
   - **Admin pages described with fields**: a slug, a title in Dutch and English, an icon and fields, rendered by SHADE
     as a form under the plugin's sidebar group, for admins only, saved into the plugin's kv under the page's slug.
     No plugin code runs in the admin.
   - **What it does not get, for now**: writing content, drafts, team members or user accounts, form submissions,
     orders or any personal data, schedules, user routes, user roles, `uses`, `requires` and `shares`, admin parts in
     Vue, and the hook `onErrorReported`. A later decision may open one of these as a capability of its own (old 0034's
     "later" list named writing content and jobs); never what a trusted plugin can do. Its page hooks hear only
     public content, by id, for entries of collections with an address. Opened since: live updates of its public GET
     routes and notifications to the instance's admins ([0028](0028-more-capabilities-for-untrusted-plugins.md)).
   - **Its routes**: public ones under `/api/v1/user/<name>/…`, each with a rate limit; session ones under
     `/api/plugins/<name>/…`, which get the team member's id and role.
   - **Limits**: 10 seconds per call into the plugin, 1 MB per bridge call, a rate limit per plugin on the bridge. Each
     process's V8 heap is capped through `workerd`'s `v8Flags` (`--max-old-space-size`, `SANDBOX_MEMORY_MB`, 128 by
     default). A watchdog in the API reads each process's CPU time and resident memory every few seconds (Linux `/proc`,
     where the image runs): over `SANDBOX_CPU_PERCENT` of one core averaged over a minute (50 by default), or resident
     memory over twice the heap cap, the process is stopped and the plugin switched off, with the reason on the Plugins
     screen ("Stopped: it used too much CPU"), in the audit log (`plugins.limit`) and in a security alert. On Windows
     and macOS (development) only the heap cap applies. A process that stops by itself goes to the error log as source
     `sandbox`.
   - **Upload and consent**: off by default. The Plugins screen's switch for untrusted plugins ("Allow untrusted
     plugins"), for admins, with a warning; without it, uploads are refused. Upload, consent (the declaration in plain
     words, Dutch and English), confirm by typing the name; installed switched off, then switched on. An update asking
     for more asks again. Removing deletes the plugin, its kv and its settings after a typed confirmation, with an
     export of its kv offered first. Every step is audited.
   - A sandbox package may carry a signature too, made the same way. One signed by a trusted key installs while uploads
     are off, and the consent says who signed it; it still runs in the sandbox, untrusted, and consent is still asked: a
     signature says who made it, not what it may do. A key the instance doesn't trust counts as unsigned, and the
     consent screen says so. An update of such a plugin that is unsigned, or signed by another key, counts as unsigned
     and is warned about.
   - The Plugins screen gives every plugin a trust badge, as SHADE worked it out, in plain words: *Trusted* or
     *Untrusted*. Tapped or clicked, it says in one sentence what that means, and who signed or approved the package
     where that is known (a signed sandbox package stays untrusted). A plugin that needs more memory than its cap runs out of memory in its own process
     only; the API and other plugins carry on.
   - Its blocks join the public site data, and the block registry gains them at runtime, loaded the way custom roles are
     (re-read after a change, in every process).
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
   - **Off means unreachable, enforced on the server**: routes answer 404; schedules, hooks and AI tools stop; its
     permissions are refused (`can` refuses actions of plugins that are off, for admins too); its admin pages, sidebar
     entries, parts and blocks are hidden. The switch (`shade/kernel/plugins/switch.ts`) is browser-safe: the server
     sets it from the `plugins` table, the admin from the catalog endpoint; because `can` refuses, sidebar entries and
     plugin collections disappear without checks of their own. Item pages of a switched-off plugin's collections leave
     the site: their templates are skipped, so a build never trips over a collection it may not read
     ([0013](0013-website-editing-is-an-official-plugin.md)). The site rebuilds when a plugin with site parts or visitor
     routes is switched. Switching is serialised by a Postgres advisory lock (`shade:plugins`), which it keeps: it
     guards a transaction on records, not work in flight
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). So a plugin and one it requires cannot be
     switched off together.
   - **Settings**: the manifest declares a schema; the admin generates the form with the standard field components.
     Values are stored in `plugins.settings`; secrets in `plugins.secrets`, sealed with AES-256-GCM, the key derived
     from `APP_SECRET` through HKDF (`shade/kernel/vault.ts`, `ctx.vault`). A secret is sent once and never returned;
     leaving it out keeps it, `null` clears it. A plugin with incomplete settings shows "Needs setup" and cannot be
     switched on. A plugin reads its own settings only ([0008](0008-one-capabilities-declaration.md)).
   - **Hooks**: `onEnable`, `onDisable`, and `onUninstall` (after the backup, before the data goes; throwing stops the
     uninstall).
   - **Turning a plugin off is a guided flow**: (1) an impact report: entries using its blocks (working copy and
     published version, found with a JSON path search over every blocks column: `findBlockUsers` in
     `shade/features/entries/server/refs.ts`), its collections' entries and public item pages in every language, open
     business it reports (unpaid orders, upcoming bookings), plugins that require it, and the data kept, with counts;
     (2) its guards, which can block (bookings in the next 24 hours) or warn, a failing guard counting as blocking; (3)
     site choices: hide its blocks (kept, back when it returns) or remove them (new working copies; published versions
     keep them hidden until the next publish), and temporary redirects (302) for its item pages while it is off, removed
     when it is on again; (4) an optional export of its data; (5) typing its name when it holds data; (6) carrying it
     out: everything of it stops, redirects go live, the site rebuilds, an audit entry records the choices, other admins
     are emailed in their own language when email is set up; (7) afterwards "Off, data kept", with turn on again, export
     or uninstall. A plain switch off takes the same path, with blocks kept.
   - **Uninstall** is the only destructive step, and needs `plugins.manage`. A backup comes first: a JSON copy of its
     settings without secrets, its tables and its collections' entries, in `plugin_backups` in the same database (not a
     full database backup), which admins can download or delete and are asked to delete when no longer needed, since it
     may hold personal data. The backup reads the collections without the plugin's own permissions, which are refused
     while it is off. Then its tables are truncated and its entries deleted (versions and translations follow); the
     tables stay, empty. Its name is typed again.
   - Privacy requests (find, export, erase a user's or visitor's data) reach plugins that are off too
     ([0018](0018-privacy-and-the-european-market.md)).
9. **The SDK is a contract, not a sandbox.** `@shadestack/plugin-sdk` is the one entry a plugin imports; behind it core
   can change ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). In the words of the old record, kept as they
   were: "A trusted plugin (decision old 0044) runs inside the API's process with full access: it could import core's
   files or read memory. The SDK's surface is the contract and keeps honest code from reaching too far by accident; it
   is not a sandbox. Untrusted code runs as an uploaded plugin, in its own process (decisions old 0034, old 0040)."
   The quotation keeps its old words: "full access" there means trusted, "an uploaded plugin" untrusted. Against
   trusted code that sets out to get around SHADE's checks, the defence is who may sign or approve, and the review
   before. The same holds for its outgoing calls (23 October 2026): `pluginFetch` is the documented, required way, and
   SHADE enforces its rules on every call through it; a trusted plugin that calls Node's `fetch` or `node:https`
   itself is not stopped. `shade-plugin build` warns its author, and the approval checks show an admin the calls of
   the global `fetch` and the network modules a package imports. That is a convention made visible, not a wall.

**Prior art: Cloudflare's EmDash** (MIT, Astro-based, 1.0 in September 2026), which also runs on Node without
Cloudflare's services: native plugins in the main process with full access, shipped with a redeploy; sandboxed plugins
installed from the admin with only the capabilities approved in a consent dialog (new ones in an update approved again),
in `workerd` as a child process, reaching EmDash only through a bridge that checks every call, outgoing requests only to
listed hosts, no database access (their own collections and key-value storage), admin screens described in JSON, only
native plugins rendering on the site, and plugins from signed registry records. Its Node runner had no CPU or memory
caps (a 30-second wall time). SHADE took the split, the runtime and the bridge, and differs where noted: storage through
SHADE, admin pages from SHADE's own field definitions, blocks only from existing blocks, and caps per process. EmDash's
registry is on the AT Protocol, its admin JSON is Block Kit, and on Cloudflare its sandbox runs in Dynamic Workers.

## Rejected alternatives
- **A catalog built into every image.** Every client got every plugin's code, a client could not own the code made for
  them, and nobody else could ship a plugin. Replaced by installed packages.
- **Unsigned uploads that can do anything, as WordPress has.** Reaching the database and the vault's secrets from code
  nobody reviewed is WordPress's main security problem. Trusted code is signed or approved.
- **Isolating plugins with a Postgres role and schema each, a Node permission-model process, and admin screens in a
  sandboxed iframe** (the first sketch). Large, and `workerd` gives a stronger boundary for what untrusted plugins need;
  trusted plugins need full use of core's services.
- **cgroups or a container per untrusted plugin.** They need privileges a hosted container doesn't have; a process per
  plugin with a heap cap and a watchdog does without. A plugin needing a container of its own declares a side container
  ([0002](0002-an-instance-anywhere-docker-runs.md)).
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
| An unsigned or tampered server package running as trusted | Only packages a trusted key signed install and load; a change after signing breaks the signature | `shade/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/plugin-sdk/tools/package.test.ts`: "signs a package so an instance trusting the key accepts it, and refuses it once changed"; `shade/features/plugin-manager/server/signatures.test.ts`: "refuses a file changed after signing, and counts unknown keys and no signature as unsigned", "writes the same JSON whatever the order of the keys" |
| A plugin claiming trust in its manifest or package | Trust is worked out from the package and the instance's state only (`trustOf`); a `trust`, `trusted` or `approval` key is refused | `shade/kernel/plugins/trust.test.ts`: "never reads trust from the manifest: trust, trusted and approval keys are refused", "does not run a server package that no trusted key signed and nobody approved"; `packages.test.ts`: "works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0007)" |
| A signed sandbox package running as trusted | The package's format sets the ceiling: a sandbox package is untrusted whoever signed it | `trust.test.ts`: "keeps a sandbox package untrusted, even when a trusted key signed it" |
| A package whose key the operator removed still running | Every start checks packages again and leaves out what no longer checks out, saying why | `packages.test.ts`: "loads at start only what still checks out against the trusted keys", "says why it left a package out at start, on the Plugins screen too, and asks no restart for it" |
| A changed package keeping its approval | The approval is for one hash; another hash is untrusted until approved again; a new version waits while the approved one runs | `shade/kernel/plugins/trust.test.ts`: "trusts an approved package only for its hash: one changed byte is untrusted again"; `shade/features/plugin-manager/server/approvals.test.ts`: "leaves a package changed after its approval out at the next start: one changed byte is another hash (decision 0007)", "keeps the approved version running until a new version is approved" |
| Approval with a stolen session, or unseen | Signing in again with the password and two-factor or a passkey, never the password alone; an admin with neither is refused; failures audited and limited; an alert to every admin | `shade/features/plugin-manager/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "limits signing in again to five attempts per team member in a quarter hour, each failure audited", "records the hash, the approver and the time, audits plugins.approve and raises the plugins alert"; e2e `plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0007)" |
| A replayed sign-in: a ticket used twice, from another session, by another admin or for another package | The ticket is single use, five minutes, bound to the team member, the session and the hash | `shade/features/plugin-manager/server/approvals.test.ts`: "uses a ticket once, for one session and one package hash" |
| Someone other than an admin approving, or a plugin approving itself | `plugins.manage` and a signed-in team member on every step; `plugins.*` is never a plugin's | `shade/features/plugin-manager/server/approvals.test.ts`: "never lets a plugin's own actor approve, install or revoke (plugins.* is never grantable)"; `apps/api/src/routes/access.test.ts`: "answers every route as the table says, for every actor" |
| Approvals used where the operator never switched them on | `SHADE_PLUGIN_APPROVAL` is off by default and read only from the environment; off, no route exists and approved packages don't run | `apps/api/src/config.test.ts`: "reads SHADE_PLUGIN_APPROVAL as off by default"; `access.test.ts`: "ignores approvals and mounts no approval routes while SHADE_PLUGIN_APPROVAL is off"; `shade/features/plugin-manager/server/approvals.test.ts`: "answers NOT_FOUND to every approval call while approvals are off", "ignores approvals while SHADE_PLUGIN_APPROVAL is off: an approved package is left out at start, saying so"; `trust.test.ts`: "ignores approvals while SHADE_PLUGIN_APPROVAL is off" |
| A revoked approval still running | Revoking switches the plugin off everywhere, keeps it off and leaves it out at the next start | `shade/features/plugin-manager/server/approvals.test.ts`: "leaves a revoked package out at the next start, with the reason" |
| A sandbox package or a package claiming trust getting approved | Only server packages are approved; a claim is refused as at install | `shade/features/plugin-manager/server/approvals.test.ts`: "never approves a sandbox package or one that claims trust: they stay what they are" |
| A plugin reading the instance's environment (database URL, `APP_SECRET`) | `shade-plugin build` refuses code that reads environment variables; secrets are sealed settings | `package.test.ts`: "refuses a plugin whose own code reads environment variables: its secrets are encrypted settings" |
| A plugin reading another's secrets, or secrets sent back to the browser | Sealed, sent once, never returned; read only by their own plugin | `shade/features/plugin-manager/server/plugins.test.ts`: "keeps secrets encrypted and never sends them back" |
| A package unpacked outside its folder | Paths are checked before unpacking | `shade/features/plugin-manager/shared/packages.test.ts`: "refuses a path that would leave the plugin folder when unpacked, and a package without plugin.mjs" |
| An untrusted plugin reaching data, the environment or hosts it was not given | No environment, the gate, calls checked against what was approved, https to its own hosts only | `apps/api/src/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https", "passes only what workerd needs to start, never the API's secrets"; `shade/features/plugin-manager/server/untrusted.test.ts`: "lets the plugin call only what it was given" |
| An untrusted plugin calling the local network | Hosts are public names, never IP addresses or local names | `shade/features/plugin-manager/shared/untrusted.test.ts`: "may not be IP addresses or names of the local network" |
| An untrusted plugin reaching the local network through a declared name: a DNS answer pointing inside, DNS rebinding, or a redirect | The egress resolves the name once, refuses any internal address, connects to the address it checked and follows redirects itself, each hop checked; refusals counted for the plugin | `apps/api/src/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused", "refuses an undeclared host, http and other ports, counted for the plugin"; `shade/kernel/outbound.test.ts`: "resolves once and connects to the address it checked, so DNS rebinding cannot swap it" |
| An untrusted plugin's call holding the API up, or filling its memory | 10 seconds for the whole call, redirects included; at most 5 MB of answer, after decompression | `bridge.test.ts`: "refuses an answer over 5 MB and gives up after 10 seconds", "follows at most five redirects, and refuses the sixth" |
| Trusted code calling out past `pluginFetch` | Not stopped (point 9): the build warns its author, the approval checks show it | `shade/plugin-sdk/tools/package.test.ts`: "warns when a plugin's own code calls out past pluginFetch: the global fetch or node's network modules (decision 0008 point 3)"; `shade/features/plugin-manager/server/approval-checks.test.ts`: "flags calls of the global fetch and node network modules, past pluginFetch (decision 0008 point 3), not a method named fetch" |
| Another process on the server calling an untrusted plugin | Its port answers only SHADE | `host.test.ts`: "answers only SHADE: another process on the server gets 403 from the plugin's port" |
| An untrusted plugin using the server's CPU or memory | A process each, a heap cap, a watchdog that stops it and switches it off | `host.test.ts`: "runs each plugin in its own process, and the watchdog stops one that uses too much CPU (decision 0007)", "caps the V8 heap of each plugin process", "averages CPU over the window and checks resident memory at once"; `untrusted.test.ts`: "is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0007)" |
| Uploads without the admin allowing them, or an update quietly asking for more | The switch is off by default; an update asking more asks again | `untrusted.test.ts`: "refuses uploads until an admin allows them", "installs after the typed consent, switched off, in the catalog", "asks again when an update asks for more, and keeps the switch and settings"; e2e `plugins-untrusted.spec.ts`: "uploads a plugin, consents, runs it in the sandbox and removes it" |
| A signed sandbox package's update losing its signature unseen | It counts as unsigned and is warned about | `untrusted.test.ts`: "installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0007)"; e2e `plugins-untrusted.spec.ts`: "installs a plugin signed with a trusted key while uploads are off" |
| Untrusted code reaching visitors or the admin | Blocks only from built-in blocks; admin pages from fields; no Vue parts | `shade/features/plugin-manager/server/plugin-blocks.test.ts`: "refuses templates with other blocks than built-in ones, unknown fields, or invalid props"; `shade/features/plugin-manager/server/admin-parts.test.ts`: "leaves admin parts to plugins with full access: an uploaded plugin may not have them" |
| An untrusted plugin asking for user routes, `uses`, form submissions, `requires` or `shares`, or user roles | Not parts it may have; refused at load | `shade/kernel/plugins/loader.test.ts`: "refuses user routes in an uploaded plugin: they keep public and session routes (decision 0011)", "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0010)", "leaves requires and shares to plugins with full access: an uploaded plugin may not declare them", "refuses every part an uploaded plugin may not have, not only the ones listed once"; `shade/features/users/server/manifest.test.ts`: "is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)" |
| An untrusted plugin taking a trusted plugin's name | Refused | `untrusted.test.ts`: "refuses the name of a built-in plugin" |
| A plugin's name inside core | The plugin names rule | `scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A switched-off plugin's schedules still running | Schedules of a plugin that is off wait | `shade/kernel/schedules/scheduler.test.ts`: "skips schedules of plugins that are off" |
| Someone other than an admin installing, switching or removing plugins | `plugins.manage`, admins only, no custom role, never a plugin | `plugins.test.ts`: "leaves plugin management to admins" |
| One failing plugin leaving others half-registered | Loading is all or nothing per plugin, and keeps those loaded before | `loader.test.ts`: "is all-or-nothing: a failing plugin leaves nothing registered", "keeps the plugins loaded before when registering fails halfway" |

Not covered: trusted code that sets out to get around SHADE's checks (point 9).

## Consequences
- Clients get plugins, installed per instance and updated on their own; the image stays one for every client.
- Words: "trusted" and "untrusted" replace "signed" and "unsigned", "native" and "sandboxed", "installed" and "uploaded"
  (and "full access") in the docs, the admin and new code; "sandbox package" and "server package" name the files. The
  capabilities and trust pull request ([0004](0004-the-code-and-the-api.md) point 18) renamed the code names that
  carried the old words and that nothing stores or signs (`setUntrustedPlugins`, was `setUploadedPlugins`; "Allow
  untrusted plugins", was "Allow uploaded plugins"; `untrusted.ts`, was `uploads.ts`; the bridge's `kv.*`). What is
  signed or stored kept its name until the capabilities declaration was built or the plugin host tables were renamed
  (both done; the tables are `untrusted_plugins` and `untrusted_plugin_settings`; what still keeps an old name is listed
  in [0004](0004-the-code-and-the-api.md) point 18). Test names keep their old words until the code they
  test changes. SDK names among them change directly in `contract.json` with a release note while 0.1.0 is unreleased
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The approval flow is built (23 October 2026): `SHADE_PLUGIN_APPROVAL`, the Approvals panel, `plugin_approvals` and
  `plugin_package_pending`, the checks with the advisory list shipped in `advisories.ts`, signing in again, the
  `plugins.approve` and `plugins.revoke` audits and their alert, and the start-up check. The advisory list is brought up
  to date by hand before each release until a release step does it.
- The sandbox's dependency `workerd` has a native binary per operating system and needs glibc: the image is Debian slim,
  not Alpine.
- The developer docs have a page on writing an untrusted plugin (a sandbox package); the user guide explains uploading
  and the consent.
- New tables were the plugins, the installed server packages, the untrusted plugins and their storage, and
  `plugin_backups`.

## Revisit when
- Clients want plugins from third parties at scale: a review step or a marketplace, not just a key or an approval.
- A plugin needs a part this model can't load at runtime.
- An operator wants untrusted plugins with more than the sandbox gives: a capability of its own
  ([0008](0008-one-capabilities-declaration.md)), never trust without a signature or an approval.
