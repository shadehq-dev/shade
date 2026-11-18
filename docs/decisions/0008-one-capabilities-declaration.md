# 0008 — One capabilities declaration, what untrusted plugins get, and plugins act as themselves

**Status: Accepted** (21 October 2026). Built. Consolidates what a plugin declares it can do, how an admin agrees to it, and who a plugin
is when it acts: old record 0055 (plugins act as themselves), with old 0053 point 5 (the signed abilities and the
consent), old 0034's capabilities and consent, old 0040 section 3, old 0056 point 7 (`adminPlaces`), old 0057 point 7
(`sharedCollections`), old 0070 point 1, old 0059 point 5 (`requestRebuild` needs `deploy.request`), old 0044 point 2
(the consent says full access) and old 0031 point 2 (permissions in the manifest, approved like a phone app's). On 13
November 2026 it took in 0023 (point 11) and 0028 (point 12), which were records of their own.

## Context
A plugin's consent screen is where an admin learns what a plugin will do on their instance. Until 20 October 2026 SHADE
said it in three lists, each grown in its own step:
- **The sandbox's capabilities**: `content:read`, `email:send` and `network:request` with `network.hosts`, chosen from a
  fixed list in the plugin file; its blocks and admin pages listed from the file itself.
- **The signed abilities** of a package, written by `shade-plugin build` from the manifest and covered by the
  signature: `visitorRoutes`, `visitorGroups`, `visitorTables`, `personalData`, `formSubmissions`, `publicRoutes`,
  `readRoutes`, `rebuilds`, `outsideSources`, `jobs`, `uses`, `sharedCollections` and `sharedVisitorGroups`; and beside
  them `adminPlaces`, listed for information.
- **`uses`**: the core actions a plugin's own actor may perform.

Two kinds of plugin, three lists, and a consent screen built from whichever applied. Dimitri chose (20 October 2026) one
declaration for both kinds of plugin ([0007](0007-trusted-and-untrusted-plugins.md)), from which the consent screen and
the Plugins page are generated. `uses` stays, for core's actions. On 21 October 2026 he settled the capabilities'
names (point 1), and that the manifest's `services` key goes: a plugin that needs email, payments or user accounts says
so as a capability.

Names in this record follow the glossary (shade-docs `content/1.start/3.glossary.md`): the capabilities of point 1
(was the abilities kinds and the sandbox's capabilities); `content.read` (was `site.read`); `rebuild.request`,
`rebuild.read`, `rebuild.trigger` and `build.report` (was `deploy.request`, `deploy.read`, `deploy.trigger` and
`deploy.report`); user routes and user roles (was visitor routes and visitor groups); a plugin's schedules (was its
jobs); team members (was editors); manifest parts (was slots); untrusted and trusted plugins (was uploaded and signed).
[0004](0004-the-code-and-the-api.md) point 18 lists the pull requests that renamed the code.

Before the plugin actor, a plugin's background jobs (now its schedules) ran as the system actor with the **admin** role
(`apps/api/src/bootstrap/runtime.ts`), and its public and visitor routes with no actor at all, so permission-checked
services refused them and plugins avoided core's services or made up an actor. Neither was a decision, only how it was
built. The plugin actor below replaced both.

The review of 20 October 2026 found two things the old records never said, recorded here: old 0059 made `deploy.request`
(now `rebuild.request`) grantable to plugins (then a list, `PLUGIN_GRANTABLE_MCP_FORBIDDEN`; since 16 November 2026
the classes of the two actions, `never-ai` without `never-plugin`, [0050](0050-one-permission-model.md) point 4), and the grants to publish and delete the site's pages (`collections.pages.publish`,
`collections.pages.delete`) went with the pages: they are now the website plugin's own collection actions, which only it
can hold. The theme and redirect actions likewise became the website plugin's own
([0013](0013-website-editing-is-an-official-plugin.md)).

Decided with Dimitri on 18 October 2026 (old 0055), first built the safer way and then opened: `media.upload` (and then
the pages' publish and delete) became grantable to plugins, each with plain consent words; `collections.forms.*` stays
never grantable, and plugins get form submissions through forms an admin connects; connecting forms to plugins is for
admins only, which can be relaxed later.

**Untrusted plugins.** An untrusted plugin ([0007](0007-trusted-and-untrusted-plugins.md)) runs in the `workerd` sandbox
and reaches SHADE only through the bridge. It runs only when something calls it: a visitor on one of its public routes, a
hook it hears (a scheduled publish reaches it on the worker container role too), or SHADE's own health check
(`GET /__shade/health`, [0010](0010-services-shade-gives-plugins.md) point 23). Some plugins an agency would happily run
untrusted need timed work: refreshing a cache of an outside service's data every hour, sending the admins a weekly
digest, tidying their own kv. Without schedules they must be trusted, or wait for a visitor to wake them. Timed work is
a new kind of power for code SHADE does not trust: it runs with nobody's request behind it, so its cost and its outside
calls are SHADE's to bound, not a visitor's to cause (point 11). Of the capabilities built on 31 October 2026, `live`,
`notify`, `files`, `webhooks` and `queue` were first for trusted plugins only, by default rather than by a reason given
for each; the refinement review of 4 November 2026 ([0010](0010-services-shade-gives-plugins.md) point 5) asked for the
reasons (point 12).

## Decision
1. **One `capabilities` declaration in the manifest** (and in a sandbox package) replaces the sandbox's three
   capabilities and the signed abilities kinds. Each entry names a capability, says whether it is **required** or
   **optional**, and gives its **parameters**. SHADE fixes for each capability, in one property of its definition
   (`untrusted`), what an untrusted plugin may have of it: nothing (trusted plugins only), all of it, all of it and a
   trusted plugin nothing (`'only'`), or all of it within limits on its parameters and lines (no user routes, no
   wildcard hosts, no sockets); a declaration asking for what its kind may not have is refused at load and at install.
   The same property decides which manifest parts an untrusted plugin may have
   ([0007](0007-trusted-and-untrusted-plugins.md) point 7; 16 November 2026, batch B4a of
   [0049](0049-what-belongs-in-core.md)), so trust is no second path through the manifest. The schema is strict: a capability or parameter this SHADE doesn't know is refused, never ignored, so
   nothing goes unshown.

   The capabilities, with the names Dimitri settled on 21 October 2026 and those added since:

   | Capability | What it lets the plugin do | Allowed for | Parameters | Was |
   | --- | --- | --- | --- | --- |
   | `http` | routes anyone can call; routes for users too, with `users` | both (untrusted: public and session routes only) | each route, its auth and its rate limit, and a public `GET` route's cache (`cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, in its line: `GET /card.svg (public, cached 300 s, stale 60 s)`) | `publicRoutes` |
   | `schedule` | timed work, by interval or cron expression ([0010](0010-services-shade-gives-plugins.md) points 14 and 17) | trusted (untrusted: to be built, point 11) | each schedule; its interval, or a cron expression with its time zone (the site's when none is given) | `jobs` |
   | `kv` | its own key-value storage with atomic counters, in Postgres; keys for one user, found, exported and erased with their account ([0010](0010-services-shade-gives-plugins.md) point 18) | both (untrusted: nothing about a person) | `maxKeys` (default 10 000, at most 100 000), `maxValueBytes` (default 256 KB, at most 1 MB), and what it keeps (`data`) | untrusted plugins' kv, the bridge's `kv.*` (was `storage.*`) |
   | `cache` | its own cache of values it can rebuild, in Redis, cleared when the content they depend on changes ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3) | trusted (untrusted keep kv with `ttlMs`) | `maxKeys` (default 1000, at most 10 000), `maxValueBytes` (default 64 KB, at most 1 MB) | — |
   | `queue` | a job queue with retries and dead letters, for its `jobs` ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8) | trusted | each queue's `retries`, `backoffMs`, `concurrency` and `timeoutMs`; `data` | — |
   | `process` | long-running work on the worker container role, each in a worker thread (manifest part `processes`, [0010](0010-services-shade-gives-plugins.md) point 16); the worker runs what the signed declaration says | trusted | each process's mode (`singleton` or `per-instance`), `memoryMb` (default 64) and `maxRestarts` (default 10) | `services` (supervised services) |
   | `network` | call these hosts over https (point 3); with `streams`, keep long-lived connections out of a process: WebSockets (`wss://`) and https streams ([0010](0010-services-shade-gives-plugins.md) point 28; was the `connections` capability, [0049](0049-what-belongs-in-core.md) point 9.5) | both; `streams` trusted only | the host names (`*.example.com` for trusted plugins only); `fromSettings`, settings whose address it may call (trusted only); `streams`, the hosts with their protocol (`wss://feed.example.com`, `https://*.example.com`), each a `stream …` line, worded apart on the consent | `network:request` and `network.hosts` (untrusted) |
   | `files` | private file storage, in Postgres ([0010](0010-services-shade-gives-plugins.md) point 21) | trusted (point 12.3) | `maxBytes`, `data` (what it keeps, its retention) | — |
   | `webhooks` | outgoing signed webhooks with a delivery log ([0010](0010-services-shade-gives-plugins.md) point 20) | trusted (point 12.4) | the events it sends | — |
   | `events` | hear other plugins' events, through `on` ([0010](0010-services-shade-gives-plugins.md) point 27) | trusted | the events it hears (`hears commerce.order.paid`) | — |
   | `realtime` (was `live`, [0049](0049-what-belongs-in-core.md) point 9.1) | two channels, worded apart on the consent since they are trusted differently: updates to browsers (server-sent events, [0010](0010-services-shade-gives-plugins.md) point 24) and a trusted plugin's two-way connections with visitors (the manifest part `realtime: { sockets }`, [0011](0011-visitors-routes-and-groups.md) point 21) | both (untrusted: updates of its public `GET` routes, no sockets; point 12.1) | the routes with `realtime` (`GET /order-status`), each socket (`socket /rooms/:room (user)`) | — |
   | `notify` | notifications, at once or at a set time ([0010](0010-services-shade-gives-plugins.md) point 25) | both (untrusted: to the instance's admins only; point 12.2) | channels (`email`) | — |
   | `email` | send email through the email provider; addresses that bounced or complained are held back ([0010](0010-services-shade-gives-plugins.md) points 7 and 29) | both (untrusted: to the instance's admins only) | — | `email:send` (untrusted); the manifest's `services: ['email']` |
   | `calendars` | its own calendars with opening hours, and bookings in them ([0010](0010-services-shade-gives-plugins.md) point 8) | trusted | — | a `source` argument naming the calendars |
   | `programs` (was `services`) | call the client's programs through the host with `callProgram`, by name ([0002](0002-an-instance-anywhere-docker-runs.md) point 14) | trusted | the names (`{ names: ['price-model'] }`), each a line | — |
   | `users` | user roles and their abilities ([0011](0011-visitors-routes-and-groups.md)), routes for users knowing who they are, tables referring to user accounts, a profile table, roles plugins requiring it may check | trusted | roles, scopes, abilities (`can`), `canGive`, each user route with the ability it needs, the tables, the profile table, the shared roles | `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`; `services: ['visitor-accounts']` |
   | `content` | read published content and plugins' read models; for a trusted plugin also serve read models under `/api/v1/content/<plugin>` and keys of the site data | both (untrusted: reading only) | paths, keys | `content:read` (untrusted), `readRoutes` |
   | `rebuild` | take part in every rebuild of the frontends | trusted | — | `rebuilds` |
   | `forms` | receive the submissions of forms an admin connects (point 9) | trusted | — | `formSubmissions` |

   Payments, calendars, kv, files and notify take the plugin from the context SHADE gave its code
   (`pluginOfContext`, point 6), never from an argument a plugin could set to another plugin's name. A call to a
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
   `health` check needs no declaration ([0010](0010-services-shade-gives-plugins.md) point 23).

   **The manifest's `services` key goes away.** Needing email or user accounts is a capability (`email`,
   `users`; payments were one until the payments plugin took them over on 18 November 2026), and capability settings replace the "foundation services": a plugin is switched on only once
   the capabilities it needs are set up, and a capability cannot be switched off while a plugin that is on needs it (the
   provider registry, [0010](0010-services-shade-gives-plugins.md)). What SHADE gives behind each capability is in
   [0010](0010-services-shade-gives-plugins.md), client services in [0002](0002-an-instance-anywhere-docker-runs.md)
   point 14. A plugin that needs a container next to SHADE names the program it requires in `programs`; there is no
   side container capability ([0049](0049-what-belongs-in-core.md) point 9.4).
   The declaration is the core part `capabilities`, with its types, registry and checks in
   `shade/kernel/plugins/capabilities/`; each feature registers the definitions of the capabilities it gives
   (`registerCapability`), and `features/plugin-manager/server/capability-definitions.ts` those without a provider of
   their own. A capability whose definition says it is not available on this instance is refused when required and
   skipped when optional, as "not offered yet"; a name SHADE does not know is refused. A package carries its signed
   declaration, `uses` and `adminPlaces`; one without them (built before the declaration, with signed `abilities`) is
   refused.
2. **How the declaration is agreed to.**
   - `shade-plugin build` checks the manifest against the declaration and writes it into the package, where the
     signature or the approval hash covers it ([0007](0007-trusted-and-untrusted-plugins.md)).
   - The install consent and the Plugins page are generated from it, in English and Dutch, each capability in plain
     words with its parameters. For a trusted plugin the consent also says plainly that it can do anything the
     API's process can: read and change everything.
   - **One install screen** (16 November 2026, batch B4b of [0049](0049-what-belongs-in-core.md) point 7): a server
     package signed by a trusted key, one an admin approves and a sandbox package are agreed to on the same screen, in
     the same order: the plugin and who vouches for it (the key that signed it, the approving admin, or nobody), what
     trusting it means, its capabilities with what an update newly asks for marked and a switch for each optional one,
     what its own actor may do, what it builds on and where it shows in the admin. Where the plugin becomes trusted (a
     signed server package, an approval) the admin confirms by typing its name; a sandbox package, which stays in the
     sandbox, with a checkbox (Dimitri, 17 November 2026). An approval adds its checks and signing in again
     ([0007](0007-trusted-and-untrusted-plugins.md) point 6) to that screen.
   - Installing sends what the admin agreed to; installing refuses unless that covers every capability the installed
     version did not have (all of them on a new install). The installed version is read inside the install's
     transaction, under a lock. Each feature part of the manifest lists its own part of the declaration
     (`ManifestPart.capabilityLines`, `shade/kernel/plugins/manifest-parts.ts`), so the list grows with the feature
     parts, not in one place. The actions its own actor may perform (`uses`, point 4) are signed beside the declaration
     and asked again the same way.
   - **An update that asks for more asks again**: a new capability, a new host, route, role, ability or table, a wider
     parameter, or an optional capability made required. Taking something away asks nothing. Entries that are for
     information (`adminPlaces`) are listed, new ones marked, and ask nothing: they give the plugin no data access it
     did not have.
   - **Optional capabilities**: the admin may leave one off at install and switch it on later from the Plugins page
     (`plugin_capabilities`, audited `plugins.capability`); the plugin works without it, and SHADE refuses what it
     gives while it is off (`requireCapability` for trusted plugins' providers, `needCapability` on the sandbox's
     bridge; FORBIDDEN, counted for the plugin, point 8).
   - **At start, the API leaves out a package whose manifest does more than its declaration** (`unlistedCapabilities`,
     `unlistedAdminPlaces`): the admin agreed to the list, not to the code. One bad package never stops the instance. A
     package built before a kind existed lists nothing of it, and loads while its manifest declares none.
3. **Every plugin declares its outbound hosts.** For untrusted plugins the gate enforces them (only these hosts, over
   https, never IP addresses or local names). For trusted plugins the SDK's `fetch`, `pluginFetch(ctx, url, init)`,
   calls only the `network` capability's hosts over https on the default port, or the origin of a `fromSettings`
   setting's current value read at every call, with 10 seconds and 5 MB; a refusal is FORBIDDEN in the capability
   refusal's words and counted for the plugin. Both refuse any address inside the server's network, checked on every
   redirect and pinned for the connection (to each checked address in turn while one cannot be reached, so a host
   listing an IPv6 address first works on a server without IPv6); code that reaches past the SDK is not stopped (point
   10). A plugin calls its build hook through `pluginFetch`. **Every call out of a plugin, trusted or untrusted, also counts
   against a limit per plugin and per destination host** (batch C5, `kernel/outbound-limit.ts`, beside the breaker of
   [0019](0019-errors-alerts-and-security-testing.md) point 13): 120 calls a minute in a fixed window, on the instance's
   Redis counters, so every container shares it. Over the limit the call is refused at once, never queued: an
   `OutboundFailure` with reason `throttled` and `retryAt` (the end of the minute) for a trusted plugin, a 429 with
   `Retry-After` and reason `throttled` for an untrusted one's `fetch`. It is checked before the breaker, which never
   sees it, and it is no refusal by the capability (nothing is counted in `plugin_refusals`). A plugin may declare fewer
   (`network.callsPerMinute`, 1 to 120, refused above 120), and an admin may set fewer for any plugin on the Plugins page
   (`plugin_outbound_limits`, audited `plugins.outbound-limit`); the lowest of the three holds and none can raise the
   default. Core's own callers keep their breakers, not this limit. When Redis does not answer, each container counts its
   own, as the breaker does (calls go out). The Plugins page lists, beside the breakers, each plugin's calls in the last
   minute and the calls refused in the last hour for each host. The limit is **experimental** (point 6 of
   [0009](0009-the-sdk-contract-and-where-plugins-appear.md)'s rule) until a second, different plugin adopts it; its
   first user is error forwarding, whose send over the limit is `'kept'` and recorded. The outside sources a plugin's site parts and admin screens
   load from are declared too, and feed the pages' content security policy; a `script` source names one host, never
   `*.` its subdomains, which could be any tenant of a shared host.
4. **`uses`: what a plugin's own actor may do with core's actions.** The manifest's `uses` lists actions (`PluginUse`);
   the plugin actor gets exactly those (`setPluginGrants`, checked by `can`), nothing by default
   (`ROLE_PERMISSIONS.plugin` is empty).
   - A use is a core action, an action of one of core's collections or of the plugin's own
     (`collections.<slug>.<verb>`), one of the plugin's own actions (declared in `permissions.actions`), or an action of
     a collection a plugin it requires shares ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Another
     plugin's action or unshared collection, a repeat or anything else is refused at load; an action SHADE does not know
     is refused once the catalog is registered, and the whole load is undone.
   - **Grantable core actions** (`PLUGIN_GRANTABLE_CORE_ACTIONS`): `content.read`, `media.read`, `media.upload`,
     `media.update` and `rebuild.request`. Publishing and deleting entries of any collection but forms (core's, the
     plugin's own, a required plugin's shared ones) are grantable: the content services are for them.
   - **Never grantable** (the classes `admin`, `never-plugin`, `in-person` and `reauth`, under `CEILINGS.plugin`,
     [0050](0050-one-permission-model.md) point 4; a program's `uses` the same, `CEILINGS.program`), refused by the
     loader and by `decide()` whatever was set:
     - everything under `team.`, `tokens.`, `audit.`, `errors.`, `plugins.`, `features.`, `maintenance.` and
       `programs.`;
     - `settings.read`, `settings.update`, `private.read` and `users.roles` (giving user roles);
     - the forms collection, `collections.forms.*` (its definition's `classes: ['never-plugin']`; the submissions' actions once the form builder moves to the forms
       plugin, [0010](0010-services-shade-gives-plugins.md)): its read lists and exports every visitor's form
       submissions (personal data, otherwise behind `private.read`), its delete removes them, and its update changes
       where a form's notifications go;
     - the rest of MCP's forbidden list ([0006](0006-accounts-roles-and-permissions.md)): `media.delete`,
       `releases.read`, `releases.manage`, `rebuild.read`, `rebuild.trigger` and `build.report` (`never-plugin`). Of
       what MCP never reaches only `media.upload` and `rebuild.request` are grantable (`never-ai` alone), each with
       consent words of its own; `loader.test.ts` checks that the rest stays refused.
   - A plugin's `permissions.grants` cannot grant to the `plugin` role (one plugin cannot grant every plugin), and
     `registerActions` refuses it; a collection's `access` has no `plugin` key.
   - Untrusted plugins have no `uses`: their reach is their capabilities.
5. **Consent words say all a grant allows** (`pluginUseText`), in English and Dutch, under "Acts on its own, in its
   background work, its data sources and its routes for users and for anyone, and may then …": a text per grantable
   core action, per collection verb with the collection's name (and whose collection it is when shared: "Read Shelf
   items, drafts included (shared by the shelf plugin)"), and one for the plugin's own actions. `media.update` also
   replaces and crops files ("Change media in the library: replace and crop its files, and edit alt text, focal point
   and name"); `content.read` reaches the published site's entries and settings, data sources and what is scheduled to
   publish; `media.upload` is "Upload images, PDF files and fonts to the media library"; `rebuild.request` is "Ask for a
   new build of the site and the other frontends after a change of its own". `uses-words.test.ts` pins them all, in
   both languages.
6. **The plugin actor.** `Actor.role` includes `'plugin'` (`shade/kernel/actor.ts`). A plugin's work that no team
   member started runs as `pluginActor(name)`:
   `{ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:<name>', plugin: name }`. `SYSTEM_ACTOR_ID` lives in the kernel
   (`shade/kernel/actor.ts`).
   - **Its schedules**: the kernel's `Scheduler` (the worker container role) gives a plugin's schedule its own actor,
     whatever the context factory gives: it makes the schedule's context with `asPlugin`, on the run's transaction, so a
     schedule is a recorded plugin context too. Its queued jobs
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8) run as the plugin the same way.
   - **Core's own work is not a plugin's.** Core's schedules (retention, email retries, media clean-up, scheduled
     publish, alerts) and the queue's core jobs act as the system actor
     ([0006](0006-accounts-roles-and-permissions.md) point 14), which holds only `SYSTEM_ACTIONS`; a scheduled publish
     acts as the team member who scheduled it. A system context made over a plugin's context is no plugin's
     (`pluginOfContext` answers null), so the system's actions never mix with a plugin's capabilities, and nothing
     about the system actor widens a plugin.
   - **Its public and user routes**: the dispatcher (`apps/api/src/http/controllers/plugins.ts`) sets the plugin's
     actor. On a user route the user is no actor (`request.user`; [0011](0011-visitors-routes-and-groups.md)).
   - **Its webhooks and form deliveries** act as the plugin itself (`asPlugin`, `shade/kernel/context.ts`): a
     provider's webhook (the payments plugin's, whose changes other plugins hear as durable events, also as their own
     actor) is nobody's doing, not the admin's who switched it on.
   - **Session and token routes, and hooks a team member caused**, act as the team member, token or system that caused
     them, with their own rights. A plugin's grants never add to a team member's.
   - **Another plugin's hook**: when plugin A acts as itself (its schedule writes a post), plugin B's hook for it acts
     as B, with B's own grants, audited as `plugin:B` (`forPlugin` swaps a foreign plugin actor for the hook's own). A
     plugin never acts with another plugin's grants.
   - **Its data sources** run with the context of whoever asked (a read token, the preview, a team member), through
     `forPlugin`. A source that needs the plugin's own grants asks with the SDK's `actAsPlugin(ctx)`. Its read models run
     as the plugin's reader, reading only ([0013](0013-website-editing-is-an-official-plugin.md)).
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
7. **The audit log names a plugin by its role, never by a name.** A plugin actor's entries have no actor id, the name
   `plugin:<name>`, and the plugin in its own column, `audit_log.actor_plugin` (set only when the actor's role is
   `plugin`). The audit screen shows "Plugin <name>" only from that column. A person's name may not start with `plugin:`
   ([0006](0006-accounts-roles-and-permissions.md)).
8. **A plugin's refusals are counted per plugin.** A refusal of a plugin acting as itself carries the plugin
   (`permissionRefused`, `refusedPlugin`); the API's error handler and `recordError` (a schedule or hook that failed on
   one) count it in `plugin_refusals` per plugin and hour. The refusal's message names the plugin. The alert is about no
   account (its `actor_ids` stays empty). The `plugin-refusals` alert names the plugin at 10 refusals within an hour
   (`PLUGIN_REFUSAL_SURGE`), throttled, switchable and purged like every rule
   ([0019](0019-errors-alerts-and-security-testing.md)). The accounts' rule, `permission-refusals`, counts accounts
   only: anyone on the internet can make a public route try what its `uses` leave out, so a plugin's refusals must never
   raise "an account that …".
9. **Form submissions reach a plugin only for forms an admin connects.** Forms are made at runtime, so a plugin cannot
   name one: it declares the `forms` capability and `forms: { onSubmission(ctx, submission) }`, and an admin connects
   specific forms to it on the Form submissions screen (`connectFormPlugin`, `disconnectFormPlugin`, audited as
   `forms.connect` and `forms.disconnect`; `plugins.manage`, not `collections.forms.update`, because connecting sends
   visitors' personal data to a plugin; team members see which plugins receive a form and get no controls). The
   delivery itself (in the background, as the plugin, 10 seconds per handler, the delivery log, sending a failed one
   again, forgetting connections on uninstall) is the forms intake's ([0010](0010-services-shade-gives-plugins.md)). A
   plugin sees the submissions of the forms connected to it, never the others, the forms' notification addresses or the
   inbox; what it keeps of one is personal data it registers.
10. **What this is not.** The SDK is a contract, not a sandbox ([0007](0007-trusted-and-untrusted-plugins.md)). A
    trusted plugin can do anything the API's process can: it could import core's files or make up an actor of its
    own. The declaration and `uses` make the honest path the easy one and show the admin what the plugin says it does;
    they do not stop trusted code that sets out to do more. Core's record of the contexts it made keeps the SDK's own
    calls from taking a plugin's word for which plugin it is; it is no wall against code that reaches past the SDK. For
    untrusted plugins the declaration is enforced at the gate. So for outgoing calls: what is enforced is every call
    through `pluginFetch` and every untrusted plugin's `fetch`; what is a convention is that a trusted plugin uses
    `pluginFetch` at all. `shade-plugin build` warns when a plugin's own code calls the global `fetch` or imports Node's
    network modules, and the approval checks list them for an admin, but neither stops it.
11. **Schedules for untrusted plugins** (built 17 November 2026, batch C6 of
    [0049](0049-what-belongs-in-core.md), whose point 2 has core build its primitives ahead of their users; experimental
    until a second plugin uses them, as that plan's "Built with a user" says). It opens one item of
    [0007](0007-trusted-and-untrusted-plugins.md)'s "what it does not get" list, as that point allows.
    - 11.1. **The `schedule` capability opens to untrusted plugins**, with the limits below. A sandbox package declares
      its schedules in its manifest (`"schedules": [{ "name": "refresh-cards", "intervalMinutes": 60 }]`, or with
      `"cron"` and an optional `"timeZone"`) and declares the `schedule` capability, as a route needs `http`; each is a
      line of the consent in a trusted plugin's words (`refresh-cards (every 3600 s)`), so a new one, or one that runs
      at another time, asks the admin again. Trusted plugins keep [0010](0010-services-shade-gives-plugins.md) point
      14 unchanged.
    - 11.2. **How a run happens.** The worker container role's `Scheduler` ([0010](0010-services-shade-gives-plugins.md)
      point 16), with its Redis lease per due time, calls the plugin's sandbox at `POST /__shade/schedules/<name>`, as
      it calls `/__shade/health`, with no body and no actor: what the run calls goes through the bridge as the plugin
      itself. The sandbox answers when the run is done. A due time is skipped while the previous run of that schedule
      goes on, and while the plugin is off. Stopping to allow untrusted plugins blocks uploads only (0007 point 7), so
      the schedules of plugins already installed run on, as their routes answer. The untrusted plugins come and go
      without a restart: at each reload of them (every 5 seconds at most), the worker takes the schedules of a plugin
      switched off or removed off its `Scheduler` before the sandbox stops it, calling off a run under way (it is no
      failure), and adds those of a plugin switched on once its sandbox runs.
    - 11.3. **Limits.** At most every 15 minutes, by interval or cron: a cron expression whose times of day can come
      closer than 15 minutes, across midnight included, is refused at upload and again whenever the plugin loads (on
      the spring night the clocks jump, a time that doesn't exist runs at the jump and may come closer, once a year).
      At most 5 schedules per plugin, checked by the package's schema and again by the capability at load. One run of a schedule at a time; the plugin's runs share its one sandbox
      process and its heap cap. 10 seconds a run, as any call into the sandbox
      ([0007](0007-trusted-and-untrusted-plugins.md)); past it the run is abandoned and counts as failed, and the
      watchdog applies as always. Nothing beyond what the plugin has already: its kv, its declared hosts through the
      egress, reading published content, and emailing the instance's admins, each with the bridge's own limits and its
      rate limit per plugin.
    - 11.4. **What admins see.** Each schedule is on the consent and the Plugins page. How each run ended counts on the
      plugin's health card, as trusted plugins' schedules do; a failed run is in the error log as a trusted plugin's
      failed schedule is: source `job`, with the plugin, and the schedule as its scope.
    - 11.5. **What building it takes**: the manifest field in the sandbox package format (format 1 gains it; packages
      without it are unchanged), the scheduler calling the sandbox, the consent lines and the tests in the threat model.
12. **More capabilities for untrusted plugins.** Each capability built on 31 October 2026 got a reason for whether an
    untrusted plugin may have it.
    - 12.1. **`realtime` opens to untrusted plugins** (its updates channel; was `live`). A realtime update says only "ask
      again" to pages that may already read the route ([0010](0010-services-shade-gives-plugins.md) point 24); it
      carries no data. A sandbox package's public `GET` route may say `realtime: 'order:{id}'` (its `:params` as
      `{name}`, never cached); a page asking it for updates listens, as for a trusted plugin's route. The bridge's
      `realtime.send { topic }` (the `shade` module's `shade.realtime.send`) tells those pages the topic changed. A
      package that still says `live` (its capability, a route's `live`) is refused as unknown, and `shade.live.send` is gone (batch K2).
      Sockets stay with trusted plugins: their messages carry data.
    - 12.2. **`notify` opens to untrusted plugins for the instance's admins only**, as emailing the admins already is: a
      message to the admins now or at a set time, never to another address. The bridge's `notify.admins { subject,
      text, at?, key? }` sends one notification per active admin (at most 50), now or at `at` under `<key>:<admin id>`;
      `notify.cancel { key }` calls every copy off (`cancelNotificationsUnder`). The `shade` module gains
      `shade.realtime.send(topic)`, `shade.notify.toAdmins(subject, text, { at, key })` and `shade.notify.cancel(key)`. Each
      call checks its capability first and counts against the bridge's rate limit per plugin (`sandbox.calls`).
    - 12.3. **`files` stays trusted only**: a file can hold a person's data, and finding, exporting and erasing it goes
      through the plugin's personal data part, which untrusted plugins do not have
      ([0018](0018-privacy-and-the-european-market.md)). It stays so until they have one.
    - 12.4. **`webhooks` and `queue` stay trusted only**: both send or run work on the worker that outlives the request,
      which the sandbox's limits do not cover yet.

## Rejected alternatives
- **Jobs (now schedules) as the system admin, routes with no actor.** A plugin's own work had every right or none.
  Replaced by the plugin actor with exactly its `uses`.
- **A plugin role that plugins grant to each other** (`permissions.grants.plugin`, `access.plugin`): one plugin would
  grant every plugin.
- **A consent that says only that the plugin can do anything.** True for trusted plugins, but it hides what a plugin
  does when nobody is signed in, and to whom it reaches; the consent lists the declaration as well.
- **Capabilities in two or three lists** (the sandbox's, the signed abilities, `adminPlaces`). Two consent screens to
  keep apart, and nothing to say what a capability means for each kind. One declaration, with what each capability gives an untrusted plugin.
- **Granting `collections.forms.*` for leads.** It reaches every submission and where notifications go; plugins get the
  forms an admin connects instead.
- **Team members with the editor role connecting forms to plugins** (`collections.forms.update`). Sending personal
  data to a plugin is for who decides which plugins run; relaxing it later means a forms action admins can put in a
  custom role, still outside the plugins' grants.
- **Counting a plugin's refusals for the accounts' alert.** Anyone could raise it through a public route.
- **Trusting `ctx.plugin`.** A plugin's code can set it; core keeps its own record.
- **Payments and calendars named by a `source` argument.** A plugin could set it to another plugin's name; the plugin
  comes from the context SHADE gave its code.
- **Untrusted plugins doing timed work on the next visitor's request** (point 11): unpredictable, slows that visitor's
  request, and never happens on a quiet site.
- **Untrusted processes** (point 11): a long-running loop is the opposite of the sandbox's short calls and would need a
  supervisor in the sandbox; schedules give the same use within limits that already exist.
- **Untrusted schedules with no limit beyond the sandbox's own** (point 11): a schedule every minute from many plugins
  would keep the worker busy for code nobody trusts; 15 minutes covers caches and digests.
- **Building untrusted schedules before an untrusted plugin needs them** (point 11):
  [0010](0010-services-shade-gives-plugins.md) point 3.
- **`files` for untrusted plugins with a small quota, for files without personal data** (point 12.3): nothing would find,
  export or erase them if one did hold a person's data.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A package gaining user identity, users' data or new routes without the admin knowing | The consent lists the signed declaration; installing needs consent to all that is new | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only with consent to what it can do, and asks again when an update can do more (decision 0008)", "takes effect after a restart: listed as waiting until this process runs that version"; e2e `plugins-packages.spec.ts`: "a package installed with full access runs on the instance, and an update waits for a restart" |
| A package whose declaration hides what its code does | The signature covers the declaration; the build refuses a manifest that needs more; at start a manifest that does more is left out; a package without a signed declaration is refused | `shade/plugin-sdk/test/tools/package.test.ts`: "writes what the plugin can do beyond the admin into the package, covered by its signature (decision 0008)", "refuses a manifest whose parts need a capability it does not declare, naming it (decision 0008)"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, so the API refuses to load it"; `shade/test/features/plugin-manager/shared/packages.test.ts`: "needs what `shade-plugin build` always writes: its capabilities, uses and admin places" |
| A declaration with a kind this SHADE cannot show | The schema is strict | `packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `shade/test/kernel/plugins/capabilities.test.ts`: "refuses a capability or parameter this SHADE does not know" |
| An untrusted plugin taking a capability allowed only for trusted plugins | "Allowed for" checked at load and install | `capabilities.test.ts`: "refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin", "refuses process, queue, files, webhooks, payments, users, rebuild and forms in a sandbox package, and allows schedule, realtime and notify (decision 0008 points 11 and 12)", "refuses user or token routes in http for an untrusted plugin, and keeps public and session routes", "lets an untrusted plugin read content and email the instance's admins, and nothing more of either"; `shade/test/features/plugin-manager/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working"; `shade/test/kernel/plugins/loader.test.ts`: "refuses every part an uploaded plugin may not have, not only the ones listed once", "refuses processes in an untrusted plugin, as a part and as a capability (decision 0010 point 16)" |
| A trusted plugin calling a host it did not declare through the SDK | `pluginFetch` refuses undeclared hosts, plain http and other ports, checks every redirect, and counts each refusal for the plugin | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "follows a redirect only to what it may call, checking every hop", "refuses a plugin without the network capability, or with it switched off, counted; and any context core did not make for a plugin" |
| A trusted plugin's call reaching the server's own network (cloud metadata, the database, Redis), by an address, a DNS answer or DNS rebinding | Every address a host resolves to must be public, in IPv4 and IPv6, mapped, decimal and octal forms included; the connection goes to the address checked | `network.test.ts`: "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside"; `shade/test/kernel/outbound.test.ts`: "refuses internal addresses written as IPv4, IPv6, mapped, decimal, octal and hexadecimal", "refuses a host whose DNS answer points inside, even when another of its addresses is public", "resolves once and connects to the address it checked, so DNS rebinding cannot swap it", "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included" |
| A setting turned into a way out | Only the origin of a `fromSettings` setting's current value, read at every call; an internal address only for the site runner's `/rebuild` when the plugin asks, never after a redirect | `network.test.ts`: "allows a setting's host at call time, as the admin changes it", "lets only the site runner's /rebuild from a setting be internal, when asked" |
| A plugin flooding a host with calls (a loop, or a bug), or using SHADE's address to attack a third party | Every plugin's calls count per host in a fixed minute; over the limit the call is refused at once and never sent, whether the plugin is trusted (`pluginFetch`) or untrusted (`/egress`); a plugin may declare fewer and an admin may set fewer, never more than the default | `shade/test/kernel/outbound-limit.test.ts`: "are refused at once over the limit, with when to try again, and never sent", "count per plugin and per host: another host and another plugin have their own"; `network.test.ts`: "refuses a call at once over the plugin's limit, never sends it, and counts no refusal (decision 0008 point 3)"; `apps/api/test/sandbox/bridge.test.ts`: "answers 429 with when to try again once the plugin is over its limit for a host, and sends nothing more (decision 0008 point 3)" |
| A plugin getting past its limit by changing the host's spelling or its path, or an admin or plugin raising it | The counter is per host with its port, never the path or query; the lowest of the default, the declaration and the admin's holds, and the schema refuses above the default | `outbound-limit.test.ts`: "a host with another port is another host, and the path and query make no difference", "is the lowest of the default, what a plugin declared and what an admin set, never above the default"; `network.test.ts`: "lets an admin lower a limit, never raise it, and reads it at the next call; it shows on the page with the use" |
| A throttled plugin tripping the host's breaker, or a flood of throttled calls starving other plugins | The limit is checked before the breaker, which never sees a throttled call; each plugin has its own counters | `outbound-limit.test.ts`: "never count as failures for the breaker: it stays closed however often a plugin is throttled" |
| An optional capability the admin left off used anyway | SHADE refuses what it gives while it is off, counted for the plugin | `shade/test/features/plugin-manager/server/capabilities.test.ts`: "refuses what a skipped capability gives, with the reason, counted for the plugin", "switches an optional capability on without asking again when nothing widens" |
| An untrusted plugin calling what it was not given | Every bridge call checked against what the admin approved | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "lets the plugin call only what it was given", "refuses realtime and notify calls to an untrusted plugin without the capabilities"; `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin writing to someone other than the admins (point 12.2) | The bridge's only notify calls address the active admins | `untrusted.test.ts`: "gives an untrusted plugin live updates of its routes, and notifications to the admins only (decision 0028)" |
| An untrusted plugin's realtime update carrying data (point 12.1) | An update says only "changed"; the page asks the route again, which checks as always | same test; `apps/api/test/http/realtime.test.ts`: "streams a route that answers a whole Response, as an untrusted plugin's do, and passes the Response on otherwise (decision 0028)" |
| A runaway schedule of an untrusted plugin: running more often or longer than allowed (point 11) | 15 minutes at least, by interval or cron, 5 schedules, checked at upload and at load; one run at a time; 10 seconds a run, then a failed run; the sandbox's heap cap and CPU watchdog as for any call | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "takes at most 5, by interval or cron, none more often than every 15 minutes, each name once", "refuses a cron expression that can run more often than every 15 minutes, or that SHADE cannot read", "runs as a call into its sandbox, never a stored package that runs too often", "refuses more than 5 schedules at the loader too, the second wall (decision 0008 point 11)"; `shade/test/kernel/schedules/cron.test.ts`: "finds the shortest time between two runs, across hours and midnight"; `apps/api/test/sandbox/host.test.ts`: "runs a schedule as the plugin itself: done when it answers 2xx, failed otherwise, and called off by the worker (decision 0008 point 11)"; `shade/test/kernel/schedules/scheduler.test.ts`: "skips a tick while the previous run goes on" |
| An untrusted plugin's schedule used to evade its egress rules or limits: reaching what the plugin may not (point 11) | It runs in the sandbox, as the plugin itself, through the bridge's checks: only its kv, declared hosts over the egress, published content and the admins' email, with the bridge's rate limit per plugin; no actor, so no team member's rights | `apps/api/test/flows/sandbox-schedules.test.ts`: "asks the admin for its schedules, runs them in the sandbox as itself, records the failed one, and stops when switched off or removed" (its report emails the admins without the capability: refused); `host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| An untrusted plugin's schedule outliving its switch-off or its removal (point 11) | Due times skipped while it is off; at the next reload of the untrusted plugins its schedules leave the worker's scheduler, a run under way called off, before its sandbox stops | `sandbox-schedules.test.ts` (same test); `scheduler.test.ts`: "removes a schedule while it runs: no new due time, its run in progress called off and rolled back, no error (decision 0008 point 11)", "removes a cron schedule while its timer waits for the time zone, setting no new timer", "skips schedules of plugins that are off"; `apps/api/test/bootstrap/untrusted.test.ts`: "tells its listeners once the switches are read, before the sandbox syncs, and again after" |
| An untrusted plugin's schedule failing unseen (point 11) | A failed or over-time run counts on its health card and in the error log, as a trusted plugin's | `sandbox-schedules.test.ts` (same test) |
| An untrusted plugin's new schedule added without the admin knowing (point 11) | Each schedule is a consent line of the `schedule` capability, which the package must declare; a new one, or one at another time, asks again | `untrusted.test.ts`: "shows its schedules on the consent, asks again for a new or changed one, and runs each in its sandbox (decision 0008 point 11)", "skips a run while its optional schedule capability is off (decision 0008)" |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit ([0011](0011-visitors-routes-and-groups.md)), and the plugin may only do what it declared and the admin agreed to | `apps/api/test/http/controllers/plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A plugin's schedule or public route doing more with core's content than agreed | `can` gives a plugin actor exactly its `uses` | `loader.test.ts`: "gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared"; `shade/plugin-sdk/test/server.content.test.ts`: "refuses a plugin’s actor without the grant and allows it with the grant"; `plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A schedule keeping an admin's rights | The `Scheduler` replaces the factory's actor | `shade/test/kernel/schedules/scheduler.test.ts`: "hands a plugin's schedule its own actor whatever the context factory gives, and core's schedules the factory's (decision 0008)"; `plugins.actor.test.ts`: "runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list" |
| A public or user route running as nobody or as an admin | The dispatcher sets the plugin's actor | `plugins.actor.test.ts`: "runs a public route as the plugin’s own actor, not as nobody and not as an admin", "runs a user route as the plugin’s actor too; the user is still no actor" |
| A provider's webhook running as nobody, or as the admin who switched the plugin on | `asPlugin` on public routes; durable events as the hearing plugin's own actor | `shade/test/kernel/plugins/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it"; shade-plugin-payments `test/server/service.test.ts`: "follows Mollie on webhooks, and states each change once as an event" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only the recorded plugin's actor | `server.content.test.ts`: "lets a data source read with the plugin’s own grants through actAsPlugin, and with nothing more" |
| A plugin's code naming another plugin in a context of its own making, to use its grants or read its settings | Core records the contexts it makes (`pluginOfContext`) | `server.content.test.ts`: "never lets a plugin’s code pick the plugin actAsPlugin acts as"; `shade/test/features/plugin-manager/server/plugins.test.ts`: "keeps secrets encrypted and never sends them back" (the spread, the missing name and the bare `{ db, vault }`) |
| Plugin B's hook using plugin A's grants, audited as A | `forPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin when a plugin acting as itself caused it, else as the caller (decision 0008)"; `server.content.test.ts`: "runs another plugin’s hook as that plugin, with its own uses and its own name in the audit log" |
| A plugin lifting a team member above their rights in a session route or hook | Those keep the team member's actor | `server.content.test.ts`: "keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them" |
| A manifest asking for admins' actions, forms, or the rest of MCP's forbidden list | Refused at load; `can` refuses them whatever was set | `loader.test.ts`: "can never grant what stays with admins: users, roles, tokens, settings, plugins, the logs, forms, the rest of MCP’s forbidden list"; `shade/test/kernel/permissions.test.ts`: "hold exactly what their plugin was granted, and never what stays with admins" |
| A grant of another plugin's action or unshared collection, an undeclared own action, or an unknown action | Refused at load; the load is undone | `loader.test.ts`: "refuses another plugin’s actions, undeclared own actions, repeats and what is not a list", "grants core’s collections and the plugin’s own, never another plugin’s", "refuses an action SHADE does not know at load, and keeps the plugins loaded before", "grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required" |
| One plugin granting every plugin | The loader and `registerActions` refuse grants to the plugin role | `loader.test.ts`: "refuses default grants to the plugin role: no plugin grants every plugin"; `permissions.test.ts`: "are never given actions through a plugin's or a collection's default grants" |
| A plugin uploading media, publishing and deleting entries, or rebuilding the site without the admin knowing | Only with the grant in its signed `uses`, each worded on the consent; audited as `plugin:<name>` | `server.content.test.ts`: "uploads media as the plugin itself only with media.upload, and reads the library only with media.read", "publishes and deletes pages as the plugin itself only when its uses list them"; `shade/test/features/publishing/server/rebuild.test.ts`: "needs rebuild.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/features/plugin-manager/server/packages.uses-words.test.ts`: "words uploading media, and publishing and deleting any collection’s entries, plainly" |
| A consent that says less than a grant allows | Each grant's words say what it reaches | `uses-words.test.ts`: "says all a grant allows: media.update replaces and crops files, content.read reaches data sources and schedules", "words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch" |
| An update quietly gaining grants, form submissions or user roles | Each is in the signed list; the consent marks what is new and asks again | `packages.test.ts`: "asks again when an update's own actor may do more (decision 0008)", "lists receiving form submissions on the consent, and asks again when an update starts to (decision 0010)", "asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0011)"; `shade/test/features/users/server/manifest.test.ts`: "lists the roles on the consent, one line per scope, ability and canGive, so an update that widens them asks again" |
| Code doing more with grants or form submissions than its signed list | Left out at start | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more than its signed list (decision 0008)", "lists receiving form submissions, and refuses code that receives them when its signed list does not say so (decision 0010)" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on and the shared collections it uses | `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0009)"; e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins and the shared collections it uses, and it is left out at start while the other is missing (decision 0009)" |
| An update quietly adding places in the admin, or code showing in more places than listed | Listed for information, signed, checked at start | `packages.test.ts`: "lists where an update shows in the admin for information, and asks nothing again for it (decision 0009)", "lists where it shows in the admin, and finds the places its signed list leaves out (decision 0009)"; `plugin-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0009)"; `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "asks no new consent: its parts run in the admin with the editor’s own rights, so they are listed for information only" |
| A person passing their work off as a plugin's, or an account given the plugin role | `actor_plugin` from the role; `TeamMemberName` refuses `plugin:`; `TeamRole` refuses `plugin` | `shade/test/features/team/server/team.test.ts`: "never lets a person pass as a plugin: no "plugin:" names, and the audit log marks a plugin by its role (decision 0008)"; `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0006)" |
| A plugin actor getting into services meant for any signed-in user | `assertSignedIn` refuses the plugin role | `team.test.ts`: "refuses a plugin acting as itself where any signed-in user may go (decision 0008)"; `shade/test/features/publishing/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin has no review queue) |
| Anyone raising the accounts' alert through a public route | A plugin's refusals are counted per plugin | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0008)" |
| A broken or pushed plugin refused unseen | The `plugin-refusals` rule | `shade/test/features/errors/server/alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0008)", "counts a plugin’s refusal reported from its job or hook for that plugin", "skips the plugin refusal rule when an admin switched it off" |
| A plugin receiving form submissions it was never given, or connecting itself | Only forms an admin connected; `plugins.manage`; never a plugin itself | `shade/test/features/forms/server/deliveries.test.ts`: "sends a plugin nothing of a form that is not connected to it", "connects only a plugin that can receive submissions, only by an admin, never a plugin itself", "leaves connecting, disconnecting and sending again to admins, not to editors who may change forms"; e2e `forms.spec.ts`: "shows an editor which plugins receive a form, and leaves connecting them and sending again to admins" |
| A submission handler running with more than the plugin's grants | It runs as the plugin's own actor | `deliveries.test.ts`: "sends each submission of a connected form once, as the plugin itself, with its fields" |
| Writes that cannot be traced to a plugin | Core's services audit them with `plugin:<name>` and `actor_plugin` | `server.content.test.ts`: "audits every write with the plugin’s name, through core’s own validation" |
| An untrusted plugin asking for grants or form submissions | Not parts it may have | `loader.test.ts`: "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0010)" |

## Consequences
- The consent screen and the Plugins page read one declaration for both kinds of plugin: the manifest part and its
  schema, what each capability gives an untrusted plugin, optional capabilities and the generated screens. The abilities list, the
  sandbox's capabilities and the manifest's `services` were migrated into it; a package without a signed declaration is
  refused.
- The official plugins' schedules, public routes and event handlers use their own tables, settings and core's
  capabilities (email, calendars), which check no permission, so most need `uses: []`. Their audit entries say
  `plugin:<name>` instead of "System".
- A plugin may upload media, publish and delete entries, and ask for rebuilds as itself, when its `uses` list them and
  the admin agreed.
- `rebuild.request` is grantable (the website plugin's `requestRebuild` needs it); MCP still never reaches it.
- A plugin's code that copies its context (`{ ...ctx }`) cannot call `actAsPlugin` with the copy; deriving one with
  `Object.create(ctx, …)` still works.
- An untrusted plugin can keep a page up to date and remind the admins of something later, without being trusted (point
  12); the bridge gained two calls, each checked against the capability first.
- Once point 11 is built, untrusted plugins can keep caches fresh and send digests without becoming trusted. The worker
  container role then calls into the sandbox on a timer; the sandbox runs in every container role already, so nothing
  new needs deploying. [0007](0007-trusted-and-untrusted-plugins.md)'s "what it does not get, for now" loses schedules
  in the same change.

## Revisit when
- A capability is needed that the declaration can't parameterise.
- `content.read` proves too wide for a grant (it reaches settings, data sources and scheduled publishes): split it.
- Connecting forms to plugins should be possible for team members with the editor role: a forms action of its own,
  outside the plugins' grants.
- An untrusted plugin needs schedules more often than every 15 minutes, or runs longer than 10 seconds (point 11).
- Untrusted plugins get queues ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8), which may
  suit some timed work better than schedules (point 11).
- Untrusted plugins get a personal data part: then `files` may open to them (point 12.3).

## History
- 18 October 2026: plugins act as themselves (old 0055); `media.upload`, then the pages' publish and delete, made
  grantable to plugins.
- 20 October 2026: written, consolidating the old records named above: one declaration for both kinds of plugin.
- 21 October 2026: accepted; the capabilities' names settled, the manifest's `services` key dropped, health is not a
  capability (point 1); the feature parts' code names and the context helpers' names revised (points 2 and 6); paths
  follow naming pull requests 2, 3 and 4.
- 21 October 2026: the declaration built: the core part, optional capabilities and the start check (points 1 and 2).
- 22 October 2026: a plugin's schedule gets its own actor from the kernel's `Scheduler`, which replaced
  `startSchedules` (point 6).
- 22 October 2026: `schedule` lines name a cron expression and time zone; `kv` built for both kinds of plugin (point 1).
- 22 October 2026: the team and users rename: `team.*`, `users.roles` and the `canGive` line (points 1 and 4).
- 23 October 2026: a public `GET` route's cache in its `http` line (point 1); `process` built, trusted only (point 1).
- 23 October 2026: `pluginFetch` built for trusted plugins (points 1, 3 and 10); the SDK's `postWebhook` removed.
- 24 October 2026: `rebuild.*` and `build.report` (were `deploy.*` and `deploy.report`; naming pull request 9).
- 29 October 2026: the `blocks` entry removed with the sandbox's blocks ([0007](0007-trusted-and-untrusted-plugins.md)).
- 31 October 2026: `files`, `webhooks`, `live` and `notify` built, for trusted plugins (point 1).
- 31 October 2026: schedules for untrusted plugins accepted, to be built (point 11; was 0023).
- 3 November 2026: the `calendars` capability; payments and calendars take the plugin from the context, not a `source`
  argument (point 1).
- 4 November 2026: the system actor ([0006](0006-accounts-roles-and-permissions.md) point 14): core's own schedules act
  as the system, no longer as an admin (point 6).
- 4 November 2026: `queue` built for plugins and `events` added (point 1); `services` added for the client's services
  (point 1; [0002](0002-an-instance-anywhere-docker-runs.md) point 14).
- 4 November 2026: `live` and `notify` opened to untrusted plugins, `files`, `webhooks` and `queue` kept trusted only,
  accepted and built (point 12; was 0028).
- 5 November 2026: packages built before the declaration no longer read: the signed `abilities` and
  `capabilitiesFromAbilities` removed (points 1 and 2).
- 11 November 2026: `connections` added, and `live` covers a trusted plugin's sockets (point 1).
- 13 November 2026: 0023 and 0028 folded in (points 11 and 12); statuses and paths checked against the code.
- 15 November 2026: `live` renamed `realtime`, its two channels worded apart; the manifest part `sockets` became
  `realtime: { sockets }`; a signed package's `capabilities.live` and a sandbox route's `live` read as `realtime`
  (points 1 and 12.1; [0049](0049-what-belongs-in-core.md) point 9.1).
- 14 November 2026: `cache` added, for trusted plugins (point 1; [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
  point 3).
- 15 November 2026: `sideContainer` dropped (point 1): a plugin that needs a container names the client service it
  requires in `services` ([0049](0049-what-belongs-in-core.md) point 9.4).
- 15 November 2026: `connections` merged into `network` as its `streams` option, trusted plugins only, with the same
  limits (point 1; [0049](0049-what-belongs-in-core.md) point 9.5).
- 15 November 2026: the capability `services` is `programs`; a signed package's `capabilities.services` is read as
  `programs` (point 1) ([0049](0049-what-belongs-in-core.md), batch A5).
- 15 November 2026: point 11 is built before the first release, not with its first user
  ([0049](0049-what-belongs-in-core.md) point 2, batch A6).
- 16 November 2026: trust is one property of a capability (`untrusted`, replacing `allowedFor` and `trustProblems`),
  and it decides an untrusted plugin's parts too (point 1; [0049](0049-what-belongs-in-core.md) point 7, batch B4a).
- 16 November 2026: one install screen for server packages, approvals and sandbox packages; typing the plugin's name
  confirms where it becomes trusted, a checkbox a sandbox package (point 2; [0049](0049-what-belongs-in-core.md) point
  7, batch B4b; Dimitri, 17 November 2026).
- 16 November 2026: what a plugin may never be granted is the classes on each action under `CEILINGS.plugin`, and
  `PLUGIN_GRANTABLE_MCP_FORBIDDEN` is gone (point 2; [0050](0050-one-permission-model.md) point 4, batch P1b part 1).
- 17 November 2026: the capability names `live`, `services` and `events` are no longer read as `realtime`, `programs` and `subscribe` (a package or manifest that declares one is refused as an unknown capability), a sandbox route's `live` and the bridge's `shade.live.send` are gone (point 12), batch K2 (mess review rank 2).
- 17 November 2026: schedules for untrusted plugins built (point 11, batch C6 of [0049](0049-what-belongs-in-core.md)):
  the package declares the `schedule` capability; the consent line is a trusted plugin's (`refresh-cards (every 3600 s)`);
  a failed run is in the error log as a trusted plugin's (`job`, with the plugin), not as `plugin:<name>`; only the
  plugin's own switch skips its due times, since stopping to allow untrusted plugins blocks uploads only; the worker
  keeps the schedules in line at each reload; the limits are checked again at load; their threat-model rows proven.
- 17 November 2026: every call a plugin makes out counts against a limit per plugin and host, refused at once over it, with
  `network.callsPerMinute`, an admin's tighter limit and the Plugins page's use (point 3; batch C5; experimental until a
  second plugin adopts it).
- 18 November 2026: the `payments` capability is gone with batch E2: the payments plugin keeps its own payments, and a plugin that takes money requires it ([0053](0053-plugins-stay-apart-and-connect.md) point 3).
