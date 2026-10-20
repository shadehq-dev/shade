# 0059 — Website editing is an official plugin

**Status: Accepted** (20 October 2026, by Dimitri on the Open Calls page, after it was built and merged). Step 7 of the platform plan (`docs/platform-plan-2026-10-18.md`). It replaces
[0047](0047-site-as-a-frontend.md) points 1 and 2, brings [0043](0043-headless-core-hosted.md) point 3 back in part, and
changes [0008](0008-layout-in-visual-builder.md), [0021](0021-posts-and-item-pages.md),
[0042](0042-no-own-site-and-framework-packages.md) section 1, [0032](0032-headless-use.md) point 6,
[0049](0049-one-site-address.md), [0012](0012-foundation-services.md) and [0044](0044-installed-plugins.md) as listed
below.

**Since then** (20 October 2026, Dimitri: "prefix them"): a plugin's read models are served under its own prefix,
`/api/v1/content/<plugin>/…`, which core adds from the plugin's name for every plugin alike: the website plugin's are at
`/api/v1/content/website/pages`, `/pages/by-slug`, `/preview`, `/redirects`, `/theme.css` and `/styles.css` (point 2), no
longer at `/api/v1/content/pages` and the others. Core hard-codes no plugin's path: an uploaded plugin reads a read model
by its path (`shade.content.read('/website/pages')`) instead of `shade.content.pages()` and `.page()`, and the testing
entry's deprecated `getPublicPage`, `listPublicPages` and `listPublicRedirects` read the route of whichever plugin that is
on serves it. A plugin named like one of core's read routes (point 5's list) serves no read models; two plugins never
meet on a route, so only site keys stay first come, first served (Revisit when). Nothing is released or live, so the old
addresses are gone without aliases.

## Context
0043 point 3 took the website out of core as an official plugin. The first draft of 0047 tried it and found the
website threaded through core: the AI tools edited pages and read the layout, delivery assembled the site data from
the layout and the theme, the plugin switch made redirects, references and data tokens knew the pages table. So 0047
kept pages, blocks, layout, theme, redirects, preview and forms in core. Since then the cleanup gave core front doors
for references and paths (0048, 0051), plugins got slots for what they add (0056), act as themselves (0055), keep
collections with tables of their own and promise their names (0057), and core stores node trees (0058). What 0047
found threaded through is now a handful of named dependencies, and the website editor (editor plan, track C) is to be
built as a plugin. Nothing is live: no instance stores pages.

## Decision
1. **Website editing is the official plugin `website`**, in its own repository `shadehq-dev/shade-plugin-website`, in
   the SHADE workspace like the other plugins (`plugins/website`), signed and installed as a package. A new instance
   has none; it is installed for clients with a site.
2. **What it keeps:**
   - **its collections**: pages (`website-pages`), navigation and footer (singletons) and posts (`website-posts`,
     with item pages), with generated tables in its own migrations, as commerce's are. Pages are edited as entries
     (the blocks field's editor) until the new editor (C1) lands;
   - **the theme** and the client's CSS (decision 0018), in its own table; the theme's tokens are the default
     variables of the site's styles (B3);
   - **the site's styles** (0062): one style sheet beside the trees. Saving it runs `validateStyles` and stores what
     it gives back, with the theme's tokens first; local styles are kept per tree (a page) and node, so saving a page
     removes, in the same transaction, the local styles of its nodes that are gone, and deleting a page removes all of
     its own. A node is gone when neither the page's working copy, its published version nor a version waiting to be
     published has it (one an open release, a pending schedule or a pending review keeps, which goes live as it was
     kept: `versionsAwaitingPublish` in the SDK; each keeps it with the entry's row locked, so a save either comes
     first and the version kept is its own, or waits and sees what keeps the version): a draft never takes styling
     off the live site or off a version about to go live, and publishing removes what the new published version dropped and nothing else has. Saving the
     sheet stores no local styles of nodes that are gone (a stale sheet). Publishing a page compiles the sheet
     (`compileStyles`), last of its checks, and refuses one that doesn't compile;
   - **accessibility on publish** (0065, 0072): publishing a page runs `validateTree` against the component library as
     it is now, then `checkAccessibility` on the server in a worker thread with a 30-second budget, with the page, the
     library (its components by their trees; the registered blocks as code components, `code: true` from the
     registry), the styles and the site's languages. Errors refuse the publish with their issues, whichever route
     publishes (the entry routes, releases, schedules, reviews; the AI never publishes), each calling the plugin's
     checks as the plugin's code (`asPlugin`); warnings are kept beside the page and shown in its panel. A run past
     the budget, one that stopped (`internal`) and a worker that failed don't publish, and go to the error log (0054).
     At most two checks run at once in an API process, each worker with memory limits; a check waiting for its turn
     counts against its budget. The worker run is a publish precheck (`publishPrechecks`): it runs before the
     publish's transaction (a release's: before its one transaction), on the version being published, so a slow
     check, or one waiting for a worker, holds no pooled connection and no row lock. In the transaction the page is
     checked against the library again, and the precheck's result counts only while what it checked is what is
     published: core refuses with CONFLICT when the page was saved meanwhile (and the publish named no version), the
     plugin when its components, the styles it reads (the sheet's global parts and the local styles of the trees it
     renders, never another page's) or the languages changed. The schedules job runs each due schedule on the API's
     own pool, not in the job runner's transaction, so a later schedule's precheck never runs while an earlier
     publish's row locks are held;
   - **redirects**, kept by hand and following moved addresses and the plugin switch (points 5 and 6);
   - **item templates and item pages** (0013, 0021): a page marked as a collection's template gives each published
     item a page at `/<item path>/<slug>`, for any collection with item pages;
   - **deploys**: its part of every rebuild calls the site's deploy webhook and keeps the deploy log; the builder
     reports back with the site's build token (`POST /api/plugins/website/deploys/report`);
   - **the Preview address**, a setting of the plugin, and the deploy webhook, a secret setting;
   - **its read models** under `/api/v1/content` (`/pages`, `/pages/by-slug`, `/preview`, `/redirects`,
     `/theme.css`, `/styles.css`) and its keys of the site data (`theme`, `fontFaces`, `navigation`, `footer`,
     `links`, `clientCss`), at the addresses SHADE's site and the framework packages already read;
   - **its MCP tools** (`website_list_pages`, `website_get_page`, `website_get_layout`, `website_create_draft_page`,
     `website_add_block`, `website_update_block_props`, `website_move_block`, `website_remove_block_from_draft`,
     `website_translate_block`), safe for the AI, drafting only;
   - its admin screens (Theme, Redirects, Deploys under its sidebar group "Site"), dashboard cards (pages, the site's
     deploys) and the accessibility panel beside a page.
3. **The old visual editor is dropped, not moved**, with the layout's live preview editor; the new editor is built in
   the plugin (editor plan, track C).
4. **What stays in core:** the node tree and the blocks field (0058); forms and the form builder; data sources; the
   paths registry (where entries live, for any collection, and where each was last public); preview tokens and the
   bridge protocol; the Site URL (0049); visitor accounts, consent, privacy, retention and media; the shapes SHADE's
   renderers read (`PublicPage`, `PublicSiteData`, the layout's and the theme's), in the SDK.
5. **What core gained, each through the SDK and in its contract (0057):**
   - **a read-API slot** (`read`): a plugin's read models under `/api/v1/content`, served like core's (a read or build
     token, the same limits, CORS and caching), whose first segment is the plugin's own and never one of core's
     (`site`, `blocks`, `media`, `data`, `collections`, `plugin-sites`); and keys of the site data, never core's. A
     read model runs as the **plugin's reader** (`pluginReader`): the plugin's own actor, reading only, so it reads
     what its `uses` list and what is published on the site, never writes, never another plugin's drafts, whoever's
     token called it. It runs in a read-only transaction, which is its `ctx.db`, so not even SQL of its own made by
     mistake writes; core runs a statement before the read model's first, so that one can no longer turn writes back on.
     The API sends a read model's own answer with its status only when that is a 2xx or a 4xx;
   - **the paths slot** (`paths`): a plugin's address sources and item paths, counted while it is on. After a publish
     core compares where entries with an address are with where they were (`public_paths`), remembers it and fires
     **`onAddressesMoved`**;
   - **preview tokens per plugin** (`createPreviewToken`, `readPreviewToken`): signed with the API's secret, naming the
     plugin that made them; a token is read back only by that plugin, in code SHADE called as it;
   - **a deploy trigger for plugins**: a plugin's `rebuild` target runs once per burst of rebuild requests, after the
     other frontends' webhooks, as the plugin, and what it asks for itself is dropped (no loops); `requestRebuild`
     asks for one after a change of the plugin's own, needing `deploy.request` in `uses` for the plugin's own actor;
   - smaller slots the move needed: `saveChecks` (a plugin's checks on saving its collections' entries, in the save's
     transaction, called as the plugin's code like its `publishChecks`), `publishPrechecks` (a publish check's slow
     work, before the publish's transaction, on the version being published; its result reaches the check as
     `entry.prechecked`, and core refuses with CONFLICT when the entry was saved meanwhile), `mediaUsers` (where a plugin uses a media item beyond its collections: the theme's web fonts),
     `adminFrames` (origins the admin may frame, from the plugin's settings: the Preview address), the hook
     **`onPluginSwitch`** (fired after a plugin is switched, with where the admin sent its item pages while it is off),
     and a collection's `linkable`, `templates` and `dataBlocks` options;
   - **an accessibility check on the server**: `checkAccessibilityOnServer` with the API's worker thread
     (`dist/accessibility-worker.mjs`) and its budget; `@shadestack/a11y` is published with SHADE;
   - **the versions waiting to be published** (`versionsAwaitingPublish`): the versions of an entry an open release, a
     pending schedule or a pending review keeps, so what a plugin keeps beside an entry's versions (the local styles)
     stays while one of them has it.
6. **The three dependencies on the website's parts went first**: the AI's page tools are the plugin's through the
   `mcp` slot; delivery gets the layout through the read-API slot; redirects follow the plugin switch through
   `onPluginSwitch`. The architecture test refuses any part of core named `pages`, `layout`, `theme`, `redirects` or
   `deploys`, and any import of one.
7. **The tables move without migrating data per instance.** Core's migration `0008_site_tables_to_a_plugin` drops the
   pages, navigation, footer and posts tables, redirects, theme and deploys; the plugin's `0000_website` creates its
   own. No instance stores them (nothing is live), so there is no copy and no way back besides the backup taken before
   an update, as with 0058's migration. Once instances are live, moving tables between owners needs its own answer.
8. **Defaults and tests:** core's suite runs without the plugin, on the `entry-probe` fixture's collections (pages
   with blocks, a menu singleton with links, posts with item pages, and an address source); `shade-site`'s browser
   tests and the plugins' site tests install the plugin first (`siteE2eConfig(…, { plugins })`,
   `pluginSiteE2eConfig(…, { plugins })`), whose `e2e/site-seed.ts` makes the site's generic content.
9. **Core still never names a plugin** (0044, point 9): `scripts/plugin-names.mjs` knows `website`. Because it is an
   everyday word (Open Graph's `og:type`, "the website" in a sentence), it is flagged only as a plugin names itself:
   its namespaces (`website-…`, `website_…`, `website.…`) and its folder (`plugins/website`).
10. **The SDK keeps its promise** (0057): the names that went with the website (`createRedirect`, `getPublicPage`,
    `listPublicPages`, `listPublicRedirects` in `@shadestack/plugin-sdk/testing`) stay, deprecated, and now answer
    through the website plugin when it is installed; the page hooks of plugins (`onPageSave`, `onPublish`, …) went
    with the pages part (a release note says so); an uploaded plugin's page hooks hear the entries of collections with
    an address (`linkable`).

## Earlier decisions and what changes
- **0047**: points 1 and 2 (the website's parts stay in core; the own-site switch goes) are replaced: website editing is
  an official plugin, installed for clients with a site. Its reasoning about live preview and deploys (they depend on
  whether a site answers) moves into the plugin. Its first draft is what this realises.
- **0043**, point 3: back in part, as an official plugin; forms stay in core, and analytics is already a plugin.
- **0008**: the header and footer are edited as the plugin's navigation and footer entries, and in the new editor
  (editor plan); the layout's live preview editor went with the old visual editor.
- **0021**: posts and item pages are the plugin's; core keeps item paths through the paths registry.
- **0042**, section 1: website editing is an official plugin (0059).
- **0032**, point 6 (what a site needs from core): answered for website editing: the plugin's read models.
- **0049**: the Site URL stays in core; the Preview address is the plugin's.
- **0012** and **0044**: redirects leave core's foundation services for the plugin; core still never knows a plugin.
- **0035**, **0036**, **0037**, **0038**: unchanged; they work on any collection, the plugin's included.

## Consequences
- An instance without the plugin has no pages, layout, theme or redirects; its read API answers the site data without
  them, and `/api/v1/content/pages` is 404.
- Plugins whose pages are the website's (commerce's item pages, appointments' booking block on a page) install it in
  their tests; their own code names no collection of it.
- Data tokens never reach entries with an address of their own (`linkable`), as they never reached pages.
- `GET /api/v1/content/site` takes a plugin's keys as it gives them, checking the shapes SHADE's renderers read.
- The site runner reports builds to `/api/plugins/website/deploys/report`.
- The old visual editor's browser tests went with it; the blocks' translations, comparisons and data blocks keep their
  unit tests in core.

## Threat model
Attackers: a plugin's code that uses what SHADE gives it (the SDK and the context it is called with), written with a
bug or carelessly (the website plugin's own included), a read or build token in a site's build, an editor with fewer
rights than the website's screens need, the AI tools writing what a prompt injection asked for, and anyone who can
make a page publish (a release, a schedule, a review).

Not an attacker these checks can stop: signed code with full access (0040) that sets out to get around them. It runs
in the API's process and can reach what the process can (the database's own connection, the app secret that signs
preview tokens, core's deploy port on every context), so the rows on preview tokens and rebuilds hold for code that
goes through the SDK (`createPreviewToken`, `readPreviewToken`, `requestRebuild`). Against such code the defence is
who may sign (`SHADE_TRUSTED_PLUGIN_KEYS`) and the review before signing, as for every plugin with full access.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A read model writing, or reading drafts it shouldn't, with an admin's token | Read models run as the plugin's reader: its own actor, reading only, with its `uses` and the site's published content, whoever called; in a read-only transaction, so SQL of its own made by mistake on `ctx.db` doesn't write either; core runs `select 1` right after `SET TRANSACTION READ ONLY`, so the read model's first statement can't set it back to read-write | `read-api.test.ts`: "runs a read model as the plugin's reader, whoever's token calls it", "runs a read model and a site part in a read-only transaction, so not even its own SQL writes", "keeps the transaction read-only when the read model's first statement asks for read-write" |
| A read model's answer redirecting a site's build, or passing headers of its own | The API sends a read model's own answer only with an allowed type and a 2xx or 4xx status, with its own headers | `plugin-read.test.ts`: "answers JSON and its own allowed answers…", "never sends on a redirect, another status or a type off the allow-list" |
| A plugin taking over core's read routes or site keys, or another plugin's | The slot refuses core's segments and keys and a second claimant, at validation and at load | `read-api.test.ts`: "refuses core's read routes and site keys, and paths it can't serve", "refuses a second plugin on the same read route or site key" |
| A switched-off plugin still serving the site | Read models and site parts count only while their plugin is on | `read-api.test.ts`: "needs site.read, and serves nothing while the plugin is off"; `moves.test.ts`: "counts a plugin's sources only while the plugin is on" |
| One plugin reading another's preview links through the SDK | A preview token names the plugin that made it and is read back only by it, in code SHADE called as it | `preview.test.ts`: "gives a token back only to the plugin that issued it, and only to code SHADE called as that plugin" |
| A public route rebuilding the site on every call | `requestRebuild` needs `deploy.request` in `uses` for the plugin's own actor; a read token asks for nothing; bursts are gathered (also for a request on `ctx.deploy` itself, past the SDK) | `rebuild.test.ts`: "needs deploy.request in the uses of the plugin's own actor, and refuses a read token and no actor"; `frontends.test.ts`: "calls the frontends' webhooks, then each plugin's rebuild target that is on, once per burst" |
| A rebuild target making the site rebuild forever | What a rebuild target asks for itself (`requestRebuild`, `ctx.deploy.request`) is dropped | `frontends.test.ts`: "never takes a rebuild asked for from inside a rebuild target, so a target can't make rebuilds loop" |
| The deploy webhook reaching into the server's network | Only public addresses, or the site runner's `/rebuild`; a refused one is logged as a failed deploy | `deploys.test.ts` (plugin): "calls an internal address only for the site runner's /rebuild" |
| A forged build report | Only the site's build token reports; a read token or a session is refused | `deploys.test.ts` (plugin): "records the build report on the deploys sent before the build started"; `website.spec.ts`: "takes build reports from the site's build token only" |
| A page published with an accessibility error, or past the check | The publish check runs on every publish route, as the plugin's code, in a worker with a budget; errors, a timeout, a failed worker or an `internal` stop refuse with VALIDATION and go to the error log | `accessibility.test.ts` (plugin): all four, and "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code"; `save-checks.test.ts`: "runs a publish check as its plugin's code too, with the caller's actor, from core's context"; `accessibility.test.ts` (core): "stops a worker past its budget, and says so", "says a worker failed when it throws, exits without an answer, or answers with no report" |
| Slow checks holding up every publish, or the server | The accessibility check runs before the styles compile (the styles' row is locked only for its upsert); at most two workers at once, each with memory limits | `accessibility.test.ts` (plugin): "holds nothing other publishes need while a page's check runs…"; `accessibility.test.ts` (core): "runs at most maxWorkers checks at once…", "gives each worker limits on its memory" |
| A check waiting for a worker slot holding a pooled connection and the page's row lock (or a release's) for up to 30 seconds, so publishes queue behind it and run out of connections | The worker run is a publish precheck, before the publish's transaction (and a release's), on the version being published; in the transaction only the version (core: CONFLICT when the page was saved meanwhile) and the check's input (the plugin: CONFLICT when components, the styles it reads or languages changed) are compared; the schedules job publishes each due schedule on the API's pool, so no schedule's precheck runs inside the job runner's transaction with an earlier publish's locks | `publish-prechecks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of a release before the release's transaction, …", "runs a due schedule's precheck after the schedules before it committed, never inside the schedules job's transaction"; `accessibility.test.ts` (plugin): "checks a page before its publish locks anything: …", "uses a precheck's result only for what it checked, …" |
| A release (or any publish) refused for ever because another page's local styles changed while its check ran (in a release, an earlier item's publish removes that page's orphan local styles) | The check's input, and so what is compared, holds only the styles the page reads: the sheet's global parts and the local styles of its own tree and its components' | `accessibility.test.ts` (plugin): "compares only the styles a page reads: …"; `website.spec.ts` (plugin): "publishes a release of two pages when the first one dropped a styled node" |
| A page whose component changed under it | `validateTree` against the library as it is now, before the check | `accessibility.test.ts` (plugin): "refuses a page whose component changed in the library since it was saved" |
| Styles that inject CSS | Saving validates against the allow-list; publishing compiles and refuses a stored sheet that doesn't (written past the gate) | `styles.test.ts` (plugin): "stores what validation gives back…", "compiles the styles when a page is published, and refuses styles that don't compile" |
| A node's local styles reattached to a new node with its id | Saving a page removes its gone nodes' local styles in the save's transaction; saving the sheet stores none of nodes that are gone; deleting a page removes its own | `styles.test.ts` (plugin): "removes a node's local styles when a saved page no longer has it…", "stores no local styles of nodes a page doesn't have…", "removes a page's local styles with the page" |
| A draft (an AI's included) taking styling off the live site | A node is gone only when neither the working copy nor the published version has it; publishing removes what it dropped | `styles.test.ts` (plugin): "keeps the local styles of a node the live page still has when a draft removes it, until it is gone from both" |
| A later draft taking styling off a version waiting to go live (in a release, a schedule or a review), which then publishes unstyled | A version an open release, a pending schedule or a pending review keeps counts as shown too (`versionsAwaitingPublish`), on saving a page, saving the sheet and publishing; each keeps the version it read only after reading it again with the entry's row locked (`FOR SHARE`, against the save's `FOR UPDATE`), and refuses with CONFLICT when a save came in between | `styles.test.ts` (plugin): "keeps the local styles of a node a version waiting to be published has (a review, a release, a schedule), until nothing holds it"; `waiting.test.ts`: "names the versions an open release, a pending schedule and a pending review hold, and none once they are done", "leaves out unpublishing: …", "never keeps a version a save is replacing: …" |
| A save check's write surviving a refused save | Save checks run in the save's transaction | `save-checks.test.ts`: "undoes what a check wrote when the save is refused" |
| The client's CSS breaking out of its style element | Refused on save | `theme.test.ts` (plugin): "is for admins, and never closes its style element" |
| The admin framing another origin | `frame-src` holds only http(s) origins the plugins that are on name, asked as each plugin | `admin-parts.test.ts`: "takes the origins that the plugins that are on name, asked as each plugin, and only http(s) origins" |
| The AI publishing or deleting through a plugin's tools | MCP never reaches a collection's publish or delete, a plugin's included; the page tools draft only, blocks only | `tools.test.ts`: "never lets MCP publish or delete entries of any collection, a plugin's too"; `mcp.test.ts` (plugin): "creates an unpublished page, from blocks only", "never publishes…" |
| A data token reaching pages | Data tokens refuse collections whose entries have an address (`linkable`) | `data.test.ts`: "needs collections for a data token, and only for a data token" |
| Redirect chains and loops | Every redirect points at a final target; a loop is refused | `redirects.test.ts` (plugin): "never makes chains or loops" |
| Core growing a website part again, or naming the plugin | The architecture test and the plugin names rule | `architecture.test.ts`: "has none of the website's parts and imports none"; `plugin-names.test.ts` |

Not covered here: what the new editor (C1 and on) saves beyond blocks, and the component library's own screens (C5). A due schedule publishes in its own transaction and is marked done after it: a process that stops between the two publishes the same version again a minute later, which changes nothing.
Nor redirects that fail to follow a plugin switched off: `onPluginSwitch` runs after the switch's transaction, so
when the website plugin's redirects can't be written the plugin is off without them, and the hook's error goes to the
error log (before the move they were written in the switch's own transaction).

## Revisit when
- The new editor saves more than blocks: lift the block profile for the plugin's trees (0058), with the expression
  checker, the embed permission and the component library.
- An instance is live: moving tables between owners, or converting stored data, needs a migration path of its own.
- A second plugin keeps a website (a shop's own pages): the read API's first segments and site keys are first come,
  first served; a namespace per plugin would be the answer.
