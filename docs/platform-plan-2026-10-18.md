# Platform plan (October 2026)

The plan to make SHADE a secure base for client-specific software. Most of RG Digital's clients get systems and
extensions, not websites (Dimitri, 18 October 2026), so the platform is the core and website editing is the optional
part. A client's software is
SHADE, the official plugins it needs and one plugin of its own. Its frontend can be SHADE's site, or any Next.js,
SvelteKit or Nuxt app on top of SHADE. The frontend and the client's plugin hold only what is specific to the
client. Sign-in, permissions, validation, rate limits, audit, error tracking and privacy stay SHADE's.

Agreed with Dimitri on 18 October 2026, in this order; reordered the same day so the SDK's contract comes before
website editing leaves core. Each step is one pull request (a few for the larger ones),
with the docs PR paired as usual. Each step records its own decision. That decision says what changes in the earlier
decisions listed under the step.

## Context

A review of the codebase on 18 October found SHADE already close to a platform:
- the collections engine generates real tables;
- signed plugins bring their own tables, routes, jobs, hooks, permissions and admin screens;
- the capabilities layer (payments, scheduling, visitors, consent, email) is there for plugins to build on;
- SHADE runs headless, with packages for every major framework.

Four things hold it back:
1. **A frontend can't build on SHADE's visitor accounts.** A plugin's visitor routes are `auth: 'public'` only
   (`shade/platform/plugins/define.ts`, `PluginRoute.auth`), so a plugin route can't tell which visitor is signed in.
   Today the official plugins work around this:
   - commerce uses unguessable order ids;
   - appointments uses an HMAC cancel token sent as a link.

   A custom frontend would have to bring its own sign-in, which is the part of custom software that is hardest to
   get right.
2. **Errors are only written to the console.** `apps/api/src/http/errors.ts` (`onError`), the hook runner and plugin
   jobs log with `console.error`. Nothing is kept, grouped or reported:
   - failed sign-ins aren't recorded one by one;
   - permission refusals aren't recorded at all.
3. **The plugin SDK can't touch content.** For core's data it offers only `listPublicEntries`, `itemPathsOf`,
   `isSitePath` and `readSiteSettings`. Decision 0031 promised "reading and writing entries", but that was never
   built. Meanwhile a plugin's background jobs run as the system actor with the **admin** role
   (`apps/api/src/bootstrap/runtime.ts`), so the one place a plugin acts on its own has every right.
4. **The admin and the instance are shaped around a website.**
   - Plugins add pages and sidebar entries, but nothing on the dashboard, in the entry editor or in settings.
   - The dashboard shows pages only.
   - Every instance shows Pages and the visual editor, navigation and footer, Theme, Redirects, and live preview and
     deploys (0047 point 2: "always there"), although most clients' frontends never use them.

A fifth point is the contract with plugin authors outside RG Digital:
- the SDK and the framework packages are `private`;
- they're linked from the workspace;
- before 1.0, every minor version may break them (`shade/platform/version.ts`).

## Security rules for every step

These come first. A step that can't meet them waits.

1. **Deny by default.** Every new ability is declared in the plugin's manifest and checked by core when the plugin
   loads. Anything not declared is refused.
2. **Consent covers it.** A new ability a plugin asks for appears on the install consent screen (0044 point 3). A
   new version that asks for more than the installed one asks for consent again, as uploads already do (0034).
3. **Uploaded plugins get none of it in this plan.** Sandboxed plugins (0034, 0040) keep exactly what they have.
   Giving them visitor identity, content access or admin slots would each need its own decision, its own consent
   wording and a change to the bridge.
4. **The SDK is a contract, not a sandbox** (0050, "What this is not"). A trusted plugin can still do anything in
   the API's process. The new services make the honest path the easy one: permission checks, validation and audit
   come for free.
5. **Every new route** gets:
   - an input schema;
   - a body limit;
   - a rate limit (default or declared);
   - an audit entry where it changes something;
   - CORS limited to the site's origin.
6. **Personal data is registered.** Every new table holding personal data registers with the privacy and
   retention registries (0026), and the loader refuses a plugin that holds visitor data without doing so.
7. **The architecture test stays at 0 layer lines and 0 cycles.** New parts go on the map (`scripts/architecture/map.ts`)
   in the layer this plan names.
8. **Each step's PR includes a short threat model:**
   - what an attacker could try with the new surface;
   - which check stops it;
   - which test proves the check works.

## How the work runs

Each step uses the checks from the layer and frontend plans:
- core: typecheck, lint, `pnpm test`, `pnpm test:e2e`;
- the workspace: typecheck, tests, the site's e2e, and each plugin's `test:e2e` and `test:site`;
- a paired docs PR.

Each step's decision is written as `Proposed` in its first PR and becomes `Accepted` when the step lands.

---

## Step 1: plugin routes for signed-in visitors

**Decision to record: 0053, "Plugin routes for signed-in visitors".**

**What changes**
- **A new auth kind.** `PluginRoute.auth` gains `'visitor'`:
  - Served only on `/api/v1/visitor/<plugin>/…`: the dispatcher there accepts `['public', 'visitor']`. The admin
    mount (`/api/plugins`) refuses it, so a visitor never reaches the admin (0016).
  - The dispatcher reads the session with `runtime.visitorAuth.api.getSession`, as `privacy.ownData` does today. It
    checks `isVisitorAccountsOn` and requires a verified email; otherwise it answers 401.
  - The visitor reaches the handler as `req.visitor` (`{ id, email }`). It is not an actor: `ctx.actor` stays null,
    and a visitor holds no permissions.
- **Data that belongs to a visitor:**
  - `visitorReference(name)`, like `userReference`, makes a column that refers to a visitor account;
  - `ownedBy(column, req.visitor)` gives the where-clause for "only this visitor's rows";
  - a plugin table with a visitor column must be in the plugin's `privacy` part (found and erased with the account),
    or the plugin doesn't load.
- **Rate limits.** `rateLimit.key` gains `'visitor'`.
  - Visitor routes get a default limit (60 a minute per visitor) unless they declare one.
  - Trusted plugins' public routes must now declare a limit, as uploaded plugins' already must
    (`plugin-manager/shared/uploads.ts`).
- **Cookies and CSRF:**
  - Credentialed CORS for the site's origin is widened from `/auth/` and `/account/` to the plugins' visitor routes.
  - State-changing visitor routes (anything but GET and HEAD) check that `Origin` is the site's, as Better Auth does
    for its own routes.
  - Frontends reach the visitor API on their own domain, through the path routing for `/api/v1/visitor/*` already
    planned for Coolify. That keeps the session cookie first-party.
- **OpenAPI.** Plugins' visitor routes go into the document under the `visitorSession` scheme, so frontends get
  types for them.
- **Packages.** `@shadecms/client` gets a call helper for visitor routes, sending credentials. The Next, SvelteKit and
  Nuxt guides show sign-in through SHADE's visitor accounts, not the framework's own auth.
- **Tests:**
  - the dispatcher (no session, unverified, visitor accounts off, wrong origin, a session route on the visitor mount);
  - a fixture plugin's visitor route end to end;
  - the loader refusing a visitor column without a privacy part.

**Earlier decisions and what changes**
- **0016** (Better Auth): "CORS sends cookies for the site's origin only, on these endpoints only" becomes "…on
  visitor accounts' endpoints and the plugins' visitor routes". "A visitor account can never reach the admin"
  stays, and is now enforced by the dispatcher too.
- **0039** and **0047**: "plugins' visitor routes … stay out [of the OpenAPI document] for now" is replaced: they
  are in it.
- **0044**, point 2: "visitors" in the list of core services a trusted plugin gets becomes real, through
  `req.visitor`, `visitorReference` and `ownedBy`.
- **0050**, point 1: the SDK's list gains `visitorReference` and `ownedBy`.
- **0034**: unchanged. Uploaded plugins keep `'public' | 'session'`, and its list of what an uploaded plugin may not
  read (personal data) stays as it is.
- **0014**: unchanged; visitor sessions still live on the visitor routes.

## Step 2: an error log and security alerts in core

**Decision to record: 0054, "An error log and security alerts in core".**

**What changes**
- **A new part, `errors`,** in foundation, with an `error_log` table. Errors are grouped by a fingerprint (the
  error's name plus its top stack frames, normalised), and each group has:
  - its first and last time seen, and a count;
  - one sample: message, stack, request id, method, and path without the query string;
  - its source: `api`, `hook`, `job`, `plugin:<name>`, `sandbox` or `site`;
  - SHADE's version;
  - a resolved flag.

  Request bodies, headers, cookies and IP addresses are never stored.
- **Where errors are caught:**
  - `onError` (every 500);
  - the hook runner's `onError`;
  - `startPluginJobs`' `onError`;
  - the plugin loader's failures;
  - sandbox crashes;
  - the API process's unhandled rejections.

  Each still goes to the console as well.
- **Errors screen** in the admin's Admin group:
  - groups, newest first, with the sample, a count over time, and Resolve;
  - a resolved group that happens again opens again;
  - a new `errors.read` action, for admins only.
- **Errors from sites:**
  - `POST /api/v1/visitor/errors` takes a browser error (message, stack, page path);
  - it is accepted from the site's origin only, with a small body limit and a rate limit per IP;
  - `@shadecms/client` offers `reportErrors()`, which is off unless the site turns it on;
  - the reports land in the same table as `source: 'site'`.
- **Security alerts.** Rules over what core already records, plus two new signals:
  - each failed sign-in is audited (`users.login-failed`, email and IP hash), not only the rate-limit refusal;
  - permission refusals (`FORBIDDEN` from `assertCan`) are counted per actor per hour.

  Admins get an email for:
  - a burst of failed sign-ins;
  - repeated rate-limit refusals (`protection.rate-limited`);
  - a new API token (`tokens.manage`);
  - a plugin installed (`plugins.install`) or held by its limits (`plugins.limit`);
  - a new admin, or a role change;
  - a surge of permission refusals;
  - a new error group.

  Emails go through `sendEmail`, at most one per rule per hour, to every active admin (the pattern in
  `plugin-manager/server/turn-off.ts`). Settings has a section to turn rules on and off. The alerts are also listed
  on the Errors screen.
- **Retention and privacy:**
  - error groups are kept 30 days by default, 7 at least (`registerRetention`);
  - the failed-sign-in audit follows the audit log's period;
  - `registerPersonalData` for the error log records that it holds no personal data, with the reason.
- **Forwarding** (the last PR of this step): a hook, `errors.reported`, that plugins may listen to. An official
  plugin, `shade-plugin-error-forwarding`, sends the groups to a self-hosted GlitchTip or Sentry the client
  chooses. It is off by default; site errors are only forwarded when the client says so.
- **Tests:**
  - fingerprinting and grouping;
  - nothing personal stored (a body with an email doesn't end up in the log);
  - the site endpoint's origin check and limits;
  - each alert rule, and their throttling;
  - the Errors screen in e2e, with axe.

**Earlier decisions and what changes**
- **0012** (foundation services): the error log joins the foundation services. Its rule "a service is built together
  with the first plugin that needs it" has an exception here: core needs it itself.
- **0026** (retention): the table gains *Error log, 30 days, at least 7*. The audit log's row now covers failed
  sign-ins.
- **0016**: sign-ins are audited as `users.login`, and now failures too, as `users.login-failed`.
- **0019** and **0029** ("no outside services"): unchanged by default, since everything stays in the instance.
  Forwarding is an opt-in plugin, chosen by the client and pointed at a server the client picks. The plugin's docs
  say to keep it in the EU.
- **0002**: the public role gains one core route, the site error endpoint.

## Step 3: content services in the plugin SDK, and a plugin actor

**Decision to record: 0055, "Plugins act as themselves, with permissions they declare" (amends 0050).**

**What changes**
- **A plugin actor.** `Actor.role` gains `'plugin'`. A plugin's work that no editor started runs as
  `{ id: SYSTEM_ACTOR_ID, role: 'plugin', name, plugin }` instead of as an admin. That covers its jobs and its public
  and visitor routes.
- **Grants a plugin declares.** The manifest gets `uses: ['collections.posts.read', 'media.upload', …]`:
  - the plugin actor gets exactly those, and nothing by default;
  - the consent screen lists them in plain words;
  - a version that asks for more needs consent again.
- **Session routes and hooks keep the editor's own rights,** so a plugin never lifts what an editor may do.
- **The SDK gains content services,** all through core's own services, which check permissions, validate input and
  write an audit entry with the plugin's name:
  - entries: `listEntries`, `getEntry`, `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`, `deleteEntry`;
  - media: `listMedia`, `getMedia`, `uploadMedia`.

  Media's front door (`features/media/server/index.ts`) exports those three.
- **The official plugins move over:**
  - their jobs declare the grants they really need;
  - any job that relied on admin rights is found and fixed in this step.
- **Tests:**
  - a plugin actor without the grant is refused, with the grant it is allowed;
  - every write is audited with the plugin's name;
  - jobs no longer have admin rights;
  - `sdk.test.ts` lists the new names.

**Earlier decisions and what changes**
- **0050**, point 1: "Plugin code reads and writes core's data through services" now has services behind it. The
  list gains the entry and media services and `uses`. Its section "What this is not" stays word for word.
- **0031**, point 1: the promised "reading and writing entries" is delivered. Point 2's "acting as `plugin:<name>`
  with the same permission checks as every other actor" is delivered for trusted plugins; uploaded plugins wait,
  per rule 3.
- **0044**, points 2 and 3: trusted plugins still have full access in the process. The consent screen now also
  lists what the plugin's own actor may do, so the client sees what it does on its own.
- **0036** (custom roles): `plugin` is a role like `ai`. It can't get a custom role, and its rights come only from
  its declared grants.
- **Jobs running as admin** (`runtime.ts`) were not a decision, only how it was built. This step records it as
  replaced.

## Step 4: admin slots for plugins

**Decision to record: 0056, "Where plugins appear in the admin".**

**What changes**
- **New admin parts in the manifest,** each compiled like pages and shown only to editors with its `requires`:
  - `admin.widgets`: cards on the dashboard (`{ id, file, requires, size }`);
  - `admin.panels`: a panel beside the entry editor for named collections (`{ collections, file, requires }`). It
    gets the entry to read; any change goes through the API with the editor's own rights.
  - `admin.settings`: a section of the Settings screen, which becomes tabs;
  - `admin.sidebar.group`: a plugin's own named sidebar group, placed after core's groups, instead of always
    "Extensions".
- **Checked like every manifest part:** a slot validated by the loader (`platform/plugins/slots.ts`, decision 0048).
  An unknown key is still refused.
- **Contained failures:** each widget, panel and settings section is mounted inside an error boundary, so one
  failing plugin can't break a screen. Its error goes to the error log (step 2) as `plugin:<name>`.
- **Core's screens get the places:**
  - a widget area on the dashboard;
  - a panel area in the entry editor;
  - tabs on Settings.
- **The block tree editor as host components.** Core's blocks field editor (outline, block picker, inspector, block
  form, `FieldRenderer`) becomes a documented set of components in the admin host (`ADMIN_HOST_IMPORTS`). It is
  core's own UI for the blocks field (step 6), and what the website plugin's visual editor (step 7) is built on, so
  the visual editor needs no wider host than this.
- **Tests:**
  - the loader refusing a bad slot;
  - a fixture plugin's widget and panel showing for the right editor only;
  - a throwing widget leaving the dashboard working;
  - a fixture plugin page using the block tree editor;
  - axe on all three screens.

**Earlier decisions and what changes**
- **0044**, point 6: "admin screens, compiled ahead to ES modules, loaded by the admin when opened" becomes
  "screens, dashboard widgets, entry panels and settings sections, …". Point 9 ("core only offers the slots any
  plugin fills") stays and is followed: every slot is open to every plugin.
- **0048**, point 4: the plugin-slot model now also covers the admin's parts.
- **0040**, point 3: unchanged. Uploaded plugins keep admin pages described with fields, admins only.
- **0031**, point 2: unchanged for uploaded plugins.

## Step 5: a public contract for the SDK and the packages

**Decision to record: 0057, "The SDK's promise to plugin authors"**, together with moving **0046** from Proposed to
Accepted.

This comes before the website split (steps 6 and 7): the website plugin will be the SDK's largest user, and its
packages are released on their own, so both need a contract and a registry first.

**What changes**
- **The SDK's names are the contract.** `sdk.test.ts` names `@shadecms/plugin-sdk`'s exports. From SHADE 1.0, SHADE's
  version is the SDK's: removing or changing a name is a major version. A deprecated name keeps working for at least
  one minor version, with a warning when the plugin loads. The admin host's components (step 4) are part of the
  contract too.
- **A changelog per release:** what was added to the SDK, deprecated or removed.
- **A registry:**
  - the SDK and the framework packages get real versions and are published to Verdaccio on RG Digital's server
    (0046), behind sign-in;
  - `shade-plugin init` depends on the published SDK version instead of the workspace link;
  - the official plugins move to it.
- **A plugin can depend on another plugin.** The manifest gets `requires: { 'website': '^1.0' }`. The loader
  refuses a plugin whose required plugins are missing, off, or don't match the range. Client plugins that build on
  the website plugin (step 7) need this.
- **A guide, "Build a client plugin":** from `shade-plugin init` through tables, routes (visitor routes from step 1),
  content services and grants (step 3), admin slots (step 4), tests, signing and installing. It also covers which
  checks are the plugin author's own (rule 4).
- **Security:**
  - the registry needs sign-in, and only the release runner publishes;
  - plugin signing (0044) stays the gate for what an instance runs.

**Earlier decisions and what changes**
- **0044**, point 5: the example `shade: "^1.4"` becomes the real rule once 1.0 is out, and plugins can require
  other plugins the same way. Point 10, "once the SDK settles, each plugin depends on a published SDK version", is
  done.
- **0042**, section 2: "publishing them to a registry is a later step" is done, to RG Digital's registry. Public npm
  stays later (0046 Revisit, 0023 point 5).
- **0046**: Proposed becomes Accepted, for the package registry at least. The image registry and build runner follow
  with *Before launch*.
- **0031** consequences: `sdk.test.ts` lists the names, and those names are now the public promise.
- **0023**, point 5: unchanged; the licence stays FSL.

## Step 6: blocks come from the parts that use them

**Decision to record: 0058, "Core has the block system; the blocks come from plugins" (amends 0052).**

Blocks are data: a tree of typed nodes. Core keeps the machinery that stores, checks, compares and edits such a
tree. Which blocks exist, how they look and how they render belongs to whoever defines them: the website plugin for
the standard set, and any plugin for its own.

**What changes**
- **Core keeps the block system:**
  - definitions and the registry (`shade/blocks/define.ts`, `registry.ts`, the `blocks` plugin slot);
  - the tree, its operations and nesting rules (`tree/`, `nesting.ts`);
  - validation (`validate.ts`);
  - the blocks field kind (0052);
  - block comparison for reviews and AI changes;
  - the AI tools, generic over registered blocks;
  - the block tree editor (step 4).
- **Core loses the standard blocks.** `shade/blocks/definitions` (hero, section, columns, cards, list, FAQ, forms and
  the rest, 17 in all) move into a package of their own inside SHADE's repository for now:
  - `theme.ts` and `templates.ts` (the blocks' theme tokens and page templates) go with them;
  - so do their renderers: the Astro components in `@shadecms/astro`, `html.ts` and `blocks.css` in
    `@shadecms/client`;
  - the package registers its blocks through the `blocks` slot, like any plugin.
- **The framework packages split in two:**
  - **`@shadecms/client` keeps what every frontend needs:** the read client, visitor sign-in and visitor routes
    (step 1), the preview bridge's protocol, error reporting (step 2);
  - **rendering moves out:** block rendering (`renderBlocks`, `blocks.css`) and the Astro, Next, Nuxt and SvelteKit
    block components move with the blocks, and are released with them from then on.
- **Data blocks:**
  - data sources (0013) stay in core, since any frontend reads collections through them;
  - the List and Cards blocks, which display them, move with the standard blocks.
- **Tests:**
  - core's block tests run against fixture blocks, not the standard set;
  - the parity test (frontend plan step 10) moves with the blocks;
  - an instance with no blocks registered works, with the blocks field showing "no blocks available".

**Earlier decisions and what changes**
- **0052** ("the blocks field is the block system's"): stays for the system; the standard blocks are no longer part
  of it.
- **0013**: data sources stay in core; the data blocks (List, Cards) move with the standard blocks.
- **0042**, section 2, and **0047**, point 3 ("framework packages … released with [SHADE]"): `@shadecms/client` and
  the framework packages' read and preview parts stay with SHADE. Block rendering is released with the blocks.
- **0018** (layered design, theme first): the theme's tokens for blocks move with the blocks. The rule ("theme
  first, client CSS on top") holds within the website plugin.
- **0041** ("blocks as data"): unchanged and now literally true: core serves block trees as data, and renderers live
  with whoever defined the blocks.

## Step 7: website editing as an official plugin

**Decision to record: 0059, "Website editing is an official plugin" (replaces 0047 points 1–2; 0043 point 3 is back).**

**What moves to `shadecms/shade-plugin-website`**, a repository of its own with its history, in the workspace like
the other plugins:
- **The collections:** pages, navigation, footer and posts (`shade/features/entries/shared/builtin`). They become the
  plugin's collections with generated tables, as commerce's are (`shade-plugin collections`).
- **The visual editor,** built on core's block tree editor (step 4), with its live preview frame.
- **The website's features:**
  - theme (its screen and settings);
  - redirects;
  - item templates and item pages (0021);
  - deploys and the deploy status;
  - the Preview address.
- **The standard blocks and their renderers** (step 6), with the Astro, Next, Nuxt and SvelteKit components, released
  with the plugin.
- **Its part of the read API:** the page read model, layout and theme, contributed through a read-API slot. The
  public routes stay under `/api/v1/content`.

**What stays in core:**
- the block system;
- forms and the form builder: systems collect submissions too, and the Form block moves with the standard blocks;
- data sources;
- the paths registry (where entries live, for any collection);
- preview tokens and the bridge protocol;
- the Site URL (emails, CORS and visitor accounts need it);
- visitor accounts, consent, privacy, retention, media.

**What core gains so a plugin can do this** (each through the SDK, permission-checked and part of step 5's contract):
- a read-API slot: a plugin adds its read models under `/api/v1/content`, with the same token and caching rules as
  core's;
- the paths registry and item paths for a plugin's collections;
- preview tokens, and the bridge's messages for a plugin's editor;
- a deploy trigger, so a plugin can ask for a rebuild after publishing.

**The three dependencies on the website's parts** that the import map shows today go first, as the cleanup did for
references and paths:
- `ai` → `pages`, `layout`: the plugin registers its MCP tools through the `mcp` slot;
- `publishing` → `layout`: the layout reaches delivery through the read-API slot;
- `plugin-manager` → `redirects`: redirects listen to the plugin switch's hook.

The architecture test then refuses any part of core importing them before they move.

**Defaults:**
- A new instance has no website plugin; you install it for clients with a site.
- `shade-site` and its e2e install it.
- So does core's test CMS for the site tests (`siteE2eConfig`), as the plugins' tests do (`SHADE_E2E_PLUGINS`).

**When:** before the first client launches. With no client data yet, moving the tables' ownership needs no
migration per instance (the same reasoning as commerce's `0000_baseline`).

**Tests:**
- core's suite without the website plugin: the admin, the read API and the blocks field with no pages;
- the plugin's own unit, Postgres and e2e tests (the page editor, layout, theme, redirects, preview), moved from
  core;
- the site's e2e with the plugin installed;
- the architecture test.

**Earlier decisions and what changes**
- **0047**:
  - points 1 and 2 ("The CMS keeps … pages …, blocks, layout, theme, redirects"; "The own-site switch goes … always
    there") are replaced: website editing is an official plugin, installed for clients with a site;
  - the first draft in 0047's history is what this realises, now that the coupling 0047 found is gone;
  - its reasoning about live preview and deploys (they depend on whether a site answers) moves into the plugin;
  - point 3 (packages with SHADE): see step 6.
- **0043**, point 3 (the website out of core): back, as an official plugin.
- **0008** (layout in the visual builder): unchanged, now within the plugin.
- **0021** (posts and item pages): posts and item pages move into the plugin. Core keeps item paths, through the
  paths registry.
- **0035–0038** (scheduled publishing, custom roles, reviews, releases): unchanged. They work on any collection,
  the plugin's included.
- **0042**, section 1: the index note gains "website editing is an official plugin (0059)".
- **0032**, point 6: answered for website editing.
- **0049**: the Site URL stays in core.
- **0012** and **0044**: core still never knows a plugin. `scripts/plugin-names.mjs` gains `website`.

---

## The decisions at a glance

| New | Title | Amends | Leaves alone, on purpose |
| --- | --- | --- | --- |
| 0053 | Plugin routes for signed-in visitors | 0016, 0039, 0047 (OpenAPI), 0044 pt 2, 0050 pt 1 | 0034 (uploaded routes), 0014 |
| 0054 | An error log and security alerts in core | 0012, 0026, 0016, 0002 | 0019, 0029 (forwarding is opt-in) |
| 0055 | Plugins act as themselves, with permissions they declare | 0050 pt 1, 0031 pts 1–2, 0044 pts 2–3, 0036 | 0050 "What this is not" |
| 0056 | Where plugins appear in the admin | 0044 pt 6, 0048 pt 4 | 0040 pt 3, 0044 pt 9 |
| 0057 | The SDK's promise to plugin authors | 0044 pts 5, 10, 0042 §2, 0046, 0031 | 0023 pt 5 |
| 0058 | Core has the block system; the blocks come from plugins | 0052, 0013, 0042 §2, 0047 pt 3, 0018 | 0041 |
| 0059 | Website editing is an official plugin | 0047 pts 1–2, 0043 pt 3, 0021, 0042 §1, 0032 pt 6 | 0008, 0035–0038, 0049, 0012 |

## Effort, roughly
- Step 1: 2–3 days.
- Step 2: 3–4 days, plus a day for the forwarding plugin.
- Step 3: 2–3 days, including moving the official plugins' jobs.
- Step 4: 4–5 days, including the block tree editor as host components.
- Step 5: 2–3 days of code and docs. Publishing waits on 0046's server.
- Step 6: 4–5 days.
- Step 7: about two weeks: the three dependencies, the read-API slot, moving pages, layout, theme, redirects, posts and
  the visual editor with their tests, the new repository, and the site and workspace on top.

About six weeks in all, in about 16 PRs across SHADE, the new plugin, the site and the docs.

## Proposal: how SHADE describes itself

CLAUDE.md and the docs call SHADE "a self-hosted, block-based CMS". After this plan that undersells what most
clients get. Proposed wording, for Dimitri to decide:

> SHADE (Self-Hostable Adaptive Data Engine) is a self-hosted platform for client systems: collections, accounts,
> permissions, audit, error tracking and privacy built in, extended by signed plugins, with any frontend on top.
> Website editing (pages, a visual editor, layout, theme and the standard blocks) is an official plugin that
> clients with a site install.

If accepted, it changes the first paragraph of `CLAUDE.md`, the docs' home and getting-started pages, and the
README. That happens in the PR of step 7, when the plugin makes it true.
