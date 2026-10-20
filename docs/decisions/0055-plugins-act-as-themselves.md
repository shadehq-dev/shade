# 0055 — Plugins act as themselves, with permissions they declare

**Status: Accepted, amended by [0070](0070-visitor-groups-declared-by-plugins.md)** (October 2026). Step 3 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0050](0050-plugin-sdk-surface.md) and [0054](0054-error-log-and-security-alerts.md).
Becomes Accepted when the step lands. The choices this step first made the safer way were decided by Dimitri on 18
October 2026 (see "Decided with Dimitri").

**Amended by** [0070](0070-visitor-groups-declared-by-plugins.md) (point 3: the consent lists the plugin's visitor groups and their abilities beside its grants; only admins give visitor groups in the admin, `visitors.groups`, which a plugin can never be granted).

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
     them with the SDK's `actAsPlugin(ctx)`: the context of the plugin's own actor, never another plugin's
     (`plugin-sdk/server.ts`).
   - **Which plugin a context is for is core's record, not `ctx.plugin`.** `ctx.plugin` is only a property, which a
     plugin's code can set on a context of its own making (`Object.create(ctx, { plugin: { value: 'other' } })`,
     `{ ...ctx, plugin: 'other' }`). `asPlugin` and `asPluginItself` record each context they make, with its plugin,
     in a module-level `WeakMap` (`platform/context.ts`), and `pluginOfContext(ctx)` reads it: the nearest context
     core made along the prototypes, so one derived with `Object.create(ctx, { db: { value: tx } })` (a
     transaction's) is still the plugin's. `actAsPlugin` throws for a context core did not make (a copy, or one made
     up) and for one whose `ctx.plugin` differs from the record. `getPluginSettings` gives the settings of the
     recorded plugin only, whatever `ctx.plugin` says, and falls back to `ctx.plugin` only on a context core made for
     no plugin. A plugin's jobs get such a context too (`startPluginJobs` makes it with `asPluginItself`, on the
     job's transaction).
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
     - the rest of MCP's forbidden list (`MCP_FORBIDDEN_ACTIONS`): `media.delete`, `redirects.*`, `releases.*` and
       `deploy.*` as well. Only `media.upload`, `collections.pages.publish` and `collections.pages.delete` of it are
       grantable (`PLUGIN_GRANTABLE_MCP_FORBIDDEN`, decided with Dimitri), each with consent words of its own
       (`loader.test.ts` checks that the rest of the list stays refused).

     The core actions left are `site.read`, `media.read`, `media.upload`, `media.update` and `theme.read`.
     Publishing and deleting entries of any other collection but forms (posts, pages, the plugin's own) are grantable:
     the content services are for them.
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
     site's pages, entries and settings, redirects, data sources and what is scheduled to publish. `media.upload` is
     "Upload images, PDF files and fonts to the media library", `collections.pages.publish` "Publish and unpublish the
     site's pages: this changes what visitors see and starts a new build of the site" and `collections.pages.delete`
     "Delete the site's pages for good, with their earlier versions" (in Dutch too; `uses-words.test.ts` pins them
     all, in both languages);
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
6. **A plugin actor's refusals are counted per plugin**, never for the accounts' alert (0054). A refusal of a plugin
   acting as itself carries the plugin (`permissionRefused`, `refusedPlugin`, `platform/errors.ts`); the API's error
   handler counts it in `plugin_refusals` per plugin and hour (`countPluginRefusal`, `features/errors/server/errors.ts`;
   migration `0003_errors_plugin_refusals`), and so does `recordError` when a plugin's job or hook failed on one. A
   new alert rule, `plugin-refusals` (`features/errors/server/alerts.ts`), raises an alert naming the plugin when one
   plugin is refused **10 or more times within an hour** (`PLUGIN_REFUSAL_SURGE`): throttled to one alert and one
   email per hour like every rule, switched on and off in Settings like them, kept and purged with the other
   refusals. It is about no account (`actor_ids` stays empty). The accounts' rule, `permission-refusals`, still
   counts accounts only: anyone on the internet can make a public route try what its `uses` leave out, so a plugin's
   refusals must never raise the alert "an account that …". They can raise the plugin's own, which says a plugin is
   broken or being pushed; it is throttled like the others, so it cannot flood the admins' inboxes.
7. **Form submissions for plugins.** Forms are made by admins at runtime, so a plugin cannot name one in its manifest:
   - a plugin that can receive submissions has `forms: { onSubmission(ctx, submission) }` (the forms slot,
     `features/forms/server/plugin-slot.ts`), a new kind in the signed abilities list, `formSubmissions`
     (`onSubmission`), which `shade-plugin build` writes into the package and the install consent words "Can receive
     the submissions of forms you connect to it" ("Kan de inzendingen ontvangen van formulieren die je eraan
     koppelt"); an update that adds it asks again. Uploaded plugins may not have it;
   - on the Form submissions screen, an **admin** connects specific forms to such a plugin and disconnects them
     (`connectFormPlugin`, `disconnectFormPlugin`, `features/forms/server/deliveries.ts`, audited as `forms.connect`
     and `forms.disconnect`; table `form_plugin_connections`, migration `0004_forms_plugin_connections`). That is the
     consent per form. The permission is `plugins.manage`, not `collections.forms.update` (see "Decided with
     Dimitri"): an editor who may change forms sees which plugins receive a form's submissions, and the screen shows
     them no controls to change it. A plugin without the ability cannot be connected;
   - when a visitor submits a connected form, the submission is stored and committed and the visitor gets their
     answer; each connected plugin's handler then runs **in the background** (`sendSubmissionToPlugins`, not awaited
     by `submitForm`), side by side, as the plugin's own actor (`asPluginItself`) with the submission's fields
     (`PluginFormSubmission`, exported by the SDK): the form's id and name, each field's id, label and value, the
     page, the consent and when. A handler has **10 seconds** (`SUBMISSION_HANDLER_TIMEOUT_MS`); one that takes longer
     is recorded as failed, with "The plugin did not answer within 10 seconds" in the error log. A handler can't be stopped once it runs: one that
     timed out may still have finished, so sending it again can give the plugin the submission twice, and a
     plugin's handler should treat a submission it already has as done (by its id). The API waits for
     the deliveries under way before it closes (`settleFormDeliveries`);
   - each delivery is a row of `form_submission_deliveries` (gone with the submission): `sending` while its handler
     runs, then `delivered` or `failed`. A `sending` row a minute past the timeout was cut off (the process stopped)
     and counts as failed;
   - a failing handler never loses the submission: the error goes to the error log (source `hook`, scope
     `forms.onSubmission`, decision 0054), the delivery is recorded as failed, and the submission's row offers an
     admin to send it to the plugin again (`resendFormSubmission`, `plugins.manage`, audited as `forms.resend` with
     whether it got through). Only a failed delivery can be sent again: a submission never sent to the plugin (one
     from before it was connected: connecting is no consent for those) is NOT_FOUND, one it received or one being sent
     is CONFLICT. The resend claims the delivery with a conditional update (`failed` → `sending`) before it calls the
     handler, so two resends at once deliver it once. A plugin that is off receives nothing (its delivery fails) and
     can be sent the submission again once it is on;
   - **uninstalling a plugin forgets its forms**: in `uninstallPlugin`'s transaction, through the forms part's front
     door (`forgetFormPlugin`, `features/forms/server/index.ts`), its connections go, with its deliveries that did not
     get through; what it did receive stays on the submissions' record. The uninstall's audit entry says how many
     (`formConnections`, `failedDeliveries`). Installed and switched on again, it receives nothing until an admin
     connects it to a form again;
   - whatever a plugin keeps of a submission is personal data it must register in its `personalData`; the loader
     already refuses tables referring to visitor accounts without one. Plugins never get `collections.forms.*`
     grants: a plugin sees the submissions of the forms an admin connected to it, never the others, the form's
     notification addresses or the inbox.

## Decided with Dimitri
Choices this step first made the safer way, decided by Dimitri on 18 October 2026:
- **MCP's forbidden list.** `media.upload`, `collections.pages.publish` and `collections.pages.delete` become
  grantable to plugins, each with plain consent words in English and Dutch (point 3). The rest of MCP's list stays
  refused (point 2).
- **Collections.** A plugin's grants reach core's collections and its own. Reaching another plugin's collections
  comes with platform step 5: a plugin may then be granted the collections of the plugins it declares it requires
  (`requires`), and only those the required plugin marks as shared; the consent names both plugins. Decided now, to
  be built in step 5: nothing of it is built in this step, and until then another plugin's collection stays refused at
  load.
- **Forms.** `collections.forms.*` stays never grantable. Plugins get form submissions another way: the forms an
  admin connects to them (point 7), because leads matter now.
- **Who connects forms to plugins: admins only**, the safer choice; it can be relaxed later. Connecting, disconnecting
  and sending a submission again need `plugins.manage`, not `collections.forms.update`: connecting sends visitors'
  personal data to a plugin, which is for whoever decides which plugins run, as installing one was. `plugins.manage`
  rather than a new forms action because it already is what that takes: only admins hold it, no custom role can
  (`plugins.` stays with admins, decision 0036) and no plugin can be granted it (`plugins.` is never grantable,
  point 2). Relaxing it later means a new action of the forms part (such as `forms.plugins`) that admins can put in a
  custom role, still outside the plugins' grants.
- **Refusals for alerts.** Counted per plugin, with an alert of its own naming the plugin at 10 refusals within an
  hour (point 6).

Still open, not among the answers: **`site.read`** stays grantable with words that say what it reaches;
`redirects.read` stays refused on its own (it is MCP's), though `site.read` lists the public redirects.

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
  lists". Public routes likewise. Point 5: the abilities list gains `uses` and `formSubmissions`.
- **0054**: the alert "Many refused actions by one account" counts accounts only; a plugin acting as itself is counted
  per plugin instead, for a new rule, `plugin-refusals`, at 10 within an hour (point 6). 0054's signals, rules,
  numbers and retention list it.
- **0012** (the form builder): a form's submissions may also go to the plugins an admin connects to it (point 7),
  next to its notification addresses.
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
- A plugin actor's permission refusals are answered (403) and counted for the plugin's own alert, never the
  accounts' (point 6). The refusal's message names the plugin.
- A plugin may now upload media and publish and delete the site's pages as itself, when its `uses` list them and the
  admin agreed to them on the consent.
- Plugins can take leads: a plugin with `forms.onSubmission` receives the submissions of the forms an admin connects
  to it (point 7). `lead-probe` is a new fixture of core's tests, installed in the browser tests: it receives
  submissions and fails one once.
- Another plugin's collections stay closed until platform step 5 (see "Decided with Dimitri").
- The e2e packages (`e2e/fixtures/dev-probe-*`) were rebuilt and signed with a new key (`PACKAGE_TEST_KEY`); 0.0.3
  declares `collections.posts.read` and `media.update`, so its consent lists them and asks again.
- `content-probe` is a new fixture of core's tests: a plugin that reads and adds posts as itself in its public and
  visitor routes and its job.
- `sdk.test.ts` lists the eleven new names (`actAsPlugin` among them); the SDK also exports the type
  `PluginFormSubmission`. The plugins guide describes `uses`, the content services, `actAsPlugin` and `forms`.
- A plugin's code that copies its context (`{ ...ctx }`) can no longer call `actAsPlugin` with the copy; deriving one
  with `Object.create(ctx, …)` still works. None of the official plugins calls `actAsPlugin` yet.
- A form's plugins receive its submissions a moment after the visitor's answer, not before it: the submissions
  screen may show a delivery as "sending" until the handler is done. Editors no longer connect plugins to forms.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A plugin's job or public route doing more with core's content than the admin agreed to | `can` gives a plugin actor exactly its `uses`; nothing by default | `loader.test.ts`: "gives the plugin's actor exactly its uses …"; `plugin-sdk/content.test.ts`: "refuses a plugin's actor without the grant …"; `apps/api/src/routes/plugin-actor.test.ts`: "lets it write what its uses list … refuses what they do not (403)" |
| A job keeping an admin's rights | `startPluginJobs` replaces the factory's actor with the plugin's | `loader.test.ts`: "hands a plugin's job its own actor …"; `plugin-actor.test.ts`: "runs its job as the plugin's actor …" |
| A payment handler running as nobody, or as the admin who switched the plugin on | `asPluginItself` gives it the plugin's own actor | `payments.test.ts`: "… tells the plugin each change once, as the plugin itself", "passes on a status that came in while the plugin was off as the plugin itself, not as the admin who switched it on" |
| A data source reading more than its plugin's grants, or as another plugin | `actAsPlugin` gives only the recorded plugin's own actor, which holds exactly its `uses` | `plugin-sdk/content.test.ts`: "lets a data source read with the plugin's own grants through actAsPlugin, and with nothing more" |
| A plugin's code naming another plugin in a context of its own making, to act with its grants or read its settings (`Object.create(ctx, { plugin: … })`, `{ ...ctx, plugin: … }`) | Core records the contexts it makes (`pluginOfContext`): `actAsPlugin` refuses a context it did not make or whose `ctx.plugin` changed; `getPluginSettings` goes by the record | `plugin-sdk/content.test.ts`: "never lets a plugin's code pick the plugin actAsPlugin acts as"; `plugins.test.ts`: "keeps secrets encrypted …"; `loader.test.ts`: "hands a plugin's job its own actor …" |
| Plugin B's hook using plugin A's grants, and being audited as A, when A's own work fires it | `asPlugin` swaps a foreign plugin actor for B's own | `loader.test.ts`: "runs another plugin's hook as that plugin …"; `plugin-sdk/content.test.ts`: "runs another plugin's hook as that plugin, with its own uses and its own name in the audit log" |
| A manifest asking for admins' actions (users, roles, tokens, settings, theme, plugins, the logs, deploys) or the rest of what MCP never reaches (deleting media, redirects, releases) | `pluginUseProblem` refuses them at load; `can` refuses them for a plugin actor whatever was set | `loader.test.ts`: "can never grant what stays with admins … the rest of MCP's forbidden list"; `permissions.test.ts`: "hold exactly what their plugin was granted …" |
| A plugin uploading media or publishing and deleting pages without the admin knowing | Only with `media.upload`, `collections.pages.publish` or `collections.pages.delete` in its signed `uses`, each worded on the consent; audited as `plugin:<name>` | `plugin-sdk/content.test.ts`: "uploads media as the plugin itself only with media.upload …", "publishes and deletes the site's pages as the plugin itself only when its uses list them"; `uses-words.test.ts`: "words uploading media and publishing and deleting the site's pages plainly …" |
| A plugin reading or exporting visitors' form submissions, deleting them, or redirecting a form's notifications to itself, under consent words about ordinary content | `collections.forms.*` is never grantable | `loader.test.ts`: "can never grant … forms …" |
| A consent that says less than the grant allows | Each grant's words say what it reaches (`media.update` replaces and crops files; `site.read` reaches redirects, data sources and schedules) | `uses-words.test.ts`: "says all a grant allows …"; e2e `plugins-packages.spec.ts` |
| A grant of another plugin's action or collection, an undeclared own action, or an action that does not exist | Refused by `validatePlugin`, the collections slot, or once the catalog is registered (the load is undone) | `loader.test.ts`: "refuses another plugin's actions …", "grants core's collections and the plugin's own, never another plugin's", "refuses an action SHADE does not know at load …" |
| One plugin granting every plugin through `permissions.grants.plugin`, or a collection's `access.plugin` | The loader and `registerActions` refuse it; collections' grants have no plugin role | `loader.test.ts`: "refuses default grants to the plugin role …"; `permissions.test.ts`: "are never given actions through …" |
| An account given the `plugin` role to escape custom roles | The user schemas and the database enum only know `UserRole` | `permissions.test.ts`: "cannot be given to an account …" |
| A person passing their work off as a plugin's in the audit log by naming themselves `plugin:commerce` | The screen shows "Plugin" only from `actor_plugin`, set from the actor's role; `UserName` refuses `plugin:` names | `users.test.ts`: "never lets a person pass as a plugin …" |
| A plugin actor getting into services meant for any signed-in user (own account, the admin's plugin list and files, the review queue) | `assertSignedIn` refuses the `plugin` role | `users.test.ts`: "refuses a plugin acting as itself where any signed-in user may go"; `plugins.test.ts`, `packages.test.ts`, `reviews.test.ts` |
| Anyone on the internet raising the accounts' alert by making a public route try what its `uses` leave out | A plugin actor's refusals are counted per plugin, for its own alert, never per account | `apps/api/src/http/errors.test.ts`: "counts a refusal of a plugin acting as itself for the plugin, never for the accounts' alert …"; `alerts.test.ts`: "raises an alert naming the plugin …" |
| A broken or pushed plugin being refused unseen | The `plugin-refusals` rule alerts every active admin at 10 refusals of one plugin within an hour, throttled, switchable and audited when switched off | `alerts.test.ts`: "raises an alert naming the plugin …", "counts a plugin's refusal reported from its job or hook …", "skips the plugin refusal rule when an admin switched it off", "throttles the plugin-refusals rule …" |
| A plugin reading form submissions it was never given | Only the forms an admin connected to it reach its handler; connecting needs `plugins.manage` and is audited; a plugin actor can never connect itself | `forms/server/deliveries.test.ts`: "sends a plugin nothing of a form that is not connected to it", "connects only a plugin that can receive submissions, only by an admin, never a plugin itself" |
| An editor (or a custom role with `collections.forms.update`) sending visitors' submissions to a plugin, or sending them again | Connecting, disconnecting and sending again need `plugins.manage`; the screen shows editors no controls | `deliveries.test.ts`: "leaves connecting, disconnecting and sending again to admins …"; e2e `forms.spec.ts`: "shows an editor which plugins receive a form …" |
| A plugin, once uninstalled and installed again, still receiving the forms it was connected to, or being sent what failed before | `uninstallPlugin` removes its connections and failed deliveries in its transaction, audited | `deliveries.test.ts`: "forgets a plugin's connections when it is uninstalled …" |
| Sending a plugin submissions from before it was connected, or one it already received, or one twice through two resends at once | A resend needs a failed delivery, claimed with a conditional update before the handler runs | `deliveries.test.ts`: "sends again only what failed …", "delivers once when two people send a failed submission again at the same time", "delivers once when two resends … race …" |
| Plugin code reading another plugin's settings and secrets through a context it copied or built (`{ ...ctx, plugin }`, `{ ...ctx, plugin: undefined }`, `{ db, vault }`) | `getPluginSettings` answers only on a context core made for that same plugin (`pluginOfContext`), and FORBIDDEN on any other; core's own lookups use `readPluginSettings`, which is not in the SDK; plugin tests make a proper context with `pluginContext` from `@shadecms/plugin-sdk/testing` | `plugins.test.ts`: "keeps secrets encrypted and never sends them back" (the spread, the missing name and the bare `{ db, vault }`) |
| A slow or hanging plugin holding up the visitor's answer, or the API | Delivery runs after the answer, in the background, with 10 seconds per handler; a timeout is a failed delivery | `deliveries.test.ts`: "answers the visitor before any plugin, and records a handler that never answers as failed after its timeout" |
| A plugin quietly starting to receive submissions in an update | `formSubmissions` is in the signed list; the consent words it and asks again | `packages.test.ts`: "lists receiving form submissions on the consent, and asks again …", "lists receiving form submissions, and refuses code that receives them …" |
| A failing plugin losing a visitor's submission | The submission is stored and committed first; the error goes to the error log and the submission can be sent again (audited) | `deliveries.test.ts`: "keeps the submission when the handler fails …"; e2e `forms.spec.ts` |
| A submission handler running with more than the plugin's own grants | It runs as the plugin's own actor (`asPluginItself`) | `deliveries.test.ts`: "sends each submission of a connected form once, as the plugin itself …" |
| A plugin lifting an editor above their rights in a session route or a hook | Those keep the editor's actor; the content services check it | `plugin-sdk/content.test.ts`: "keeps an editor to their own rights in the plugin's code …"; `loader.test.ts`: "… else as the caller" |
| An update quietly gaining grants | `uses` is in the signed list; the consent marks what is new and installing needs consent to it | `packages.test.ts`: "asks again when an update's own actor may do more …"; e2e `plugins-packages.spec.ts` |
| A package whose code declares more grants than its signed list | The API leaves it out at start (`unlistedAbilities`) | `packages.test.ts`: "lists what the plugin's own actor may do, and refuses code that does more …" |
| A plugin's writes that cannot be traced | Core's services audit them with `plugin:<name>` and `actor_plugin` | `plugin-sdk/content.test.ts`: "audits every write with the plugin's name …"; `plugin-actor.test.ts` |
| Anyone on the internet using a public route to make the plugin act | The route keeps its rate limit (0053), and the plugin may only do what it declared and the admin agreed to | `plugin-actor.test.ts`: the publish route answers 403 |
| An uploaded plugin asking for grants | `uses` is not one of an uploaded plugin's parts | `loader.test.ts`: "leaves uses to plugins with full access …" |

## What this is not
The SDK is still a contract, not a sandbox (0050, "What this is not"). A trusted plugin runs with full access in the
API's process: it could import core's files or make up an actor of its own. `uses` makes the honest path the easy one
and shows the admin what the plugin says it does on its own; it does not stop code that sets out to do more. Core's
record of the contexts it made (`pluginOfContext`) keeps the SDK's own calls from taking a plugin's word for which
plugin it is; it is no wall against code that reaches past the SDK.
