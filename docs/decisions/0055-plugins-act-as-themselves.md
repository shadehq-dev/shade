# 0055 — Plugins act as themselves, with permissions they declare

**Status: Proposed** (October 2026). Step 3 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0050](0050-plugin-sdk-surface.md). Becomes Accepted when the step lands; the
choices under "Open for Dimitri" are made the safer way until he decides otherwise.

## Context
The plugin SDK could not touch content. For core's data it offered `listPublicEntries`, `itemPathsOf`, `isSitePath`
and `readSiteSettings`; decision 0031 promised "reading and writing entries", but that was never built. A plugin that
wanted to add a post from a job had to reach past the SDK.

Meanwhile the one place a plugin acts on its own had every right: its background jobs ran as the system actor with
the **admin** role (`apps/api/src/bootstrap/runtime.ts`), and its public and visitor routes ran with no actor at all
(`ctx.actor` null), so any permission-checked service refused them and plugins either avoided core's services or made
up an actor of their own. Neither was a decision, only how it was built. Nothing told the admin installing a plugin
what it would do with core's content when nobody was signed in.

## Decision
1. **A plugin actor.** `Actor.role` gains `'plugin'` (`shade/platform/actor.ts`). A plugin's work that no editor
   started runs as `pluginActor(name)`: `{ id: SYSTEM_ACTOR_ID, role: 'plugin', name: 'plugin:<name>', plugin: name }`.
   - **Its jobs**: `startPluginJobs` gives a plugin's job its own actor, whatever the context factory gives; core's
     own jobs (retention, email retries, media clean-up, schedules, alerts) keep the system admin.
   - **Its public and visitor routes**: the dispatcher (`apps/api/src/http/controllers/plugins.ts`) sets the plugin's
     actor. On a visitor route the visitor is still no actor (`request.visitor`, decision 0053).
   - **Its payment handlers** (`payments.onStatus`): a provider's webhook, or the statuses passed on when the plugin
     is switched on again, are nobody's doing, so the handler acts as the plugin itself (`asPluginItself`,
     `platform/context.ts`), not with the webhook's empty actor nor as the admin who switched the plugin on.
   - **Session and token routes, and hooks an editor caused, are unchanged**: they act as the editor, token or system
     that caused the event, with their own rights. A plugin's grants never add to an editor's.
   - **Hooks of another plugin's own work**: when plugin A acts as itself (its job writes a post), plugin B's hook for
     it acts as B, with B's own grants, and is audited as `plugin:B` (`asPlugin` swaps a foreign plugin actor for
     the hook's own). A plugin never acts with another plugin's grants.
   - **Its data sources** run with the context of whoever asked for them (a read token, the preview, an editor),
     through `asPlugin` (`features/data/server/sources.ts`), which sets `ctx.plugin` and swaps only a foreign plugin
     actor. A source that needs the plugin's own grants, such as one listing the plugin's own collection, asks for
     them with the SDK's `actAsPlugin(ctx)`: the context of `ctx.plugin`'s own actor, never another plugin's
     (`plugin-sdk/server.ts`).
   - **Personal data sources, guards and `onEnable`/`onDisable`** get the caller's context unchanged: the admin who
     looks up, erases or exports a person's data, opens the turn-off flow or switches the plugin on or off (or the
     visitor's base context for their own export), with no `ctx.plugin` and their own rights.

   `Role` is now `UserRole` (`admin`, `editor`, `ai`: what an account can have, the `role` enum in the database,
   the Users screens and the user schemas, which refuse `plugin`) plus `plugin`. `SYSTEM_ACTOR_ID` moves into the
   kernel (`platform/actor.ts`); the audit part still exports it.

   A plugin actor is nobody signed in: services any signed-in user may call without an action of their own (their
   own account, the admin's plugin list and package files, the review queue) refuse it (`assertSignedIn`,
   `platform/permissions.ts`).
2. **Grants a plugin declares: `uses`.** The manifest gets `uses: ['collections.posts.read', 'media.read', …]`
   (`PluginUse`). The plugin actor gets exactly those (`setPluginGrants`, checked by `can`), nothing by default:
   `ROLE_PERMISSIONS.plugin` is empty.
   - A use is a core action, an action of one of core's collections or of the plugin's own
     (`collections.<slug>.<verb>`), or one of the plugin's own actions (declared in `permissions.actions`). Another
     plugin's action, another plugin's collection (the collections slot's `validateAll`), a repeat or anything else
     is refused at load.
   - An action SHADE does not know (a collection that isn't there) is refused once the catalog is registered, and the
     whole load is undone, as for any registration that fails.
   - **Never grantable** (`isForbiddenToPlugins`), refused by the loader and by `can` whatever was set:
     - everything under `users.`, `roles.`, `tokens.`, `audit.`, `errors.` and `plugins.`;
     - `settings.read`, `settings.update`, `private.read` and `theme.update`;
     - the forms collection, `collections.forms.*`: its read lists and exports every visitor's form submissions
       (names, addresses, messages: personal data, otherwise behind `private.read`), its delete removes them, and its
       update changes where a form's notifications go;
     - everything in MCP's forbidden list (`MCP_FORBIDDEN_ACTIONS`), so `media.upload`, `media.delete`,
       `collections.pages.publish`, `collections.pages.delete`, `redirects.*`, `releases.*` and `deploy.*` as well
       (`loader.test.ts` checks that the whole list stays refused).

     The core actions left are `site.read`, `media.read`, `media.update` and `theme.read`. Publishing and deleting
     entries of other collections (posts, the plugin's own) stay grantable: the content services are for them. A
     plugin never uploads media as itself; `uploadMedia` works in code running for an editor.
   - A plugin's `permissions.grants` cannot grant to the `plugin` role (one plugin cannot grant every plugin), and
     `registerActions` refuses it; a collection's `access` has no `plugin` key.
   - Uploaded plugins (0034, 0040) may not have `uses`: it is not one of their parts (platform plan, rule 3).
3. **Consent.** `uses` is a kind in the signed abilities list of decision 0053 (`shade/platform/plugins/abilities.ts`):
   - `shade-plugin build` writes it into the package, where the signature covers it;
   - the install consent lists it as "Acts on its own, in its background work, its data sources and its routes for
     visitors and for anyone, and may then …", each grant in plain English and Dutch with its name (`pluginUseText`:
     a text per grantable core action, per collection verb with the collection's name, and one for the plugin's own
     actions).
     The words say all a grant allows: `media.update` also replaces and crops files ("Change media in the library:
     replace and crop its files, and edit alt text, focal point and name"), and `site.read` reaches the published
     site's pages, entries and settings, redirects, data sources and what is scheduled to publish
     (`uses-words.test.ts` pins both, in both languages);
   - an update whose list has a grant the installed version did not have marks it new and needs consent again;
   - at start, the API leaves out a package whose manifest declares a grant its signed list does not
     (`unlistedAbilities`).

   A package built before this step lists no grants; it keeps loading as long as its manifest declares none.
4. **Content services in the SDK** (`shade/plugin-sdk/server.ts`), core's own, so each call checks the permission of
   the context's actor, validates its input, writes in a transaction and is audited:
   - entries: `listEntries`, `getEntry`, `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`, `deleteEntry`;
   - media: `listMedia`, `getMedia`, `uploadMedia`, now exported by media's front door
     (`features/media/server/index.ts`);
   - `actAsPlugin(ctx)`, the context of the plugin's own actor, for a data source that reads with the plugin's
     grants (point 1).

   Core's tables stay out of the SDK (0050).
5. **The audit log names the plugin, by its role, never by a name.** A plugin actor's entries have no actor id, the
   name `plugin:<name>` and the plugin in a column of its own, `audit_log.actor_plugin` (`recordAudit` sets it only
   when the actor's role is `plugin`; migration `0002_audit_actor_plugin`). The audit screen shows "Plugin <name>"
   ("Plugin <name>" in Dutch too) only from that column. A person's name may not start with `plugin:` (`UserName` in
   the user schemas), so nobody can pass their work off as a plugin's where names are shown.
6. **A plugin actor's refusals are not counted** for the security alerts (0054): the API's error handler skips the
   `plugin` role. Anyone on the internet can make a public route try what its `uses` leave out, so counting them
   would let anyone raise alerts, and the alert ("an account that …") is about accounts.

## Open for Dimitri
Choices this step made the safer way, to be confirmed or relaxed (relaxing later breaks no plugin; tightening after
plugins rely on a grant would):
- **MCP's forbidden list, all of it.** The task said anything in `MCP_FORBIDDEN_ACTIONS` can never be granted; the
  plan's own example granted `media.upload`. Chosen: all of MCP's list is refused, `media.upload`,
  `collections.pages.publish` and `collections.pages.delete` included. Relaxing it means taking those three out of
  `PLUGIN_FORBIDDEN_ACTIONS` / `PLUGIN_FORBIDDEN_COLLECTION_ACTIONS` and giving `media.upload` its consent words again.
- **Other plugins' collections.** The plan names core actions; `uses` could have listed any collection's. Chosen:
  core's collections and the plugin's own, never another plugin's.
- **Forms.** Chosen: `collections.forms.*` is never grantable, rather than granted with consent words naming the
  visitors' submissions.
- **`site.read`.** Chosen: it stays grantable with words that say what it reaches; `redirects.read` stays refused on
  its own (it is MCP's), though `site.read` lists the public redirects.
- **Refusals for alerts.** Chosen: not counted (point 6), rather than counted per plugin with an alert of its own.

## Earlier decisions and what changes
- **0050**, point 1: "Plugin code reads and writes core's data through services" now has services behind it. The list
  gains the entry services (`listEntries`, `getEntry`, `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`,
  `deleteEntry`), the media services (`listMedia`, `getMedia`, `uploadMedia`), `actAsPlugin` and the manifest's
  `uses`. Point 3: the system's actions are now told apart from a plugin's own by the actor's role and name, besides
  `SYSTEM_ACTOR_ID`, and in the audit log by `actor_plugin`. Its section "What this is not" stays word for word.
- **0031**, point 1: the promised "reading and writing entries" is delivered. Point 2's "acting as `plugin:<name>`
  with the same permission checks as every other actor" is delivered for trusted plugins; uploaded plugins wait, per
  the platform plan's rule 3.
- **0044**, points 2 and 3: trusted plugins still have full access in the process, and the consent still says so. It
  now also lists what the plugin's own actor may do, so the client sees what it does on its own. Point 3 (uploaded
  plugins) is unchanged.
- **0053**, point 1: "It is not an actor: `ctx.actor` stays null, and a visitor holds no permissions" becomes "The
  visitor is not an actor and holds no permissions; `ctx.actor` is the plugin's own actor, with what its `uses`
  lists". Public routes likewise. Point 5: the abilities list gains `uses`.
- **0054**: the alert "Many refused actions by one account" counts accounts only; a plugin acting as itself is not
  counted (point 6).
- **0036** (custom roles): `plugin` is a role like `ai`. No account can have it, it can't get a custom role, and its
  rights come only from its plugin's declared grants. "Admins and AI users cannot get a custom role" gains plugins.
- **0012** (shared services): a plugin's payment handler acts as the plugin itself, with its `uses`.
- **0034** and **0040**: unchanged. Uploaded plugins keep what they have, including the `ai`-role reader that reads
  published content for `content:read`.
- **Jobs running as admin** (`runtime.ts`) were not a decision, only how it was built. This step replaces it for
  plugins' jobs; core's own jobs keep the system admin.

## Consequences
- The official plugins' jobs, public routes and payment handlers use their own tables, their own settings and core's
  capability services (email, payments, scheduling), which check no permission, so they need no grants: analytics,
  appointments and commerce each need `uses: []` for them, and work unchanged. Their audit entries from those routes,
  jobs and handlers now say `plugin:<name>` (with `actor_plugin`) instead of "System". Their releases need no new
  build for this step. Commerce's product data source makes up an admin actor of its own to read published products;
  a data source is no job or route and keeps its caller's context, so that is commerce's to change in its own
  repository (`uses: ['collections.commerce-products.read']`, plus the read actions of what the products' relations
  bring along, and `actAsPlugin(ctx)` in place of the made-up admin), left for a later step. `pluginActor` stays out
  of the SDK: with it one plugin could name another.
- Hooks run with whoever caused the event, unless that is another plugin acting as itself: then each plugin's hook
  acts as its own plugin, with its own `uses` (point 1).
- A plugin actor's permission refusals are answered (403) and logged nowhere else: not counted for the security alerts
  (point 6). The refusal's message names the plugin.
- The e2e packages (`e2e/fixtures/dev-probe-*`) were rebuilt and signed with a new key (`PACKAGE_TEST_KEY`); 0.0.3
  declares `collections.posts.read` and `media.update`, so its consent lists them and asks again.
- `content-probe` is a new fixture of core's tests: a plugin that reads and adds posts as itself in its public and
  visitor routes and its job.
- `sdk.test.ts` lists the eleven new names (`actAsPlugin` among them); the plugins guide describes `uses`, the
  content services and `actAsPlugin`.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A plugin's job or public route doing more with core's content than the admin agreed to | `can` gives a plugin actor exactly its `uses`; nothing by default | `loader.test.ts`: "gives the plugin's actor exactly its uses …"; `plugin-sdk/content.test.ts`: "refuses a plugin's actor without the grant …"; `apps/api/src/routes/plugin-actor.test.ts`: "lets it write what its uses list … refuses what they do not (403)" |
| A job keeping an admin's rights | `startPluginJobs` replaces the factory's actor with the plugin's | `loader.test.ts`: "hands a plugin's job its own actor …"; `plugin-actor.test.ts`: "runs its job as the plugin's actor …" |
| A payment handler running as nobody, or as the admin who switched the plugin on | `asPluginItself` gives it the plugin's own actor | `payments.test.ts`: "… tells the plugin each change once, as the plugin itself", "passes on a status that came in while the plugin was off as the plugin itself, not as the admin who switched it on" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only `ctx.plugin`'s own actor, which holds exactly its `uses` | `plugin-sdk/content.test.ts`: "lets a data source read with the plugin's own grants through actAsPlugin, and with nothing more" |
| Plugin B's hook using plugin A's grants, and being audited as A, when A's own work fires it | `asPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin …"; `plugin-sdk/content.test.ts`: "runs another plugin's hook as that plugin, with its own uses and its own name in the audit log" |
| A manifest asking for admins' actions (users, roles, tokens, settings, theme, plugins, the logs, deploys) or anything MCP never reaches (uploads, publishing and deleting pages, redirects, releases) | `pluginUseProblem` refuses them at load; `can` refuses them for a plugin actor whatever was set | `loader.test.ts`: "can never grant what stays with admins … MCP's forbidden list"; `permissions.test.ts`: "hold exactly what their plugin was granted …" |
| A plugin reading or exporting visitors' form submissions, deleting them, or redirecting a form's notifications to itself, under consent words about ordinary content | `collections.forms.*` is never grantable | `loader.test.ts`: "can never grant … forms …" |
| A consent that says less than the grant allows | Each grant's words say what it reaches (`media.update` replaces and crops files; `site.read` reaches redirects, data sources and schedules) | `uses-words.test.ts`: "says all a grant allows …"; e2e `plugins-packages.spec.ts` |
| A grant of another plugin's action or collection, an undeclared own action, or an action that does not exist | Refused by `validatePlugin`, the collections slot, or once the catalog is registered (the load is undone) | `loader.test.ts`: "refuses another plugin's actions …", "grants core's collections and the plugin's own, never another plugin's", "refuses an action SHADE does not know at load …" |
| One plugin granting every plugin through `permissions.grants.plugin`, or a collection's `access.plugin` | The loader and `registerActions` refuse it; collections' grants have no plugin role | `loader.test.ts`: "refuses default grants to the plugin role …"; `permissions.test.ts`: "are never given actions through …" |
| An account given the `plugin` role to escape custom roles | The user schemas and the database enum only know `UserRole` | `permissions.test.ts`: "cannot be given to an account …" |
| A person passing their work off as a plugin's in the audit log by naming themselves `plugin:commerce` | The screen shows "Plugin" only from `actor_plugin`, set from the actor's role; `UserName` refuses `plugin:` names | `users.test.ts`: "never lets a person pass as a plugin …" |
| A plugin actor getting into services meant for any signed-in user (own account, the admin's plugin list and files, the review queue) | `assertSignedIn` refuses the `plugin` role | `users.test.ts`: "refuses a plugin acting as itself where any signed-in user may go"; `plugins.test.ts`, `packages.test.ts`, `reviews.test.ts` |
| Anyone on the internet raising security alerts by making a public route try what its `uses` leave out | A plugin actor's refusals are not counted | `apps/api/src/http/errors.test.ts`: "never counts a refusal of a plugin acting as itself …" |
| A plugin lifting an editor above their rights in a session route or a hook | Those keep the editor's actor; the content services check it | `plugin-sdk/content.test.ts`: "keeps an editor to their own rights in the plugin's code …"; `loader.test.ts`: "… else as the caller" |
| An update quietly gaining grants | `uses` is in the signed list; the consent marks what is new and installing needs consent to it | `packages.test.ts`: "asks again when an update's own actor may do more …"; e2e `plugins-packages.spec.ts` |
| A package whose code declares more grants than its signed list | The API leaves it out at start (`unlistedAbilities`) | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more …" |
| A plugin's writes that cannot be traced | Core's services audit them with `plugin:<name>` and `actor_plugin` | `plugin-sdk/content.test.ts`: "audits every write with the plugin's name …"; `plugin-actor.test.ts` |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit (0053), and the plugin may only do what it declared and the admin agreed to | `plugin-actor.test.ts`: the publish route answers 403 |
| An uploaded plugin asking for grants | `uses` is not one of an uploaded plugin's parts | `loader.test.ts`: "leaves uses to plugins with full access …" |

## What this is not
The SDK is still a contract, not a sandbox (0050, "What this is not"). A trusted plugin runs with full access in the
API's process: it could import core's files or make up an actor of its own. `uses` makes the honest path the easy one
and shows the admin what the plugin says it does on its own; it does not stop code that sets out to do more.
