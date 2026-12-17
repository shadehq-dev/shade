# 0011 — Plugins are trusted or untrusted, and declare what they do

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except wiring the
plugin catalogue into a release (point 10). How it is built: `shade/modules/packages/packages/README.md` (its "Details
from decision 0011" hold what left this record), `shade/kernel/README.md`, `shade/modules/errors/errors/README.md` and
`shade/modules/audit/audit/README.md`. Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 1, 5 and 10; the body changes with the batch that builds each. Changes: [history](history/0011.md).

## Context
A client's system is SHADE, the official plugins it needs and a plugin of its own ([0001](0001-what-shade-is.md)).
Plugins began as a catalogue built into every image; every plugin is now a package installed per instance, so a client
owns the code made for them. SHADE is self-hosted, and owners should choose what they run, with SHADE regulating what
custom plugins can do (old 0031, Dimitri). An SDK alone cannot enforce that: code in the API's process can import a
database driver or read the environment. So code nobody reviewed runs in a separate process behind a gate, and code in
the API's process is signed or approved. Whether a plugin is trusted rests on two facts about its package, **signed** by
a key the operator trusts or **approved** by an admin, never on a name it gives itself. Trust is the operator's: none
is trusted by default, the key that signs the official plugins is published in the docs, and an operator may trust it
or build a plugin from source and sign it with their own key ([0001](0001-what-shade-is.md) point 15.2).

What a plugin may do was three lists (the sandbox's capabilities, a package's signed abilities, `uses`). Dimitri chose
(20 October 2026) one declaration for both kinds, from which the consent screen and the Plugins page are generated, and
settled its names on 21 October 2026. Prior art: Cloudflare's EmDash (MIT) splits native and sandboxed plugins the same
way, in `workerd` behind a bridge; SHADE took the split, the runtime and the bridge, and differs in storage through
SHADE, admin pages from SHADE's own fields, nothing of a plugin on the site but data, and CPU and memory caps per process.

## What it decides
1. **Two kinds of plugin, named by what they are given.** Trusted and untrusted are their only names.
   - **Trusted**: a server package a release key of the image signed — **official**, [0019](0019-kernel-modules-and-flavours.md)
     point 6.1 — or a trusted key signed (point 5) or an admin approved (point 6). "Official" names the signer, never a
     kind of trust: an official package is trusted exactly as a signed one, with no operator key and no approval. It runs in the API's
     process, with its own tables, migrations, routes, schedules, admin screens, collections, site part and MCP tools,
     and can do anything that process can; its declaration bounds what core grants it (its `uses`, what it may do as
     itself, its hosts), not what its code can do, and the consent says plainly that it can read and change everything.
     Its `ctx.db` runs as the plugin, and row-level security lets it reach only its own tables (and SHADE's data only
     through the SDK's services); that catches a plugin's mistakes, not a hostile plugin, which could get around it
     from inside the process ([0019](0019-kernel-modules-and-flavours.md) point 8.2.1, built 3 December 2026).
   - **Untrusted**: a sandbox package, run in `workerd` behind a gate (point 7), reaching only what its declaration lists
     and the admin approved. A sandbox package is always untrusted, whoever signed it.
   - A server package neither signed by a trusted key nor approved does not run: its Node code cannot be sandboxed.
   - **SHADE works trust out, never the plugin**, from the package and the instance's state only, at install and at every
     start. A manifest or package with a `trust`, `trusted` or `approval` key is refused.
   - The docs, the admin and the code say trusted and untrusted (not signed and unsigned, native and sandboxed,
     installed and uploaded, or "full access"); test names keep their old words until the code they test changes.
2. **Every plugin is installed; none is built in.** A plugin is one package file, installed in the admin or by the
   operator; the official plugins are server packages like any other, and a fresh instance has none. A server package
   holds its code (on the instance's own SDK and the few modules SHADE shares), its migrations (only adding: removing a
   plugin keeps its tables until an admin deletes its data), its admin screens, site sources, texts in both languages and
   its signed declaration. Installs, updates and removals take effect after a restart; a plugin updates on its own,
   without a new image, in the same waves as SHADE's updates ([0004](0004-an-instance.md)). A package names the SHADE
   versions it works with, and SHADE refuses one made for another version. At start the API loads what still checks out and leaves out the rest with the reason, so one bad package never stops an instance.
3. **Core never knows a plugin.** No code, table, migration, text, build step or test of core names a plugin or reaches into its
   folder; core offers manifest parts any plugin fills, and its tests use fixture plugins. A lint check keeps it true;
   outside its own folder a plugin's name appears only in comments. A provider is named only in its driver and settings,
   so another driver replaces it untouched. A plugin brings its own tests on a test instance with it installed, and may
   not take a name core reserves.
4. **Plugins live in their own repositories, joined in one workspace.** `shade` holds core, the SDK and the fixtures;
   each official plugin has its own repository under `shadehq-dev`, a client's plugins the client's. `shade-workspace`
   joins them as submodules in one pnpm workspace, so one `pnpm dev` runs SHADE with every plugin. While core and plugins
   change together, a change lands in every repository at once; once the SDK is published
   ([0005](0005-releases-docs-and-the-native-flake.md)), each plugin depends on a version and is released on its own.
5. **Trusted by a signature.** The operator lists the Ed25519 keys an instance trusts in its environment: no registry,
   outside service or licence check. A package carries a signature of its canonical JSON; a file changed after signing
   is refused, and an unknown key or none is no trust. Every start checks again, so removing a key leaves its packages
   out. The private key is never in a repository or on a server; whoever signs keeps an offline backup key pair that
   every instance also trusts, so a lost or leaked main key is replaced at once. A leaked key is removed from every
   instance and a new one made. A client who leaves signs with a key of
   their own. The project's own packages are signed with the **release key** on the maintainer's machine
   ([0019](0019-kernel-modules-and-flavours.md) point 6.1, built 16 December 2026): the image carries its public
   keys — a `main` and a `backup` — in `shade/kernel/modules/release-keys.json`, read at start and never from the
   environment, so a new key comes only with a new image; a server package a release key signed (`kind: "package"`
   inside the signed bytes) is official: trusted, with no operator key and no approval. The Plugins screen shows admins, in plain words, what each kind may do and how many run, and in details the
   keys by name and fingerprint (never the key), whether approvals and development folders are on, and approved hashes.
6. **Trusted by approval**, for operators who don't sign: off by default, switched on per instance only in the
   environment (no database row, no admin switch, so an admin session can't switch it on). Off, its routes do not exist
   and approved packages are left out. On, an admin may install a server package no trusted key signed:
   - it waits, uploaded and unrun, one version per name, audited; a sandbox package is never approved;
   - the admin signs in again with the password and two-factor or a passkey, never the password alone (an admin with
     neither sets one up first). That gives a single-use ticket for five minutes, bound to the team member, the session
     and the package's hash; five attempts per team member a quarter hour, each failure audited. Approving checks the
     findings, the consent and what the package builds on before it takes the ticket (the consent again under the
     lock), so an unticked consent item costs no second sign-in;
   - SHADE shows the build's automated checks, the modules it imports, its declaration and a vulnerability check of its
     bundled packages against the advisory list shipped with the release, kept up to date by hand before each release
     (no outside call). The checks are information: what code does beyond its declaration shows only when it runs, so
     every start holds the code to its declaration (point 12);
   - the admin acknowledges each finding, agrees to its capabilities and types the plugin's name; SHADE records the hash,
     approver, time and checks, audits it and raises the `plugins` security alert to every admin
     ([0018](0018-errors-alerts-and-security-testing.md)). It runs after the next restart;
   - revoking (the same alert) switches it off at once in every container, its processes and schedules stopping with
     it; it can't be switched on again and is left out at the next start.

   Any change to the code makes it untrusted until approved again; the approved version runs until then. **The checks
   are information, not a sandbox**; approving makes the package trusted, as signing does.
7. **Untrusted plugins run in the sandbox.**
   - **The sandbox package** is one JSON file: who it is (its name never a trusted plugin's), its declaration, settings with secrets, routes, the events it
     hears (ids only), schedules, admin pages, contributions and one ES module in the Workers format.
   - **The runtime**: `workerd` (Apache-2.0, which needs glibc, so the image is Debian slim), one child process per
     plugin, started while any untrusted plugin is on, in every container role, the worker's included
     ([0004](0004-an-instance.md) point 3). It listens on 127.0.0.1, answers only SHADE, and has no `process`, file
     system, environment or API secrets.
   - **Its only way out is a gate** that adds the plugin's identity and a token it never sees and sends everything to the
     API's bridge: calls into SHADE, each checked against what the admin approved, and `fetch`, only to declared public
     host names over https, with a time and size limit. The egress resolves the host itself, refuses any address inside
     the server's network, connects to the address it checked and checks each of at most five redirects, as
     `pluginFetch` does (point 13). A refusal is counted for the plugin.
   - **What it gets**: its own kv (in Postgres), its settings, and what its declaration allows: reading published
     content and plugins' read models, emailing the instance's admins (never other addresses, so no spam or phishing in
     the client's name), its hosts, realtime updates of its public GET routes and notifications to the admins
     (point 21), and admin pages described with fields, rendered by SHADE for admins and saved into its kv; no plugin
     code runs in the admin. **Contributions** are plain JSON, checked by the loader and the receiver, so no plugin code
     reaches visitors.
   - **What it does not get**: writing content, drafts, team members or accounts, form submissions, orders or any
     personal data, account routes and roles,
     `uses`, `requires`, `shares`, admin parts in Vue, the event `errors.error.reported`, private files, webhooks and the
     queue (point 21). Schedules are within point 20's limits. A later decision may open one of these as a capability of
     its own, never what a trusted plugin can do. The events it hears carry ids only, an entry's only for a collection
     with a public API.
   - **Decided by its capabilities** (16 November 2026): a part is allowed when every capability it needs is one an
     untrusted plugin may have, within its limits. Parts needing none (who it is, its declaration, settings, health
     check, contributions) stay open; any other part, and one giving no lines, is refused, deny by default.
   - **Its routes**: public ones, each with a rate limit, and session ones that get the team member's id and role.
   - **Limits**: 10 seconds per call, 1 MB per bridge call, a rate limit per plugin, a V8 heap cap (128 MB by default). A
     watchdog stops a process over half a core averaged over a minute (by default) or over twice its heap cap in resident
     memory, switches the plugin off, and says so on the Plugins screen, in the audit log and in a security alert; on
     Windows and macOS only the heap cap applies. A process that stops by itself is logged once and not restarted until
     its code changes or it is switched off and on; one that failed to start is tried again at each re-read. A plugin
     that needs more memory than its cap runs out in its own process only; the API and other plugins carry on.
   - **Upload and consent**: off by default, behind "Allow untrusted plugins" with a warning. Consent in plain words in
     both languages, confirmed; installed switched off; an update asking for more asks again. Removing deletes it, its
     settings and what core keeps for it after a typed confirmation, with an export of its kv first. All audited.
   - A sandbox package may be signed: one signed by a trusted key installs while uploads are off and the consent names
     the signer, but it stays untrusted and consent is still asked. An update unsigned or by another key counts as
     unsigned and is warned about. Every plugin shows a trust badge, *Trusted* or *Untrusted*, explained in a sentence.
   - A change reloads the sandbox in that process; the others follow at once through Redis
     ([0007](0007-postgres-and-redis.md) point 3), and every container also compares the untrusted plugins' switch and
     versions with Postgres every 5 seconds, so a stop reaches every container within 5 seconds even when a message is lost.
8. **Lifecycle, for both kinds.**
   - **On and off at runtime**, by admins, with no rebuild or migration. **Off means unreachable, on the server**: routes
     answer 404, schedules and AI tools stop, the events it hears wait, its permissions are refused (admins too), its
     admin pages, entries and parts are hidden, its collections' item pages leave the site. The site rebuilds when a
     plugin that shows anything there is switched, and other containers hear of a switch through Redis at once.
     Switching is serialised by a Postgres advisory lock, which it keeps because it guards a transaction on records, not
     work in flight ([0007](0007-postgres-and-redis.md)), so a plugin and one it requires cannot be switched off together.
   - **Settings** follow the manifest's schema; secrets are sealed with the vault, sent once and never returned. A plugin
     with incomplete settings shows "Needs setup" and cannot be switched on; a plugin reads its own settings only.
   - **Hooks**: on enable, on disable and on uninstall (after the backup, before the data goes; throwing stops it).
   - **Turning a plugin off is a guided flow**: an impact report with counts (its entries and public item pages in every
     language, open business such as unpaid orders and upcoming bookings, plugins that require it, the data kept), its guards (blocking, such as bookings in
     the next 24 hours, or warning; a failing guard blocks), temporary redirects (302) for its item pages, an optional
     export, no typed name (its data is kept), then everything stops, the site rebuilds, it is audited and other admins
     are emailed in their own language when email is set up; afterwards it reads "Off, data kept", with turn on again,
     export or uninstall. The redirects go when it is on again. A plain switch off takes the same path.
   - **Uninstall** is the only destructive step, for admins only, refused while it or a plugin requiring it is on. A JSON
     backup comes first (in the same database, not a full backup; downloadable, and admins are asked to delete it when no
     longer needed, since it may hold personal data), read without the plugin's own permissions; its tables are emptied and stay,
     and what core keeps for it is forgotten in the same transaction, each feature saying how. Its payments and webhook
     deliveries are kept, as the audit log is. Its name is typed again.
   - Privacy requests reach plugins that are off too ([0017](0017-privacy-and-the-european-market.md)).
9. **The SDK is a contract, not a sandbox** ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). A trusted plugin
   could import core's files or read memory; the SDK keeps honest code from reaching too far by accident. Against
   trusted code that sets out to get around SHADE's checks, the defence is who may sign or approve, and the review
   before. A trusted plugin calling out past `pluginFetch` is not stopped: the build warns and the approval checks show
   it. For a package the release job signs for the official catalogue, `shade-plugin build --release` refuses the call instead. The manifest has no part for middleware and the loader refuses a key it doesn't know, so no plugin changes core's requests through SHADE; that a trusted plugin
   could still patch the API's process is kept on purpose (14 November 2026).
10. **A plugin catalogue for the first run.** The operator may put a folder of packages and the purposes a site may be
    for in the image. While no plugin is installed, the dashboard leads an admin to a first-run step that preselects
    packages by purpose; each chosen package goes the way a manual upload goes, with the same check, consent and trust,
    after those it requires. Skipping or finishing ends the step for good. Core reads only the folder and names no plugin.
    The workspace builds the catalogue from the official plugins' signed packages (to be built: wiring it into a release).
11. **One `capabilities` declaration** in the manifest and the sandbox package. Each entry names a capability, required
    or optional, with its parameters. Each capability's definition fixes what an untrusted plugin may have of it:
    nothing, all of it, only it (a trusted plugin nothing), or all within limits; a declaration asking more than its kind
    may have is refused at load and install, and the same property decides untrusted plugins' parts (point 7). The schema
    is strict: an unknown capability or parameter is refused, so nothing goes unshown.
    - Untrusted plugins may have `http` (public and session routes), `schedule` (point 20), `kv` (nothing about a
      person), `network` (named hosts, no wildcards, settings or streams), `realtime` (updates, no sockets), `notify` and
      `email` (the admins only), `content` (reading only) and `adminPages`. `cache`, `queue`, `process`, `files`,
      `webhooks`, `events`, `programs`, `accounts`, `rebuild`, `personalData`, `allowedSources`, `sharedCollections` and
      `adminPlaces` (for information) are trusted only.
    - Payments, kv, files and notify take the plugin from the context SHADE gave its code, never from an argument. A call to a
      program `programs` doesn't name is refused and counted. **Health is not a capability**: SHADE measures it.
    - **The manifest's `services` key is gone**: needing email or accounts is a capability; a plugin is switched on only
      once its capabilities are set up, and a capability cannot be switched off while a plugin that is on needs it
      ([0013](0013-capabilities-shade-gives-plugins.md)). A container next to SHADE is a program it requires
      ([0002](0002-what-belongs-in-core.md) point 9.4). A capability not available on this instance is refused when
      required and skipped when optional; a package without a signed declaration is refused.
12. **How the declaration is agreed to.** The build checks the manifest against it and writes it into the package, under
    the signature or the approval hash. The consent and the Plugins page are generated from it in both languages.
    - **One install screen** (16 November 2026) for a signed server package, an approval and a sandbox package, in one
      order: who vouches for it, what trusting it means, its capabilities (what an update newly asks marked, a switch per
      optional one), what its own actor may do, what it builds on, where it shows. Becoming trusted is confirmed by typing
      its name; a sandbox package with a checkbox. An approval adds its checks and signing in again.
    - Installing refuses unless the consent covers every capability the installed version lacked, read under a lock.
      Each manifest part lists its own lines. `uses` is signed beside the declaration and asked the same way.
    - **An update that asks for more asks again** (a capability, host, route, role, ability, table, wider parameter, or an
      optional one made required); taking away asks nothing, and information entries are listed without asking.
    - **Optional capabilities** may stay off at install and be switched on later, audited; SHADE refuses what one gives
      while off, counted for the plugin (point 18).
    - **At start, a package whose manifest does more than its declaration is left out**: the admin agreed to the list,
      not to the code. A package built before a kind existed lists none of it, and loads while its manifest uses none.
13. **Every plugin declares its outbound hosts.** The gate enforces them for untrusted plugins; for trusted ones
    `pluginFetch` calls only the `network` hosts over https on the default port, or a declared setting's current origin,
    with 10 seconds and 5 MB, refusals counted; a plugin calls its build hook through it. Both refuse any address inside the server's network, on every redirect,
    pinned per connection (each checked address in turn, so a host listing IPv6 first works without IPv6). **Every call
    out, and every attempt to open a connection (0014 point 13.6), also counts against 120 a minute per plugin and host**, in a fixed window on shared Redis counters, refused at
    once over it with when to try again, never queued, before the breaker ([0018](0018-errors-alerts-and-security-testing.md) point 13) and no capability refusal.
    A plugin may declare fewer and an admin set fewer; the lowest holds and none raises it. Without Redis each container
    counts its own. Core's own callers keep their breakers, not this limit. The Plugins page shows each plugin's calls in
    the last minute and those refused in the last hour, per host. Experimental
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 16) until a second plugin adopts it; its first user is
    error forwarding, whose send over the limit is kept and recorded. Outside sources for site parts and admin screens are declared too and
    feed the content security policy; a `script` source names one host, never its subdomains.
14. **`uses`: what a plugin's own actor may do with core's actions**: exactly those listed, nothing by default.
    - A use is a core action, one of core's collections' or its own, its own declared actions, or a shared collection of
      a plugin it requires; anything else is refused at load, and the whole load undone.
    - **Grantable core actions**: `content.read`, `media.read`, `media.upload`, `media.update` and `rebuild.request`, and
      publishing and deleting entries of its own and shared collections.
    - **Never grantable** (the classes `admin`, `never-package`, `in-person` and `reauth`, [0010](0010-permissions.md)
      point 4; a program's the same), refused by the loader and by `decide()`: everything under `team.`, `tokens.`,
      `audit.`, `errors.`, `packages.`, `features.`, `maintenance.` and `programs.`; `settings.read`, `settings.update`,
      `private.read` and `accounts.roles`; the forms plugin's inbox actions (built 18 November 2026: they reach every visitor's submissions, and the AI has neither); and
      `media.delete`, `releases.read`, `releases.manage`, `rebuild.read`, `rebuild.trigger` and `build.report`. Of what
      MCP never reaches, only `media.upload` and `rebuild.request` are grantable, each with its own consent words.
    - No plugin grants to the `package` role, and a collection's access has no `plugin` key. Untrusted plugins have no `uses`.
15. **Consent words say all a grant allows**, in English and Dutch, under "Acts on its own, …": one per grantable core
    action, per collection verb with its collection (and whose, when shared), and one for its own actions. `media.update`
    also replaces and crops files; `content.read` reaches the site's entries and settings, data sources and what is
    scheduled to publish. A test pins every text in both languages.
16. **The plugin actor.** Work of a plugin that no team member started runs as the plugin's own actor.
    - **Its schedules and queued jobs** get it whatever the context factory gives. **Core's own work** acts as the system
      actor ([0010](0010-permissions.md) point 16), never as a plugin; a scheduled publish acts as who scheduled it. A
      system context made over a plugin's is no plugin's, so nothing about the system actor widens a plugin.
    - **Its public and account routes** run as the plugin; the account is no actor ([0009](0009-signing-in.md)). **Its
      webhooks** act as the plugin, not as the admin who switched it on.
    - **Session and token routes, and hooks a team member caused**, keep that team member's, token's or system's rights;
      a plugin's grants never add to them. **Another plugin's hook** acts as that plugin, with its own grants and name.
    - **Its data sources** run as whoever asked, and ask the SDK to act as the plugin when they need its grants; personal
      data sources, guards and lifecycle hooks get the caller's rights in a context made for the plugin, so its database
      handle and kv are its own. Its read models run as its reader,
      reading only ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
    - **Which plugin a context is for is core's record, not `ctx.plugin`**, which a plugin could set. Acting as a plugin
      fails for a context core did not make; settings are given for the recorded plugin only. MCP tools get no plugin context.
    - A plugin actor is nobody signed in: services for any signed-in team member refuse it. The SDK cannot make one.
17. **The audit log names a plugin by its role, never by a name**: no actor id, the name `package:<name>` and the plugin in
    a column of its own, set only for the `package` role; the audit screen shows "Plugin <name>" only from it. A person's name may not start with `package:` ([0010](0010-permissions.md)).
18. **A plugin's refusals are counted per plugin.** A refusal of a plugin acting as itself carries the plugin and is
    counted per plugin and hour; its message names the plugin and it concerns no account. The `package-refusals` alert
    names it at 10 within an hour, throttled, switchable and purged like every rule
    ([0018](0018-errors-alerts-and-security-testing.md)). The accounts' alert counts accounts only: anyone can make a
    public route try what its `uses` leave out.
19. **What this is not.** A trusted plugin can do anything the API's process can, make up an actor included. The
    declaration and `uses` make the honest path the easy one and show the admin what a plugin says it does; core's record
    of contexts keeps the SDK from taking a plugin's word for who it is, and is no wall. For untrusted plugins the gate
    enforces the declaration. Every call through `pluginFetch` is enforced; that a trusted plugin uses it is a convention.
20. **Schedules for untrusted plugins** (built 17 November 2026; experimental until a second plugin uses them,
    [0002](0002-what-belongs-in-core.md) point 12). They open one item of point 7's list, as that point allows.
    - 20.1. **The `schedule` capability opens to untrusted plugins**, within the limits below. A sandbox package declares
      its schedules (by interval, or cron with an optional time zone) and the capability; each is a consent line, so a
      new one, or one at another time, asks again. Trusted plugins keep [0013](0013-capabilities-shade-gives-plugins.md) point 14.
    - 20.2. **How a run happens.** The worker's scheduler, one run per due time on a Redis lease
      ([0013](0013-capabilities-shade-gives-plugins.md) point 12), calls the sandbox with no body and no actor; its calls go
      through the bridge as the plugin. A due time is skipped while the last run goes on or the plugin is off; turning
      uploads off stops no schedule. At each reload (5 seconds at most) the worker drops a plugin's schedules before its
      sandbox stops, calling off a run under way (no failure), and adds them once it runs.
    - 20.3. **Limits.** At most every 15 minutes, by interval or cron (a cron expression whose times can come closer,
      across midnight included, is refused at upload and at load; the spring clock change may bring one closer once a
      year). At most 5 per plugin, checked by the schema and again by the capability. One run at a time, sharing the
      plugin's process and heap cap; 10 seconds a run, then failed. Nothing beyond what the plugin already has.
    - 20.4. **What admins see.** Each schedule on the consent and the Plugins page; runs count on the plugin's health card,
      and a failed one is in the error log, as a trusted plugin's.
    - 20.5. **What building it took**: the field in the sandbox package format, the scheduler calling the sandbox, the
      consent lines and the tests below.
21. **More capabilities for untrusted plugins**, each with a reason.
    - 21.1. **`realtime` opens to untrusted plugins**, its updates only: an update says "ask again" to pages that may
      already read the route ([0014](0014-one-event-bus-and-realtime.md) point 11) and carries no data; such a route is
      never cached. A package still
      saying `live` is refused as unknown. Sockets stay trusted: their messages carry data.
    - 21.2. **`notify` opens for the instance's admins only**, now or at a set time, never another address, as emailing
      the admins already is. Each call checks its capability first and counts against the bridge's rate limit.
    - 21.3. **`files` stays trusted only**: a file can hold a person's data, found, exported and erased through a personal
      data part untrusted plugins lack ([0017](0017-privacy-and-the-european-market.md)), until they have one.
    - 21.4. **`webhooks` and `queue` stay trusted only**: both run work on the worker that outlives the request, which the
      sandbox's limits do not cover yet.

## Rejected alternatives
- **A catalogue built into every image.** A client could not own the code made for them, and nobody else could ship one.
- **Unsigned uploads that can do anything, as WordPress has.** Code nobody reviewed reaching the database and secrets.
- **A Postgres role and schema each, a Node permission-model process, admin screens in a sandboxed iframe.** Large;
  `workerd` is a stronger boundary for what untrusted plugins need, and trusted ones need core's services.
- **Trusted plugins out of the API's process** (14 November 2026). It would cost direct use of the database and
  services and in-process speed; signing or approving stays the defence (point 9).
- **cgroups or a container per untrusted plugin.** They need privileges a hosted container lacks; a process with a heap
  cap and a watchdog does without. A plugin needing a container names a program ([0006](0006-programs-and-shade-desk.md) point 2).
- **Running a server package's Node code untrusted.** It cannot be contained.
- **Trusting by the automated checks alone.** They read the code; they are no boundary.
- **Approving with the password alone.** A stolen or guessed password would make code trusted.
- **A vulnerability check calling an outside service.** The list ships with SHADE ([0001](0001-what-shade-is.md)).
- **A signature as a licence check, or through a registry.** Trust is a key the operator lists.
- **A SQLite file per untrusted plugin.** Data stays in Postgres ([0007](0007-postgres-and-redis.md)).
- **A marketplace now.** Third-party plugins at scale need a review step first.
- **Schedules as the system admin, routes with no actor.** Every right or none; replaced by the plugin actor.
- **A plugin role plugins grant to each other.** One plugin would grant every plugin.
- **A consent saying only that the plugin can do anything.** It hides what it does unattended and whom it reaches.
- **Capabilities in two or three lists.** Two consent screens, and nothing saying what each means per kind.
- **Granting `collections.forms.*` for leads.** It reached every submission; plugins hear the forms plugin's event.
- **Team members with the editor role connecting forms to plugins.** The per-form connection waits until after 0.1.0.
- **Counting a plugin's refusals for the accounts' alert.** Anyone could raise it through a public route.
- **Trusting `ctx.plugin`, or a `source` argument naming the plugin.** A plugin's code can set either.
- **Untrusted timed work on the next visitor's request** (point 20): unpredictable, slow for that visitor, never on a quiet site.
- **Untrusted processes** (point 20): a long loop is the opposite of the sandbox's short calls.
- **Untrusted schedules with no limit beyond the sandbox's** (point 20): many plugins every minute would keep the worker
  busy for code nobody trusts; 15 minutes covers caches and digests.
- **Building untrusted schedules before an untrusted plugin needs them** (point 20): [0002](0002-what-belongs-in-core.md) point 14.
- **`files` for untrusted plugins with a small quota** (point 21.3): nothing would find, export or erase a person's data in one.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An unsigned or tampered server package running as trusted | Only packages a trusted key signed install and load; a change after signing breaks the signature | `shade/test/modules/packages/packages/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/module-sdk/test/tools/package.test.ts`: "signs a package so an instance trusting the key accepts it, and refuses it once changed"; `shade/test/modules/packages/packages/server/signatures.test.ts`: "refuses a file changed after signing, and counts unknown keys and no signature as unsigned", "writes the same JSON whatever the order of the keys" |
| A plugin claiming trust in its manifest or package | Trust is worked out from the package and the instance's state only (`trustOf`); a `trust`, `trusted` or `approval` key is refused | `shade/test/kernel/modules/trust.test.ts`: "never reads trust from the manifest: trust, trusted and approval keys are refused", "does not run a server package that no trusted key signed and nobody approved"; `packages.test.ts`: "works trust out from the package and the trusted keys, and refuses a package that claims it (decision 0011)" |
| A signed sandbox package running as trusted | The package's format sets the ceiling: a sandbox package is untrusted whoever signed it | `trust.test.ts`: "keeps a sandbox package untrusted, even when a trusted key signed it" |
| A package whose key the operator removed still running | Every start checks packages again and leaves out what no longer checks out, saying why | `packages.test.ts`: "loads at start only what still checks out against the trusted keys", "says why it left a package out at start, on the Plugins screen too, and asks no restart for it" |
| A changed package keeping its approval | The approval is for one hash; another hash is untrusted until approved again; a new version waits while the approved one runs | `shade/test/kernel/modules/trust.test.ts`: "trusts an approved package only for its hash: one changed byte is untrusted again"; `shade/test/modules/packages/packages/server/approvals.test.ts`: "leaves a package changed after its approval out at the next start: one changed byte is another hash (decision 0011)", "keeps the approved version running until a new version is approved" |
| Approval with a stolen session, or unseen | Signing in again with the password and two-factor or a passkey, never the password alone; an admin with neither is refused; failures audited and limited; an alert to every admin | `shade/test/modules/packages/packages/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "limits signing in again to five attempts per team member in a quarter hour, each failure audited", "records the hash, the approver and the time, audits packages.approve and raises the plugins alert"; e2e `plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0011)" |
| A replayed sign-in: a ticket used twice, from another session, by another admin or for another package | The ticket is single use, five minutes, bound to the team member, the session and the hash | `shade/test/modules/packages/packages/server/approvals.test.ts`: "uses a ticket once, for one session and one package hash" |
| Someone other than an admin approving, or a plugin approving itself | `packages.manage` and a signed-in team member on every step; `packages.*` is never a plugin's | `shade/test/modules/packages/packages/server/approvals.test.ts`: "never lets a plugin's own actor approve, install or revoke (packages.* is never grantable)"; the access sweep (`apps/api/test/sweep/access-sweep.ts`, run by `apps/api/test/sweep/access.test.ts`): "answers every route as the table says, for every actor" |
| Approvals used where the operator never switched them on | `SHADE_PACKAGE_APPROVAL` is off by default and read only from the environment; off, no route exists and approved packages don't run | `apps/api/test/config.test.ts`: "reads SHADE_PACKAGE_APPROVAL as off by default"; `apps/api/test/sweep/access.test.ts`: "ignores approvals and mounts no approval routes while SHADE_PACKAGE_APPROVAL is off"; `shade/test/modules/packages/packages/server/approvals.test.ts`: "answers NOT_FOUND to every approval call while approvals are off", "ignores approvals while SHADE_PACKAGE_APPROVAL is off: an approved package is left out at start, saying so"; `trust.test.ts`: "ignores approvals while SHADE_PACKAGE_APPROVAL is off" |
| A revoked approval still running | Revoking switches the plugin off everywhere, keeps it off and leaves it out at the next start | `shade/test/modules/packages/packages/server/approvals.test.ts`: "leaves a revoked package out at the next start, with the reason" |
| A sandbox package or a package claiming trust getting approved | Only server packages are approved; a claim is refused as at install | `shade/test/modules/packages/packages/server/approvals.test.ts`: "never approves a sandbox package or one that claims trust: they stay what they are" |
| A plugin reading the instance's environment (database URL, `APP_SECRET`) | `shade-plugin build` refuses code that reads environment variables; secrets are sealed settings | `package.test.ts`: "refuses a plugin whose own code reads environment variables: its secrets are encrypted settings" |
| A plugin reading another's secrets, or secrets sent back to the browser | Sealed, sent once, never returned; read only by their own plugin | `shade/test/modules/packages/packages/server/modules.test.ts`: "keeps secrets encrypted and never sends them back" |
| A package unpacked outside its folder | Paths are checked before unpacking | `shade/test/modules/packages/packages/shared/packages.test.ts`: "refuses a path that would leave the plugin folder when unpacked, and a package without plugin.mjs" |
| An untrusted plugin reaching data, the environment or hosts it was not given | No environment, the gate, calls checked against what was approved, https to its own hosts only | `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https", "passes only what workerd needs to start, never the API's secrets"; `shade/test/modules/packages/packages/server/untrusted.test.ts`: "lets the plugin call only what it was given" |
| An untrusted plugin calling the local network | Hosts are public names, never IP addresses or local names | `shade/test/modules/packages/packages/server/untrusted.test.ts`: "refuses hosts that are IP addresses or names of the local network" |
| An untrusted plugin reaching the local network through a declared name: a DNS answer pointing inside, DNS rebinding, or a redirect | The egress resolves the name once, refuses any internal address, connects to the address it checked and follows redirects itself, each hop checked; refusals counted for the plugin | `apps/api/test/sandbox/bridge.test.ts`: "refuses a declared host whose DNS answer points inside, in IPv4 or IPv6, mapped forms included", "follows redirects itself, checking every hop: an internal or undeclared host, or http, is refused", "refuses an undeclared host, http and other ports, counted for the plugin"; `shade/test/kernel/outbound.test.ts`: "resolves once and connects to the address it checked, so DNS rebinding cannot swap it" |
| An untrusted plugin's call holding the API up, or filling its memory | 10 seconds for the whole call, redirects included; at most 5 MB of answer, after decompression | `bridge.test.ts`: "refuses an answer over 5 MB and gives up after 10 seconds", "follows at most five redirects, and refuses the sixth" |
| Trusted code calling out past `pluginFetch` | Not stopped (point 9): the build warns its author (an error under `--release`, for the official catalogue), the approval checks show it | `shade/module-sdk/test/tools/package.test.ts`: "warns when a plugin's own code calls out past pluginFetch: the global fetch or node's network modules (point 13), and refuses it in a release build"; `shade/test/modules/packages/packages/server/approval-checks.test.ts`: "flags calls of the global fetch and node network modules, past pluginFetch (point 13), not a method named fetch" |
| Another process on the server calling an untrusted plugin | Its port answers only SHADE | `host.test.ts`: "answers only SHADE: another process on the server gets 403 from the plugin's port" |
| An untrusted plugin using the server's CPU or memory | A process each, a heap cap, a watchdog that stops it and switches it off | `host.test.ts`: "runs each plugin in its own process, and the watchdog stops one that uses too much CPU (decision 0011)", "caps the V8 heap of each plugin process", "averages CPU over the window and checks resident memory at once"; `untrusted.test.ts`: "is switched off with the reason when the sandbox stops it, and switching it on clears that (decision 0011)" |
| Uploads without the admin allowing them, or an update quietly asking for more | The switch is off by default; an update asking more asks again | `untrusted.test.ts`: "refuses uploads until an admin allows them", "installs after the typed consent, switched off, in the catalog", "asks again when an update asks for more, and keeps the switch and settings"; e2e `plugins-untrusted.spec.ts`: "uploads a plugin, consents, runs it in the sandbox and removes it" |
| A signed sandbox package's update losing its signature unseen | It counts as unsigned and is warned about | `untrusted.test.ts`: "installs a plugin signed with a trusted key while uploads are off, and warns when an update loses it (decision 0011)"; e2e `plugins-untrusted.spec.ts`: "installs a plugin signed with a trusted key while uploads are off" |
| Untrusted code reaching visitors or the admin | What it contributes is plain JSON, checked by the loader and the receiver; admin pages from fields; no Vue parts | `shade/test/kernel/modules/contributions.test.ts`: "checks a manifest's contributions on their own: plain JSON under plugin names and keys, within the size limit"; `shade/test/modules/packages/packages/server/contributions.test.ts`: "hands the receiver what trusted and untrusted plugins that are on give it, and leaves out what doesn't fit"; `shade/test/modules/packages/packages/server/admin-parts.test.ts`: "leaves admin parts to plugins with full access: an uploaded plugin may not have them" |
| An untrusted plugin asking for account routes, `uses`, form submissions, `requires` or `shares`, or account roles | Not parts it may have; refused at load | `shade/test/kernel/modules/loader.test.ts`: "refuses account routes in an uploaded plugin: they keep public and session routes (decision 0009)", "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0013)", "leaves requires and shares to plugins with full access: an uploaded plugin may not declare them", "refuses every part an uploaded plugin may not have, not only the ones listed once"; `shade/test/modules/accounts/accounts/server/manifest.test.ts`: "is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)" |
| An untrusted plugin taking a trusted plugin's name | Refused | `untrusted.test.ts`: "refuses the name of a built-in plugin" |
| A plugin's name inside core | The installed-module names rule | `test/scripts/installed-module-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A switched-off plugin's schedules still running | Schedules of a plugin that is off wait | `shade/test/kernel/schedules/scheduler.test.ts`: "skips schedules of plugins that are off" |
| Someone other than an admin installing, switching or removing plugins | `packages.manage`, admins only, no custom role, never a plugin | `plugins.test.ts`: "leaves plugin management to admins" |
| One failing plugin leaving others half-registered | Loading is all or nothing per plugin, and keeps those loaded before | `loader.test.ts`: "is all-or-nothing: a failing plugin leaves nothing registered", "keeps the plugins loaded before when registering fails halfway" |
| A catalogue package installing without its checks or consent | The step fetches each file as the operator put it there and sends it through the upload's routes: the same check, consent and trust; only a name the folder lists is read, never a path from the request | `shade/test/modules/packages/packages/server/catalogue.test.ts`: "lists each package with the path a manual upload of it takes", "gives a package’s file exactly as it is, and only one the folder lists"; e2e `plugin-setup.spec.ts`: "a new instance asks what the site is for, preselects plugins and installs each through its install screen" |
| A package gaining account identity, accounts' data or new routes without the admin knowing | The consent lists the signed declaration; installing needs consent to all that is new | `shade/test/modules/packages/packages/server/packages.test.ts`: "installs only with consent to what it can do, and asks again when an update can do more (decision 0011)", "takes effect after a restart: listed as waiting until this process runs that version"; e2e `plugins-packages.spec.ts`: "a package installed with full access runs on the instance, and an update waits for a restart" |
| A package whose declaration hides what its code does | The signature covers the declaration; the build refuses a manifest that needs more; at start a manifest that does more is left out; a package without a signed declaration is refused | `shade/module-sdk/test/tools/package.test.ts`: "writes what the plugin can do beyond the admin into the package, covered by its signature (decision 0011)", "refuses a manifest whose parts need a capability it does not declare, naming it (decision 0011)"; `apps/api/test/installed/module-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, so the API refuses to load it"; `shade/test/modules/packages/packages/shared/packages.test.ts`: "needs what `shade-plugin build` always writes: its capabilities, uses and admin places" |
| A declaration with a kind this SHADE cannot show | The schema is strict | `packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/test/kernel/modules/capabilities.test.ts`: "refuses a capability or parameter this SHADE does not know" |
| An untrusted plugin taking a capability allowed only for trusted plugins | "Allowed for" checked at load and install | `capabilities.test.ts`: "refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin", "refuses process, queue, files, webhooks, accounts and rebuild in a sandbox package, and allows schedule, realtime and notify (points 20 and 21)", "refuses account or token routes in http for an untrusted plugin, and keeps public and session routes", "lets an untrusted plugin read content and email the instance's admins, and nothing more of either"; `shade/test/modules/packages/packages/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working"; `shade/test/kernel/modules/loader.test.ts`: "refuses every part an uploaded plugin may not have, not only the ones listed once", "refuses processes in an untrusted plugin, as a part and as a capability (decision 0013 point 12)" |
| A trusted plugin calling a host it did not declare through the SDK | `pluginFetch` refuses undeclared hosts, plain http and other ports, checks every redirect, and counts each refusal for the plugin | `shade/test/modules/packages/packages/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "follows a redirect only to what it may call, checking every hop", "refuses a plugin without the network capability, or with it switched off, counted; and any context core did not make for a plugin" |
| A trusted plugin's call reaching the server's own network (cloud metadata, the database, Redis), by an address, a DNS answer or DNS rebinding | Every address a host resolves to must be public, in IPv4 and IPv6, mapped, decimal and octal forms included; the connection goes to the address checked | `network.test.ts`: "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside"; `shade/test/kernel/outbound.test.ts`: "refuses internal addresses written as IPv4, IPv6, mapped, decimal, octal and hexadecimal", "refuses a host whose DNS answer points inside, even when another of its addresses is public", "resolves once and connects to the address it checked, so DNS rebinding cannot swap it", "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included" |
| A setting turned into a way out | Only the origin of a `fromSettings` setting's current value, read at every call; an internal address only for the site runner's `/rebuild` when the plugin asks, never after a redirect | `network.test.ts`: "allows a setting's host at call time, as the admin changes it", "lets only the site runner's /rebuild from a setting be internal, when asked" |
| A plugin flooding a host with calls (a loop, or a bug), or using SHADE's address to attack a third party | Every plugin's calls count per host in a fixed minute; over the limit the call is refused at once and never sent, whether the plugin is trusted (`pluginFetch`) or untrusted (`/egress`); a plugin may declare fewer and an admin may set fewer, never more than the default | `shade/test/kernel/outbound-limit.test.ts`: "are refused at once over the limit, with when to try again, and never sent", "count per plugin and per host: another host and another plugin have their own"; `network.test.ts`: "refuses a call at once over the plugin's limit, never sends it, and counts no refusal (point 13)"; `apps/api/test/sandbox/bridge.test.ts`: "answers 429 with when to try again once the plugin is over its limit for a host, and sends nothing more (point 13)" |
| A plugin getting past its limit by changing the host's spelling or its path, or an admin or plugin raising it | The counter is per host with its port, never the path or query; the lowest of the default, the declaration and the admin's holds, and the schema refuses above the default | `outbound-limit.test.ts`: "a host with another port is another host, and the path and query make no difference", "is the lowest of the default, what a plugin declared and what an admin set, never above the default"; `network.test.ts`: "lets an admin lower a limit, never raise it, and reads it at the next call; it shows on the page with the use" |
| A throttled plugin tripping the host's breaker, or a flood of throttled calls starving other plugins | The limit is checked before the breaker, which never sees a throttled call; each plugin has its own counters | `outbound-limit.test.ts`: "never count as failures for the breaker: it stays closed however often a plugin is throttled" |
| An optional capability the admin left off used anyway | SHADE refuses what it gives while it is off, counted for the plugin | `shade/test/modules/packages/packages/server/capabilities.test.ts`: "refuses what a skipped capability gives, with the reason, counted for the plugin", "switches an optional capability on without asking again when nothing widens" |
| An untrusted plugin calling what it was not given | Every bridge call checked against what the admin approved | `shade/test/modules/packages/packages/server/untrusted.test.ts`: "lets the plugin call only what it was given", "refuses realtime and notify calls to an untrusted plugin without the capabilities"; `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin writing to someone other than the admins (point 21.2) | The bridge's only notify calls address the active admins | `untrusted.test.ts`: "gives an untrusted plugin live updates of its routes, and notifications to the admins only (decision 0028)" |
| An untrusted plugin's realtime update carrying data (point 21.1) | An update says only "changed"; the page asks the route again, which checks as always | same test; `apps/api/test/http/realtime.test.ts`: "streams a route that answers a whole Response, as an untrusted plugin's do, and passes the Response on otherwise (decision 0028)" |
| A runaway schedule of an untrusted plugin: running more often or longer than allowed (point 20) | 15 minutes at least, by interval or cron, 5 schedules, checked at upload and at load; one run at a time; 10 seconds a run, then a failed run; the sandbox's heap cap and CPU watchdog as for any call | `shade/test/modules/packages/packages/server/untrusted.test.ts`: "takes at most 5, by interval or cron, none more often than every 15 minutes, each name once", "refuses a cron expression that can run more often than every 15 minutes, or that SHADE cannot read", "runs as a call into its sandbox, never a stored package that runs too often", "refuses more than 5 schedules at the loader too, the second wall (point 20)"; `shade/test/kernel/schedules/cron.test.ts`: "finds the shortest time between two runs, across hours and midnight"; `apps/api/test/sandbox/host.test.ts`: "runs a schedule as the plugin itself: done when it answers 2xx, failed otherwise, and called off by the worker (point 20)"; `shade/test/kernel/schedules/scheduler.test.ts`: "skips a tick while the previous run goes on" |
| An untrusted plugin's schedule used to evade its egress rules or limits: reaching what the plugin may not (point 20) | It runs in the sandbox, as the plugin itself, through the bridge's checks: only its kv, declared hosts over the egress, published content and the admins' email, with the bridge's rate limit per plugin; no actor, so no team member's rights | `apps/api/test/flows/sandbox-schedules.test.ts`: "asks the admin for its schedules, runs them in the sandbox as itself, records the failed one, and stops when switched off or removed" (its report emails the admins without the capability: refused); `host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin's schedule outliving its switch-off or its removal (point 20) | Due times skipped while it is off; at the next reload of the untrusted plugins its schedules leave the worker's scheduler, a run under way called off, before its sandbox stops | `sandbox-schedules.test.ts` (same test); `scheduler.test.ts`: "removes a schedule while it runs: no new due time, its run in progress called off and rolled back, no error (point 20)", "removes a cron schedule while its timer waits for the time zone, setting no new timer", "skips schedules of plugins that are off"; `apps/api/test/bootstrap/untrusted.test.ts`: "tells its listeners once the switches are read, before the sandbox syncs, and again after" |
| An untrusted plugin's schedule failing unseen (point 20) | A failed or over-time run counts on its health card and in the error log, as a trusted plugin's | `sandbox-schedules.test.ts` (same test) |
| An untrusted plugin's new schedule added without the admin knowing (point 20) | Each schedule is a consent line of the `schedule` capability, which the package must declare; a new one, or one at another time, asks again | `untrusted.test.ts`: "shows its schedules on the consent, asks again for a new or changed one, and runs each in its sandbox (point 20)", "skips a run while its optional schedule capability is off (decision 0011)" |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit ([0009](0009-signing-in.md)), and the plugin may only do what it declared and the admin agreed to | `apps/api/test/http/controllers/modules.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A plugin's schedule or public route doing more with core's content than agreed | `can` gives a plugin actor exactly its `uses` | `loader.test.ts`: "gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared"; `shade/module-sdk/test/server.content.test.ts`: "refuses a plugin’s actor without the grant and allows it with the grant"; `plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A schedule keeping an admin's rights | The `Scheduler` replaces the factory's actor | `shade/test/kernel/schedules/scheduler.test.ts`: "hands a plugin's schedule its own actor whatever the context factory gives, and core's schedules the factory's (decision 0011)"; `plugins.actor.test.ts`: "runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list" |
| A public or account route running as nobody or as an admin | The dispatcher sets the plugin's actor | `plugins.actor.test.ts`: "runs a public route as the plugin’s own actor, not as nobody and not as an admin", "runs a user route as the plugin’s actor too; the user is still no actor" |
| A provider's webhook running as nobody, or as the admin who switched the plugin on | `asPlugin` on public routes; durable events as the hearing plugin's own actor | `shade/test/kernel/modules/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it"; shade-plugin-payments `test/server/service.test.ts`: "follows Mollie on webhooks, and states each change once as an event" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only the recorded plugin's actor | `server.content.test.ts`: "lets a data source read with the plugin’s own grants through actAsPlugin, and with nothing more" |
| A plugin's code naming another plugin in a context of its own making, to use its grants or read its settings | Core records the contexts it makes (`pluginOfContext`) | `server.content.test.ts`: "never lets a plugin’s code pick the plugin actAsPlugin acts as"; `shade/test/modules/packages/packages/server/modules.test.ts`: "keeps secrets encrypted and never sends them back" (the spread, the missing name and the bare `{ db, vault }`) |
| Plugin B's hook using plugin A's grants, audited as A | `forPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin when a plugin acting as itself caused it, else as the caller (decision 0011)"; `server.content.test.ts`: "runs another plugin’s hook as that plugin, with its own uses and its own name in the audit log" |
| A plugin lifting a team member above their rights in a session route or hook | Those keep the team member's actor | `server.content.test.ts`: "keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them" |
| A manifest asking for admins' actions, private collections, or the rest of MCP's forbidden list | Refused at load; `can` refuses them whatever was set | `loader.test.ts`: "can never grant what stays with admins: accounts, roles, tokens, settings, plugins, the logs, private collections, the rest of MCP’s forbidden list"; `shade/test/kernel/permissions.test.ts`: "hold exactly what their plugin was granted, and never what stays with admins" |
| A grant of another plugin's action or unshared collection, an undeclared own action, or an unknown action | Refused at load; the load is undone | `loader.test.ts`: "refuses another plugin’s actions, undeclared own actions, repeats and what is not a list", "grants core’s collections and the plugin’s own, never another plugin’s", "refuses an action SHADE does not know at load, and keeps the plugins loaded before", "grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required" |
| One plugin granting every plugin | The loader and `registerActions` refuse grants to the plugin role | `loader.test.ts`: "refuses default grants to the plugin role: no plugin grants every plugin"; `permissions.test.ts`: "are never given actions through a plugin's or a collection's default grants" |
| A plugin uploading media, publishing and deleting entries, or rebuilding the site without the admin knowing | Only with the grant in its signed `uses`, each worded on the consent; audited as `package:<name>` | `server.content.test.ts`: "uploads media as the plugin itself only with media.upload, and reads the library only with media.read", "publishes and deletes pages as the plugin itself only when its uses list them"; `shade/test/modules/delivery/content-delivery/server/rebuild.test.ts`: "needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/modules/packages/packages/server/packages.uses-words.test.ts`: "words uploading media, and publishing and deleting any collection’s entries, plainly" |
| A consent that says less than a grant allows | Each grant's words say what it reaches | `uses-words.test.ts`: "says all a grant allows: media.update replaces and crops files, content.read reaches data sources and schedules", "words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch" |
| An update quietly gaining grants or account roles | Each is in the signed list; the consent marks what is new and asks again | `packages.test.ts`: "asks again when an update's own actor may do more (decision 0011)", "asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0009)"; `shade/test/modules/accounts/accounts/server/manifest.test.ts`: "lists the roles on the consent, one line per scope, ability and canGive, so an update that widens them asks again" |
| Code doing more with grants than its signed list | Left out at start | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more than its signed list (decision 0011)" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on and the shared collections it uses | `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0012)"; e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins and the shared collections it uses, and it is left out at start while the other is missing (decision 0012)" |
| An update quietly adding places in the admin, or code showing in more places than listed | Listed for information, signed, checked at start | `packages.test.ts`: "lists where an update shows in the admin for information, and asks nothing again for it (decision 0012)", "lists where it shows in the admin, and finds the places its signed list leaves out (decision 0012)"; `plugin-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0012)"; `shade/test/modules/packages/packages/server/admin-parts.test.ts`: "asks no new consent: its parts run in the admin with the editor’s own rights, so they are listed for information only" |
| A person passing their work off as a plugin's, or an account given the plugin role | `actor_module` from the role; `TeamMemberName` refuses `package:`; `TeamRole` refuses `package` | `shade/test/modules/team/team/server/team.test.ts`: "never lets a person pass as a plugin: no "package:" names, and the audit log marks a plugin by its role (decision 0011)"; `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0010)" |
| A plugin actor getting into services meant for any signed-in team member | `assertSignedIn` refuses the plugin role | `team.test.ts`: "refuses a plugin acting as itself where any signed-in teamMember may go (decision 0011)"; `shade/test/modules/delivery/content-delivery/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin has no review queue) |
| Anyone raising the accounts' alert through a public route | A plugin's refusals are counted per plugin | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0011)" |
| A broken or pushed plugin refused unseen | The `package-refusals` rule | `shade/test/modules/errors/errors/server/alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0011)", "counts a plugin’s refusal reported from its job or hook for that plugin", "skips the plugin refusal rule when an admin switched it off" |
| Writes that cannot be traced to a plugin | Core's services audit them with `package:<name>` and `actor_module` | `server.content.test.ts`: "audits every write with the plugin’s name, through core’s own validation" |
| An untrusted plugin asking for grants | Not parts it may have | `loader.test.ts`: "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)" |

Not covered: trusted code that sets out to get around SHADE's checks (point 9).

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
