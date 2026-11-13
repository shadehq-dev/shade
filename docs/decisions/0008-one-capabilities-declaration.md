# 0008 — One capabilities declaration, and plugins act as themselves

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates what a plugin declares it can do,
how an admin agrees to it, and who a plugin is when it acts: old record 0055 (plugins act as themselves), with old 0053
point 5 (the signed abilities and the consent), old 0034's capabilities and consent, old 0040 section 3 (blocks and
admin pages on the consent), old 0056 point 7 (`adminPlaces`), old 0057 point 7 (`sharedCollections`), old 0070 point 1
(visitor groups on the consent), old 0059 point 5 (`requestRebuild` needs `deploy.request`), old 0044 point 2 (the
consent says full access) and old 0031 point 2 (permissions in the manifest, approved like a phone app's).

*Amended* in place on 21 October 2026, settled with Dimitri: point 1 (health is not a capability), point 2 (the
feature parts' code names) and point 6 (the context helpers' new names).

*Amended* on 4 November 2026 by [0006](0006-accounts-roles-and-permissions.md) point 14 (a system actor): point 6's core schedules act as the
system actor, no longer as an admin.

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2, 3 and 4 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 21 October 2026: the declaration is built (the plugin platform's capabilities pull request): point 1's
last paragraph, point 2 (the feature parts' `capabilityLines`, optional capabilities, the start check
`unlistedCapabilities`), the threat model's rows on untrusted plugins' capabilities, optional capabilities and hidden
declarations, and the first consequence.

*Amended* on 22 October 2026 (the worker container role pull request, plugin platform design §7.1 item 6): a plugin's
schedule gets its own actor from the kernel's `Scheduler`, which replaced `startSchedules` (point 6, *Threat model*).

*Amended* on 22 October 2026 (the cron schedules pull request, plugin platform design §7.1 item 7): point 1's table
row for `schedule`: a schedule's line names its cron expression and time zone, built
([0010](0010-services-shade-gives-plugins.md) point 17).

*Amended* on 22 October 2026 (the kv pull request, plugin platform design §7.1 item 8): point 1's table row for `kv`:
built for both kinds of plugin, with its parameters (`maxKeys`, `maxValueBytes`, `data`); its definition registers
from `features/kv/server/manifest.ts` ([0010](0010-services-shade-gives-plugins.md) point 18).

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the team's actions are `team.*` (was `users.*`) and giving user roles is `users.roles` (was `visitors.groups`) in point 3's list of what a plugin is never granted; a role's line for what it can give is `manager can give staff` (was `manager assigns staff`), and a package built before is read with it.

*Amended* on 23 October 2026 (the http cache headers and SVG policy pull request, plugin platform design §7.1 item 9): point 1's table row for `http`: a public `GET` route's parameters include its `cache`, shown in its line (`GET /card.svg (public, cached 300 s, stale 60 s)`), so a changed cache asks again (point 2; [0010](0010-services-shade-gives-plugins.md) point 22).

*Amended* on 23 October 2026 (the supervisor and process capability pull request, plugin platform design §7.1 item 10): point 1's table row for `process`: built and offered to trusted plugins only, its lines the
manifest's `processes`, each process's parameters in the declaration (the worker runs what the signed declaration
says); the list of capabilities not built yet loses `process`. The threat model's row on untrusted plugins taking a
capability for trusted ones names the loader's test for processes.

*Amended* on 23 October 2026 (the `pluginFetch` pull request, plugin platform design §7.1 item 12): point 3 is built
for trusted plugins. `pluginFetch(ctx, url, init)` in the SDK's server entry calls only the `network` capability's
hosts over https on the default port, or the origin of a `fromSettings` setting's current value read at every call,
never an address inside the server's network, with redirects checked hop by hop, 10 seconds and 5 MB; a refusal is
FORBIDDEN in the capability refusal's words and counted for the plugin. Point 1's table row for `network` says so,
point 10 says what stays a convention, and the threat row on a trusted plugin calling an undeclared host names its
tests, with two rows joining it. The SDK's `postWebhook` is removed: a plugin calls its build hook through
`pluginFetch`.

*Amended* on 24 October 2026 (naming pull request 9, rebuild and build, [0004](0004-the-code-and-the-api.md) point 18): the code cites `PLUGIN_GRANTABLE_MCP_FORBIDDEN = ['media.upload', 'rebuild.request']`.

*Amended* on 29 October 2026 (editor plan C9, Dimitri, 28 October 2026: "remove now, rebuild next" and the theme on the canvas): the `blocks` capability is removed with the sandbox's blocks ([0007](0007-trusted-and-untrusted-plugins.md)); the sandbox's capabilities are its admin pages, routes, hooks, email and kv.

*Amended* on 3 November 2026 (the refinement review: payments and calendars reach only the calling plugin's own):
point 1's table gains `calendars`, a plugin's own calendars and bookings ([0010](0010-services-shade-gives-plugins.md)
point 8), trusted plugins only. Payments and calendars now take the plugin from the context SHADE gave its code, as kv,
files and notify do, instead of a `source` argument a plugin could set to another plugin's name.

*Amended* on 4 November 2026 (shade-services plan step H5, [0002](0002-an-instance-anywhere-docker-runs.md) point 14): point 1's table
gains `services`, the client's services a trusted plugin calls through the host with `callService`, by name (`{ names:
['price-model'] }`), each name a line, so a new one asks again. A call to a service it doesn't name is refused and
counted for the plugin, as every capability refusal.

*Amended* on 5 November 2026: packages built before the declaration are no longer read; the refinement review of the plugin system (4 November 2026) removed the signed `abilities` and `capabilitiesFromAbilities`, and a package without its signed `capabilities`, `uses` and `adminPlaces` is refused.

## Context
A plugin's consent screen is where an admin learns what a plugin will do on their instance. Until now SHADE said it in
three lists, each grown in its own step:
- **The sandbox's capabilities**: `content:read`, `email:send` and `network:request` with `network.hosts`, chosen from a
  fixed list in the plugin file; its blocks and admin pages listed from the file itself.
- **The signed abilities** of a package (`shade/kernel/plugins/abilities.ts`), written by `shade-plugin build` from
  the manifest and covered by the signature: `visitorRoutes`, `visitorGroups`, `visitorTables`, `personalData`,
  `formSubmissions`, `publicRoutes`, `readRoutes`, `rebuilds`, `outsideSources`, `jobs`, `uses`, `sharedCollections` and
  `sharedVisitorGroups`; and beside them `adminPlaces`, listed for information.
- **`uses`**: the core actions a plugin's own actor may perform.

Two kinds of plugin, three lists, and a consent screen built from whichever applied. Dimitri chose (20 October 2026) one
declaration for both kinds of plugin ([0007](0007-trusted-and-untrusted-plugins.md)), from which the consent screen and
the Plugins page are generated. `uses` stays, for core's actions. On 21 October 2026 he settled the capabilities'
names (point 1), and that the manifest's `services` key goes: a plugin that needs email, payments or user accounts says
so as a capability.

Names in this record (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`):
the capabilities of point 1 (was the abilities kinds and the sandbox's capabilities); `content.read` (was `site.read`);
`rebuild.request`, `rebuild.read`, `rebuild.trigger` and `build.report` (was `deploy.request`, `deploy.read`,
`deploy.trigger` and `deploy.report`); user routes and user roles (was visitor routes and visitor groups); a plugin's
schedules (was its jobs); team members (was editors); manifest parts (was slots); untrusted and trusted plugins (was
uploaded and signed). Where code still uses an old name it is renamed by the naming pull requests
([0004](0004-the-code-and-the-api.md) point 18).

Before the plugin actor, a plugin's background jobs (now its schedules) ran as the system actor with the **admin** role
(`apps/api/src/bootstrap/runtime.ts`), and its public and visitor routes with no actor at all, so permission-checked
services refused them and plugins avoided core's services or made up an actor. Neither was a decision, only how it was
built. The plugin actor below replaced both.

The review of 20 October 2026 found two things the old records never said, recorded here: old 0059 made `deploy.request`
(now `rebuild.request`) grantable to plugins (`PLUGIN_GRANTABLE_MCP_FORBIDDEN = ['media.upload', 'rebuild.request']` in
`shade/kernel/permissions.ts`), and the grants to publish and delete the site's pages (`collections.pages.publish`,
`collections.pages.delete`) went with the pages: they are now the website plugin's own collection actions, which only it
can hold. The theme and redirect actions likewise became the website plugin's own
([0013](0013-website-editing-is-an-official-plugin.md)).

Decided with Dimitri on 18 October 2026 (old 0055), first built the safer way and then opened: `media.upload` (and then
the pages' publish and delete) became grantable to plugins, each with plain consent words; `collections.forms.*` stays
never grantable, and plugins get form submissions through forms an admin connects; connecting forms to plugins is for
admins only, which can be relaxed later.

## Decision
1. **One `capabilities` declaration in the manifest** (and in a sandbox package) replaces the sandbox's three
   capabilities and the signed abilities kinds. Each entry names a capability, says whether it is **required** or
   **optional**, and gives its **parameters**. SHADE fixes for each capability whether it is allowed for **untrusted**
   plugins, **trusted** plugins or **both**; a declaration asking for one its kind may not have is refused at load and
   at install. The schema is strict: a capability or parameter this SHADE doesn't know is refused, never ignored, so
   nothing goes unshown.

   The capabilities, with the names Dimitri settled on 21 October 2026:

   | Capability | What it lets the plugin do | Allowed for | Parameters | Today (was) |
   | --- | --- | --- | --- | --- |
   | `http` | routes anyone can call; routes for users too, with `users` | both (untrusted: public and session routes only) | each route, its auth and its rate limit, and a public `GET` route's cache (`cache: { maxAgeSeconds, staleWhileRevalidateSeconds? }`, in its line) | `publicRoutes` |
   | `schedule` | timed work, by interval or cron expression | trusted | each schedule; its interval, or a cron expression with its time zone (the site's when none is given) | `jobs` (manifest part `schedules`) |
   | `kv` | its own key-value storage with atomic counters, in Postgres; keys for one user, found, exported and erased with their account | both (untrusted: nothing about a person) | at most this many keys and this large a value (`maxKeys`, default 10 000, at most 100 000; `maxValueBytes`, default 256 KB, at most 1 MB), and what it keeps (`data`) | untrusted plugins' kv, the bridge's `kv.*` (was `storage.*`; `keyValue` as proposed); trusted plugins' `pluginKv` since 22 October 2026 |
   | `queue` | a job queue with retries and dead letters | trusted | retries, retention | to be built |
   | `process` | long-running work on the worker container role, each in a worker thread (manifest part `processes`) | trusted | memory, restarts | to be built (was `services`, supervised services) |
   | `network` | call these hosts over https | both | the host names (`*.example.com` for trusted plugins only); `fromSettings`, settings whose address it may call (trusted only) | `network:request` and `network.hosts` (untrusted); `hosts` as proposed; trusted plugins' `pluginFetch` since 23 October 2026 |
   | `connections` | long-lived connections out of a process: WebSockets (`wss://`) and https streams | trusted | the hosts with their protocol (`wss://feed.example.com`, `https://*.example.com`) | built (11 November 2026, [0030](0030-long-lived-connections-for-plugin-processes.md)) |
   | `files` | private file storage | trusted | `maxBytes`, `data` (what it keeps, its retention) | built (31 October 2026, [0010](0010-services-shade-gives-plugins.md) point 21: in Postgres) |
   | `webhooks` | outgoing signed webhooks with a delivery log (outgoing only) | trusted | the events it sends | built (31 October 2026, [0010](0010-services-shade-gives-plugins.md) point 20) |
   | `live` | live updates to browsers (server-sent events), and a trusted plugin's two-way connections with visitors (`sockets`, [0031](0031-two-way-connections-with-visitors.md)) | trusted | the routes with `live`, the sockets | built (31 October 2026, [0010](0010-services-shade-gives-plugins.md) point 24; sockets 11 November 2026) |
   | `notify` | notifications, at once or at a set time | trusted | channels (`email`) | built (31 October 2026, [0010](0010-services-shade-gives-plugins.md) point 25) |
   | `email` | send email through the email provider; an untrusted plugin only to the instance's admins, never other addresses | both | — | `email:send` (untrusted, `emailAdmins` as proposed); the manifest's `services: ['email']` |
   | `payments` | take payments through the hosted checkout; only its own payments are found, cancelled or refunded | trusted | — | the manifest's `services: ['payments']` |
   | `calendars` | its own calendars with opening hours, and bookings in them | trusted | — | built (3 November 2026; plugins named their calendars by a `source` argument before) |
   | `users` | user roles and their abilities ([0011](0011-visitors-routes-and-groups.md)), routes for users knowing who they are, tables referring to user accounts, a profile table, roles plugins requiring it may check | trusted | roles, scopes, abilities (`can`), `canGive`, each user route with the ability it needs, the tables, the profile table, the shared roles | `visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`; the manifest's `services: ['visitor-accounts']` |
   | `content` | read published content and plugins' read models; for a trusted plugin also serve read models under `/api/v1/content/<plugin>` and keys of the site data | both (untrusted: reading only) | paths, keys | `content:read` (untrusted), `readRoutes` |
   | `rebuild` | take part in every rebuild of the frontends | trusted | — | `rebuilds` |
   | `forms` | receive the submissions of forms an admin connects | trusted | — | `formSubmissions` |

   The declaration has other entries, whose names were not part of the 21 October list; each name is settled when that
   entry is built or renamed:

   | Entry | What it lets the plugin do | Allowed for | Parameters | Today (was) |
   | --- | --- | --- | --- | --- |
   | `blocks` | blocks built from existing blocks | untrusted | the blocks | listed from the sandbox package |
   | `adminPages` | admin pages described with fields, admins only | untrusted | the pages | listed from the sandbox package |
   | `personalData` | personal data sources | trusted | the sources, retention | `personalData` |
   | `allowedSources` | outside addresses its site parts and admin screens load from (manifest part `allowedSources`) | trusted | `<site\|admin> <kind> <source>` | `outsideSources` (manifest part `allowedSources`) |
   | `sharedCollections` | collections plugins requiring it may be granted | trusted | the collections | `sharedCollections` |
   | `adminPlaces` | where it shows in the admin, for information | trusted | widgets, panels, settings sections | `adminPlaces` |
   | `sideContainer` | a side container (a headless browser, another runtime) | trusted | the image, memory | to be built |

   **Health is not a capability.** SHADE measures every plugin's health from what it observes, and a plugin's own
   `health` check needs no declaration ([0010](0010-services-shade-gives-plugins.md) point 23).

   **The manifest's `services` key goes away.** Needing email, payments or user accounts is a capability (`email`,
   `payments`, `users`), and capability settings replace the "foundation services": a plugin is switched on only once
   the capabilities it needs are set up, and a capability cannot be switched off while a plugin that is on needs it (the
   provider registry, [0010](0010-services-shade-gives-plugins.md)). What SHADE gives behind each capability is in
   [0010](0010-services-shade-gives-plugins.md), side containers in [0002](0002-an-instance-anywhere-docker-runs.md).
   The declaration is built: the core part `capabilities`, with its types, registry and checks in
   `shade/kernel/plugins/capabilities.ts`, each feature registering the definitions of the capabilities it gives
   (`registerCapability`). The capabilities not built yet (`queue`,
   `sideContainer`) are known with their parameters, so one is refused when required and skipped when optional, as "not
   offered yet", until its provider is built. A package carries its signed declaration, `uses` and `adminPlaces`; one
   built before the declaration is refused (its signed `abilities` were read as capabilities until 4 November 2026).
2. **How the declaration is agreed to.**
   - `shade-plugin build` checks the manifest against the declaration and writes it into the package, where the
     signature or the approval hash covers it ([0007](0007-trusted-and-untrusted-plugins.md)).
   - The install consent and the Plugins page are generated from it, in English and Dutch, each capability in plain
     words with its parameters. For a trusted plugin the consent also says plainly that it can do anything the
     API's process can: read and change everything.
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
     gives while it is off (`assertCapability` for trusted plugins' providers, `needCapability` on the sandbox's bridge;
     FORBIDDEN, counted for the plugin, point 8).
   - **At start, the API leaves out a package whose manifest does more than its declaration** (`unlistedCapabilities`,
     `unlistedAdminPlaces`): the admin agreed to the list, not to the code. One bad package never stops the instance. A
     package built before a kind existed lists nothing of it, and loads while its manifest declares none; a package
     built before the declaration is compared with its signed abilities, read as capabilities.
3. **Every plugin declares its outbound hosts.** For untrusted plugins the gate enforces them (only these hosts, over
   https, never IP addresses or local names). For trusted plugins the SDK's `fetch`, `pluginFetch`, refuses a host not
   declared (built 23 October 2026), and both refuse any address inside the server's network, checked on every
   redirect and pinned for the connection (to each checked address in turn while one cannot be reached, so a host
   listing an IPv6 address first works on a server without IPv6); code that reaches past the SDK is not stopped (point
   10). The outside sources a plugin's site parts and admin screens load from are declared too, and feed the pages'
   content security policy; a `script` source names one host, never `*.` its subdomains, which could be any tenant of
   a shared host.
4. **`uses`: what a plugin's own actor may do with core's actions.** The manifest's `uses` lists actions (`PluginUse`);
   the plugin actor gets exactly those (`setPluginGrants`, checked by `can`), nothing by default
   (`ROLE_PERMISSIONS.plugin` is empty).
   - A use is a core action, an action of one of core's collections or of the plugin's own
     (`collections.<slug>.<verb>`), one of the plugin's own actions (declared in `permissions.actions`), or an action of
     a collection a plugin it requires shares ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). Another
     plugin's action or unshared collection, a repeat or anything else is refused at load; an action SHADE does not know
     is refused once the catalog is registered, and the whole load is undone.
   - **Grantable core actions** (`PLUGIN_GRANTABLE_CORE_ACTIONS`): `content.read` (was `site.read`), `media.read`,
     `media.upload`, `media.update` and `rebuild.request` (was `deploy.request`). Publishing and deleting entries
     of any collection but forms (core's, the plugin's own, a required plugin's shared ones) are grantable: the content
     services are for them.
   - **Never grantable** (`isForbiddenToPlugins`), refused by the loader and by `can` whatever was set:
     - everything under `team.`, `roles.`, `tokens.`, `audit.`, `errors.` and `plugins.`;
     - `settings.read`, `settings.update`, `private.read` and `users.roles` (giving user roles);
     - the forms collection, `collections.forms.*` (the submissions' actions once the form builder moves to the forms
       plugin, [0010](0010-services-shade-gives-plugins.md)): its read lists and exports every visitor's form
       submissions (personal data, otherwise behind `private.read`), its delete removes them, and its update changes
       where a form's notifications go;
     - the rest of MCP's forbidden list ([0006](0006-accounts-roles-and-permissions.md)): `media.delete`,
       `releases.read`, `releases.manage`, `rebuild.read`, `rebuild.trigger` and `build.report` (was `deploy.read`,
       `deploy.trigger` and `deploy.report`). Of that list only `media.upload` and `rebuild.request` are grantable
       (`PLUGIN_GRANTABLE_MCP_FORBIDDEN`), each with consent words of its own; `loader.test.ts` checks that the rest
       stays refused.
   - A plugin's `permissions.grants` cannot grant to the `plugin` role (one plugin cannot grant every plugin), and
     `registerActions` refuses it; a collection's `access` has no `plugin` key.
   - Untrusted plugins have no `uses`: their reach is their capabilities.
5. **Consent words say all a grant allows** (`pluginUseText`), in English and Dutch, under "Acts on its own, in its
   background work, its data sources and its routes for visitors and for anyone, and may then …" (the words name
   visitors as written; for users once the users PR rewords them): a text per grantable
   core action, per collection verb with the collection's name (and whose collection it is when shared: "Read Shelf
   items, drafts included (shared by the shelf plugin)"), and one for the plugin's own actions. `media.update` also
   replaces and crops files ("Change media in the library: replace and crop its files, and edit alt text, focal point
   and name"); `content.read` (was `site.read`) reaches the published site's entries and settings, data sources and
   what is scheduled to publish; `media.upload` is "Upload images, PDF files and fonts to the media library";
   `rebuild.request` (was `deploy.request`) is "Ask for a new build of the site and the other frontends after a change
   of its own". `uses-words.test.ts` pins them all, in both languages.
6. **The plugin actor.** `Actor.role` includes `'plugin'` (`shade/kernel/actor.ts`). A plugin's work that no team
   member started runs as `pluginActor(name)`:
   `{ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:<name>', plugin: name }`.
   - **Its schedules**: the kernel's `Scheduler` (the worker container role) gives a plugin's schedule its own actor,
     whatever the context factory gives: it makes the schedule's context with `asPlugin`, on the run's
     transaction, so a schedule is a recorded plugin context too; core's own schedules (retention, email retries, media
     clean-up, scheduled publish, alerts) act as the system actor ([0006](0006-accounts-roles-and-permissions.md) point 14), which holds only
     `SYSTEM_ACTIONS`; a scheduled publish acts as the editor who scheduled it. Queued jobs (the `queue` capability, to be built) run
     as the plugin the same way.
     `SYSTEM_ACTOR_ID` lives in the kernel (`shade/kernel/actor.ts`).
   - **Its public and user routes**: the dispatcher (`apps/api/src/http/controllers/plugins.ts`) sets the plugin's
     actor. On a user route the user is no actor (`request.user`, was `request.visitor`;
     [0011](0011-visitors-routes-and-groups.md)).
   - **Its payment handlers** (`payments.onStatus`) and **form deliveries** act as the plugin itself (`asPlugin`,
     `shade/kernel/context.ts`): a provider's webhook, or a status passed on when the plugin is switched on again, is
     nobody's doing, not the admin's who switched it on.
   - **Session and token routes, and hooks a team member caused**, act as the team member, token or system that caused
     them, with their own rights. A plugin's grants never add to a team member's.
   - **Another plugin's hook**: when plugin A acts as itself (its schedule writes a post), plugin B's hook for it acts
     as B, with B's own grants, audited as `plugin:B` (`forPlugin` swaps a foreign plugin actor for the hook's own). A
     plugin never acts with another plugin's grants.
   - **Its data sources** run with the context of whoever asked (a read token, the preview, a team member), through
     `forPlugin`. A source that needs the plugin's own grants asks with the SDK's `actAsPlugin(ctx)`. Its read models run
     as the plugin's reader, reading only ([0013](0013-website-editing-is-an-official-plugin.md)).
   - **The context helpers' names** (naming pull request 12, [0004](0004-the-code-and-the-api.md) point 18):
     `forPlugin` runs plugin code for whoever caused the event, with their rights (was `asPlugin`), and `asPlugin`
     acts as the plugin's own actor (was `asPluginItself`). The two swapped in one change.
   - **Personal data sources, guards and `onEnable`/`onDisable`** get the caller's context unchanged: the admin who
     looks up, erases or exports, opens the turn-off flow or switches the plugin (or the user's own context for their
     export).
   - **Which plugin a context is for is core's record, not `ctx.plugin`**, which a plugin's code could set on a context
     of its own making. `forPlugin` and `asPlugin` record each context they make, with its plugin, in a
     module-level `WeakMap`, and `pluginOfContext(ctx)` reads the nearest one along the prototypes (so a transaction's
     context derived with `Object.create(ctx, { db: { value: tx } })` is still the plugin's). `actAsPlugin` throws for a
     context core did not make (a copy, or one made up) and for one whose `ctx.plugin` differs from the record.
     `getPluginSettings` gives the settings of the recorded plugin only, FORBIDDEN on any other, with no fallback to
     `ctx.plugin` (old 0055 still let it fall back on a context core made for no plugin; the code no longer does).
     Core's own code reads settings with `readPluginSettings`, which is not in the SDK. A plugin's MCP tools get no
     plugin context and read no settings today (old 0050).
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
   name one: it declares the `forms` capability (was `formSubmissions`) and `forms: { onSubmission(ctx, submission) }`,
   and an admin connects specific forms to it on the Form submissions screen (`connectFormPlugin`,
   `disconnectFormPlugin`, audited as `forms.connect` and `forms.disconnect`; `plugins.manage`, not
   `collections.forms.update`, because connecting sends visitors' personal data to a plugin; team members see which
   plugins receive a form and get no controls). The delivery itself (in the background, as the plugin, 10 seconds per
   handler, the delivery log, sending a failed one again, forgetting connections on uninstall) is the forms intake's
   ([0010](0010-services-shade-gives-plugins.md)). A plugin sees the submissions of the forms connected to it, never the
   others, the forms' notification addresses or the inbox; what it keeps of one is personal data it registers.
10. **What this is not.** The SDK is a contract, not a sandbox ([0007](0007-trusted-and-untrusted-plugins.md)). A
    trusted plugin can do anything the API's process can: it could import core's files or make up an actor of its
    own. The declaration and `uses` make the honest path the easy one and show the admin what the plugin says it does;
    they do not stop trusted code that sets out to do more. Core's record of the contexts it made keeps the SDK's own
    calls from taking a plugin's word for which plugin it is; it is no wall against code that reaches past the SDK. For
    untrusted plugins the declaration is enforced at the gate. So for outgoing calls (23 October 2026): what is
    enforced is every call through `pluginFetch` and every untrusted plugin's `fetch`; what is a convention is that a
    trusted plugin uses `pluginFetch` at all. `shade-plugin build` warns when a plugin's own code calls the global
    `fetch` or imports Node's network modules, and the approval checks list them for an admin, but neither stops it.

## Rejected alternatives
- **Jobs (now schedules) as the system admin, routes with no actor.** A plugin's own work had every right or none.
  Replaced by the plugin actor with exactly its `uses`.
- **A plugin role that plugins grant to each other** (`permissions.grants.plugin`, `access.plugin`): one plugin would
  grant every plugin.
- **A consent that says only that the plugin can do anything.** True for trusted plugins, but it hides what a plugin
  does when nobody is signed in, and to whom it reaches; the consent lists the declaration as well.
- **Capabilities in two or three lists** (the sandbox's, the signed abilities, `adminPlaces`). Two consent screens to
  keep apart, and nothing to say what a capability means for each kind. One declaration, with "allowed for".
- **Granting `collections.forms.*` for leads.** It reaches every submission and where notifications go; plugins get the
  forms an admin connects instead.
- **Team members with the editor role connecting forms to plugins** (`collections.forms.update`). Sending personal
  data to a plugin is for who decides which plugins run; relaxing it later means a forms action admins can put in a
  custom role, still outside the plugins' grants.
- **Counting a plugin's refusals for the accounts' alert.** Anyone could raise it through a public route.
- **Trusting `ctx.plugin`.** A plugin's code can set it; core keeps its own record.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A package gaining user identity, users' data or new routes without the admin knowing | The consent lists the signed declaration; installing needs consent to all that is new | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only with consent to what it can do, and asks again when an update can do more (decision 0008)", "takes effect after a restart: listed as waiting until this process runs that version"; e2e `plugins-packages.spec.ts`: "a package installed with full access runs on the instance, and an update waits for a restart" |
| A package whose declaration hides what its code does | The signature covers the declaration; the build refuses a manifest that needs more; at start a manifest that does more is left out, a package built before compared with its signed abilities | `shade/plugin-sdk/test/tools/package.test.ts`: "writes what the plugin can do beyond the admin into the package, covered by its signature (decision 0008)", "refuses a manifest whose parts need a capability it does not declare, naming it (decision 0008)"; `shade/test/kernel/plugins/capabilities.test.ts`: "reads an old package's abilities and an old sandbox package's capabilities as the same capabilities"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest can do more than its signed list of abilities says"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, so the API refuses to load it" |
| A declaration with a kind this SHADE cannot show | The schema is strict | `packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares"; `capabilities.test.ts`: "refuses a capability or parameter this SHADE does not know" |
| An untrusted plugin taking a capability allowed only for trusted plugins | "Allowed for" checked at load and install | `capabilities.test.ts`: "refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin", "refuses schedule, process, queue, files, webhooks, live, notify, payments, users, rebuild and forms in a sandbox package", "refuses user or token routes in http for an untrusted plugin, and keeps public and session routes", "lets an untrusted plugin read content and email the instance's admins, and nothing more of either"; `shade/test/features/plugin-manager/server/capabilities.test.ts`: "installs readme-cards untrusted with its process capability skipped, and its routes working"; `shade/test/kernel/plugins/loader.test.ts`: "refuses every part an uploaded plugin may not have, not only the ones listed once", "refuses processes in an untrusted plugin, as a part and as a capability (decision 0010 point 16)" |
| A trusted plugin calling a host it did not declare through the SDK | `pluginFetch` refuses undeclared hosts, plain http and other ports, checks every redirect, and counts each refusal for the plugin | `shade/test/features/plugin-manager/server/network.test.ts`: "refuses an undeclared host, http and another port, counted for the plugin", "follows a redirect only to what it may call, checking every hop", "refuses a plugin without the network capability, or with it switched off, counted; and any context core did not make for a plugin" |
| A trusted plugin's call reaching the server's own network (cloud metadata, the database, Redis), by an address, a DNS answer or DNS rebinding | Every address a host resolves to must be public, in IPv4 and IPv6, mapped, decimal and octal forms included; the connection goes to the address checked | `network.test.ts`: "refuses internal IPv4 and IPv6 addresses, mapped, decimal and octal forms, and a DNS answer pointing inside"; `shade/test/kernel/outbound.test.ts`: "refuses internal addresses written as IPv4, IPv6, mapped, decimal, octal and hexadecimal", "refuses a host whose DNS answer points inside, even when another of its addresses is public", "resolves once and connects to the address it checked, so DNS rebinding cannot swap it", "knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included" |
| A setting turned into a way out | Only the origin of a `fromSettings` setting's current value, read at every call; an internal address only for the site runner's `/rebuild` when the plugin asks, never after a redirect | `network.test.ts`: "allows a setting's host at call time, as the admin changes it", "lets only the site runner's /rebuild from a setting be internal, when asked" |
| An optional capability the admin left off used anyway | SHADE refuses what it gives while it is off, counted for the plugin | `shade/test/features/plugin-manager/server/capabilities.test.ts`: "refuses what a skipped capability gives, with the reason, counted for the plugin", "switches an optional capability on without asking again when nothing widens" |
| An untrusted plugin calling what it was not given | Every bridge call checked against what the admin approved | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "lets the plugin call only what it was given"; `apps/api/test/sandbox/host.test.ts`: "keeps the plugin inside: no environment, no capabilities it was not given, only its own hosts over https" |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit ([0011](0011-visitors-routes-and-groups.md)), and the plugin may only do what it declared and the admin agreed to | `apps/api/test/http/controllers/plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A plugin's schedule or public route doing more with core's content than agreed | `can` gives a plugin actor exactly its `uses` | `loader.test.ts`: "gives the plugin’s actor exactly its uses: nothing by default, nothing another plugin declared"; `shade/plugin-sdk/test/server.content.test.ts`: "refuses a plugin’s actor without the grant and allows it with the grant"; `apps/api/test/http/controllers/plugins.actor.test.ts`: "lets it write what its uses list, audited with the plugin’s name, and refuses what they do not (403)" |
| A schedule keeping an admin's rights | The `Scheduler` replaces the factory's actor | `shade/test/kernel/schedules/scheduler.test.ts`: "hands a plugin's schedule its own actor whatever the context factory gives, and core's schedules the factory's (decision 0008)"; `plugin-actor.test.ts`: "runs its job as the plugin’s actor though the API hands jobs the system admin, so a job may not do more than uses list" |
| A public or user route running as nobody or as an admin | The dispatcher sets the plugin's actor | `plugin-actor.test.ts`: "runs a public route as the plugin’s own actor, not as nobody and not as an admin", "runs a user route as the plugin’s actor too; the user is still no actor" |
| A payment handler running as nobody, or as the admin who switched the plugin on | `asPlugin` | `shade/test/features/payments/server/payments.test.ts`: "follows the provider on webhooks and tells the plugin each change once, as the plugin itself", "passes on a status that came in while the plugin was off as the plugin itself, not as the admin who switched it on" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only the recorded plugin's actor | `content.test.ts`: "lets a data source read with the plugin’s own grants through actAsPlugin, and with nothing more" |
| A plugin's code naming another plugin in a context of its own making, to use its grants or read its settings | Core records the contexts it makes (`pluginOfContext`) | `content.test.ts`: "never lets a plugin’s code pick the plugin actAsPlugin acts as"; `shade/test/features/plugin-manager/server/plugins.test.ts`: "keeps secrets encrypted and never sends them back" (the spread, the missing name and the bare `{ db, vault }`) |
| Plugin B's hook using plugin A's grants, audited as A | `forPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin when a plugin acting as itself caused it, else as the caller (decision 0008)"; `content.test.ts`: "runs another plugin’s hook as that plugin, with its own uses and its own name in the audit log" |
| A plugin lifting a team member above their rights in a session route or hook | Those keep the team member's actor | `content.test.ts`: "keeps an editor to their own rights in the plugin’s code: the plugin’s grants never add to them" |
| A manifest asking for admins' actions, forms, or the rest of MCP's forbidden list | Refused at load; `can` refuses them whatever was set | `loader.test.ts`: "can never grant what stays with admins: users, roles, tokens, settings, plugins, the logs, forms, the rest of MCP’s forbidden list"; `shade/test/kernel/permissions.test.ts`: "hold exactly what their plugin was granted, and never what stays with admins" |
| A grant of another plugin's action or unshared collection, an undeclared own action, or an unknown action | Refused at load; the load is undone | `loader.test.ts`: "refuses another plugin’s actions, undeclared own actions, repeats and what is not a list", "grants core’s collections and the plugin’s own, never another plugin’s", "refuses an action SHADE does not know at load, and keeps the plugins loaded before", "grants a required plugin’s shared collections, never one it does not share, nor any of a plugin not required" |
| One plugin granting every plugin | The loader and `registerActions` refuse grants to the plugin role | `loader.test.ts`: "refuses default grants to the plugin role: no plugin grants every plugin"; `permissions.test.ts`: "are never given actions through a plugin's or a collection's default grants" |
| A plugin uploading media, publishing and deleting entries, or rebuilding the site without the admin knowing | Only with the grant in its signed `uses`, each worded on the consent; audited as `plugin:<name>` | `content.test.ts`: "uploads media as the plugin itself only with media.upload, and reads the library only with media.read", "publishes and deletes pages as the plugin itself only when its uses list them"; `shade/test/features/publishing/server/rebuild.test.ts`: "needs deploy.request in the uses of the plugin’s own actor, and refuses a read token and no actor"; `shade/test/features/plugin-manager/server/packages.uses-words.test.ts`: "words uploading media, and publishing and deleting any collection’s entries, plainly (decided with Dimitri)" |
| A consent that says less than a grant allows | Each grant's words say what it reaches | `uses-words.test.ts`: "says all a grant allows: media.update replaces and crops files, content.read reaches data sources and schedules", "words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch" |
| An update quietly gaining grants, form submissions or user roles | Each is in the signed list; the consent marks what is new and asks again | `packages.test.ts`: "asks again when an update's own actor may do more (decision 0008)", "lists receiving form submissions on the consent, and asks again when an update starts to (decision 0010)", "asks again when an update adds a user role, an ability of one, or widens what a role can give (decision 0011)"; `shade/test/features/users/server/manifest.test.ts`: "lists the roles on the consent, one line per scope, ability and canGive, so an update that widens them asks again" |
| Code doing more with grants or form submissions than its signed list | Left out at start | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more than its signed list (decision 0008)", "lists receiving form submissions, and refuses code that receives them when its signed list does not say so (decision 0010)" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on and the shared collections it uses | `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0009)"; e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins and the shared collections it uses, and it is left out at start while the other is missing (decision 0009)" |
| An update quietly adding places in the admin, or code showing in more places than listed | Listed for information, signed, checked at start | `packages.test.ts`: "lists where an update shows in the admin for information, and asks nothing again for it (decision 0009)", "lists where it shows in the admin, and finds the places its signed list leaves out (decision 0009)"; `plugin-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says (decision 0009)"; `shade/test/features/plugin-manager/server/admin-parts.test.ts`: "asks no new consent: its parts run in the admin with the editor’s own rights, so they are no ability" |
| A person passing their work off as a plugin's, or an account given the plugin role | `actor_plugin` from the role; `TeamMemberName` refuses `plugin:`; `TeamRole` refuses `plugin` | `shade/test/features/team/server/team.test.ts`: "never lets a person pass as a plugin: no "plugin:" names, and the audit log marks a plugin by its role (decision 0008)"; `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0006)" |
| A plugin actor getting into services meant for any signed-in user | `assertSignedIn` refuses the plugin role | `team.test.ts`: "refuses a plugin acting as itself where any signed-in user may go (decision 0008)"; `shade/test/features/publishing/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin has no review queue) |
| Anyone raising the accounts' alert through a public route | A plugin's refusals are counted per plugin | `apps/api/test/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert (decision 0008)" |
| A broken or pushed plugin refused unseen | The `plugin-refusals` rule | `shade/test/features/errors/server/alerts.test.ts`: "raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0008)", "counts a plugin’s refusal reported from its job or hook for that plugin", "skips the plugin refusal rule when an admin switched it off" |
| A plugin receiving form submissions it was never given, or connecting itself | Only forms an admin connected; `plugins.manage`; never a plugin itself | `shade/test/features/forms/server/deliveries.test.ts`: "sends a plugin nothing of a form that is not connected to it", "connects only a plugin that can receive submissions, only by an admin, never a plugin itself", "leaves connecting, disconnecting and sending again to admins, not to editors who may change forms"; e2e `forms.spec.ts`: "shows an editor which plugins receive a form, and leaves connecting them and sending again to admins" |
| A submission handler running with more than the plugin's grants | It runs as the plugin's own actor | `deliveries.test.ts`: "sends each submission of a connected form once, as the plugin itself, with its fields" |
| Writes that cannot be traced to a plugin | Core's services audit them with `plugin:<name>` and `actor_plugin` | `content.test.ts`: "audits every write with the plugin’s name, through core’s own validation" |
| An untrusted plugin asking for grants or form submissions | Not parts it may have | `loader.test.ts`: "leaves uses to plugins with full access: an uploaded plugin may not declare them (platform plan, rule 3)", "leaves form submissions to plugins with full access, and needs an onSubmission function (decision 0010)" |

## Consequences
- The consent screen and the Plugins page read one declaration for both kinds of plugin: the manifest part and its
  schema, "allowed for" per capability, optional capabilities and the generated screens are built, and the abilities
  list, the sandbox's capabilities and the manifest's `services` are migrated into it. Packages built before keep
  loading while their manifests declare nothing beyond their lists.
- The official plugins' schedules, public routes and payment handlers use their own tables, settings and core's
  capabilities (email, payments, calendars), which check no permission, so most need `uses: []`. Their audit entries say
  `plugin:<name>` instead of "System".
- A plugin may upload media, publish and delete entries, and ask for rebuilds as itself, when its `uses` list them and
  the admin agreed.
- `rebuild.request` (was `deploy.request`) is grantable (the website plugin's `requestRebuild` needs it); MCP still
  never reaches it.
- A plugin's code that copies its context (`{ ...ctx }`) cannot call `actAsPlugin` with the copy; deriving one with
  `Object.create(ctx, …)` still works.
- The capabilities still to be built ([0010](0010-services-shade-gives-plugins.md),
  [0002](0002-an-instance-anywhere-docker-runs.md)) join the declaration as each is built.

## Revisit when
- A capability is needed that the declaration can't parameterise.
- `content.read` (was `site.read`) proves too wide for a grant (it reaches settings, data sources and scheduled
  publishes): split it.
- Connecting forms to plugins should be possible for team members with the editor role: a forms action of its own,
  outside the plugins' grants.
