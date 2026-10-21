# Platform plan (October 2026)

*Decision numbers here are the earlier records', listed in [the decisions index](decisions/index.md#earlier-records).*

*For the plugin work (trust, capabilities, Redis, the worker, schedules, processes, kv, health) the [plugin design of
21 October 2026](plugin-design-2026-10-21.md) replaces this plan's steps; it follows the accepted records 0001–0020.*

The plan to make SHADE a secure base for client-specific software. Most of RG Digital's clients get systems and
extensions, not websites (Dimitri, 18 October 2026), so the platform is the core and website editing is the optional
part. A client's software is
SHADE, the official plugins it needs and one plugin of its own. Its frontend can be SHADE's site, or any Next.js,
SvelteKit or Nuxt app on top of SHADE. The frontend and the client's plugin hold only what is specific to the
client. Sign-in, permissions, validation, rate limits, audit, error tracking and privacy stay SHADE's.

Agreed with Dimitri on 18 October 2026, in this order; reordered the same day so the SDK's contract comes before
website editing leaves core. The new visual editor has its own plan (`website-editor-plan-2026-10-18.md`), which runs
alongside this one: see *Tracks* below. Each step is one pull request (a few for the larger ones),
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
   (`shade/kernel/plugins/define.ts`, `PluginRoute.auth`), so a plugin route can't tell which visitor is signed in.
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
- before 1.0, every minor version may break them (`shade/kernel/version.ts`).

## Security rules for every step

These come first. A step that can't meet them waits.

1. **Deny by default.** Every new ability is declared in the plugin's manifest and checked by core when the plugin
   loads. Anything not declared is refused.
2. **Consent covers it.** A new ability a plugin asks for appears on the install consent screen (0044 point 2). A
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

### Step 0: test environments that can run side by side

**Before any parallel work starts.** Every e2e run today shares one test Postgres (port 5433) and fixed ports for the
API, the admin and the site. Two agents running browser tests at once would trample each other.
- Each git worktree gets its own test database name and its own range of ports, derived from the worktree, so runs
  never collide.
- The Playwright configs (core's, `siteE2eConfig` and the plugins' configs) read them.
- Docker resources get names that include the worktree, so they can be cleaned up by name.

About half a day. Decision: none; it is tooling.

### Tracks

The work runs in three tracks, with several agents at once:

| Weeks (rough) | Track A: this plan (core) | Track B: editor foundations (new packages) | Track C: website plugin and editor |
| --- | --- | --- | --- |
| 1–3 | Step 0; steps 1 and 2 in parallel; then 3 | B1 the node tree; then B2 expressions and B3 styles in parallel | — |
| 3–5 | Steps 4 and 5 | B4 the rendering core and renderers, B5 interactions, B6 the accessibility checker | — |
| 5–7 | Step 6 (core adopts B1's node tree) | Hardening, docs | Step 7: the website plugin, data side |
| 7–11 | Follow-ups | — | C1–C8: the editor (see the editor plan) |
| 11–12 | — | — | C9: SHADE's site on the new renderer, old blocks removed |

About twelve weeks of elapsed time with three or four agents at once, instead of eighteen to twenty one after the
other. These are estimates.

**How the agents work:**
- Each step is built by its own agent, in its own git worktree and branch, with one PR and its paired docs PR.
- Claude integrates: reviews each PR, runs every check (CI is off), merges in dependency order, and reports at
  milestones.
- **Contracts first:**
  - B1's tree types are merged before B2–B6 and step 6 start;
  - step 5's SDK names are merged before track C starts.
- **Shared files are worked on by one agent at a time:**
  - the plugin manifest (`kernel/plugins/define.ts`);
  - the SDK exports (`plugin-sdk/*.ts`, `sdk.test.ts`);
  - the admin layout (`apps/admin/app/layouts/default.vue`).

  Steps 1, 3, 4 and 5 touch these files, so they take turns rather than racing.

### Checks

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
  - The visitor reaches the handler as `request.visitor` (`{ id, email }`). It is not an actor: `ctx.actor` stays null,
    and a visitor holds no permissions.
- **Data that belongs to a visitor:**
  - `visitorReference(name)`, like `userReference`, makes a column that refers to a visitor account;
  - `ownedBy(column, request.visitor)` gives the where-clause for "only this visitor's rows";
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
  `request.visitor`, `visitorReference` and `ownedBy`.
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
  - `startSchedules`' `onError`;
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
- **Forwarding** (the last PR of this step): a hook, `onErrorReported`, that plugins may listen to. An official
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

**Decision to record: 0055, "Plugins act as themselves, with permissions they declare" (amends 0050, 0031, 0044 and 0036).**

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
- **Checked like every manifest part:** a slot validated by the loader (`kernel/plugins/manifest-parts.ts`, decision 0048).
  An unknown key is still refused.
- **Contained failures:** each widget, panel and settings section is mounted inside an error boundary, so one
  failing plugin can't break a screen. Its error goes to the error log (step 2) as `plugin:<name>`.
- **Core's screens get the places:**
  - a widget area on the dashboard;
  - a panel area in the entry editor;
  - tabs on Settings.
- **Field forms as host components.** `FieldRenderer` and the field editors become a documented set of components
  in the admin host (`ADMIN_HOST_IMPORTS`). Plugins' screens and the new editor's property panels (editor plan C4,
  C5) build their forms with them instead of copying them.
- **Tests:**
  - the loader refusing a bad slot;
  - a fixture plugin's widget and panel showing for the right editor only;
  - a throwing widget leaving the dashboard working;
  - a fixture plugin page with a form built from host field components;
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

This comes before the website split (steps 6 and 7): the website plugin will be the SDK's largest user and is
released on its own, so it needs a contract and a registry first.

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
- **Shared collections of a required plugin** (decided with Dimitri, decision 0055): a plugin's `uses` may then list
  the collections of plugins it requires, but only those the required plugin marks as shared; the install consent
  names both plugins. Until this step another plugin's collection stays refused at load.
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

## Step 6: core adopts the node tree

**Decision to record: 0058, "Core keeps the node tree; components are data" (amends 0052 and 0013).** It follows the editor
plan's B1 (decision 0060), which defines the tree.

**What changes**
- **Core's block system becomes the node tree.** The blocks field kind (0052) stores B1's node trees; validation,
  tree operations, comparison for reviews and AI changes, and the AI tools all work on them.
  - `shade/blocks` keeps the registry for plugins' own node types and code components;
  - the old block tree's operations (`shade/blocks/tree`) are replaced by B1's.
- **Components are data, not code.** A component is a stored node tree with typed properties, kept in the website
  plugin's library (editor plan C5). So the renderers in SHADE's packages need no code per component, and they stay
  in SHADE's repository, released with it (0042, 0047 point 3 unchanged).
- **The old blocks stay until the new site is built.** The 17 standard blocks, their Astro components, `html.ts` and
  `blocks.css` keep working until editor plan C9 rebuilds SHADE's site, then go.
- **Data sources stay in core (0013).** Loops over them are Each nodes.
- **Tests:** core's tree tests on fixture trees; the blocks field, reviews and AI tools on node trees; the old
  blocks' tests until C9.

**Earlier decisions and what changes**
- **0052:** "the blocks field is the block system's" becomes "the blocks field stores node trees"; the registry
  stays for plugins' node types.
- **0013:** data sources stay; the data blocks (List, Cards) become Each nodes inside starter components (C5).
- **0041** ("blocks as data"): stays true for the node tree.
- **0042**, section 2, and **0047**, point 3: unchanged. The packages stay in SHADE's repository, because components
  are data.

## Step 7: website editing as an official plugin, data side

**Decision to record: 0059, "Website editing is an official plugin" (replaces 0047 points 1–2; 0043 point 3 is back in part: forms stay in core, analytics is already a plugin).**

**What moves to `shadecms/shade-plugin-website`**, a repository of its own with its history, in the workspace like
the other plugins:
- **The collections:** pages, navigation, footer and posts (`shade/features/entries/shared/builtin`). They become the
  plugin's collections with generated tables, as commerce's are (`shade-plugin collections`).
- **The website's features:**
  - theme (its screen and settings; its tokens become the editor's default variables, B3);
  - redirects;
  - item templates and item pages (0021);
  - deploys and the deploy status;
  - the Preview address.
- **Its part of the read API:** the page read model, layout and theme, contributed through a read-API slot. The
  public routes stay under `/api/v1/content`.

**What doesn't move:** the old visual editor. It is dropped, not moved, and the new editor is built in the plugin
(editor plan, track C). Until C1 lands, pages are edited as entries, which is enough while no client is live.

**What stays in core:**
- the node tree (step 6);
- forms and the form builder: systems collect submissions too;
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

**Styles (B3, decision 0062):** the plugin stores a site's styles beside its trees. Saving runs `validateStyles` and
stores the copy it gives back; publishing runs `compileStyles`. Local styles are keyed by tree id and node id, so
saving a tree removes, in the same transaction, the local styles of its nodes that are gone
(`styleReferences(…).orphanLocalStyles`), and deleting a tree removes all of its own.

**Accessibility (B6, decision 0065):** publishing runs `checkAccessibility` on the server with the stored page, its
layout parts, the component library (trees, tree ids, defaults; the frontend's code components marked `code: true`
from its registry, never inferred from a missing tree), the styles and the site's languages, and publishes only when
it gives no errors; warnings are shown. It runs in a worker thread (`node:worker_threads`) with a 30-second budget, and
a run past it doesn't publish. Publishing also runs `validateTree` on the page against the current library's
interfaces. The editor's own run is advisory, in a Web Worker. An `internal` error is reported through the error log
(0054).

**Tests:**
- core's suite without the website plugin: the admin, the read API and the blocks field with no pages;
- styles: saving refuses invalid styles; saving a tree without a node removes that node's local styles, and a new
  node given its id doesn't get them back; deleting a page removes its local styles;
- accessibility: publishing a page with an accessibility error is refused with its issues, also when called
  directly or by the AI tools; a page with warnings only is published; a check past its time budget doesn't publish;
  a page whose component changed after it was saved (now a link inside a link) is refused;
- the plugin's own unit, Postgres and e2e tests (layout, theme, redirects, deploys), moved from core;
- the site's e2e with the plugin installed;
- the architecture test.

**Earlier decisions and what changes**
- **0047**:
  - points 1 and 2 ("The CMS keeps … pages …, blocks, layout, theme, redirects"; "The own-site switch goes … always
    there") are replaced: website editing is an official plugin, installed for clients with a site;
  - the first draft in 0047's history is what this realises, now that the coupling 0047 found is gone;
  - its reasoning about live preview and deploys (they depend on whether a site answers) moves into the plugin.
- **0043**, point 3 (the website out of core): back in part, as an official plugin. Forms stay in core, and analytics is already a plugin (0047).
- **0008** (layout in the visual builder): the header and footer are edited in the new editor (editor plan).
- **0021** (posts and item pages): posts and item pages move into the plugin. Core keeps item paths, through the
  paths registry.
- **0035–0038** (scheduled publishing, custom roles, reviews, releases): unchanged. They work on any collection,
  the plugin's included.
- **0042**, section 1: the index note gains "website editing is an official plugin (0059)".
- **0032**, point 6: answered for website editing.
- **0049**: the Site URL stays in core.
- **0012** and **0044**: core still never knows a plugin. `scripts/plugin-names.mjs` gains `website`.

## Step 8: Better Auth kept within bounds

**Decision to record: 0069, "Better Auth kept within bounds" (amends 0016).** Added 18 October 2026, after
reviewing whether Better Auth still fits SHADE as a base for client systems. It does: it runs in the API's process on
SHADE's own database (no identity server per client), and its plugins cover where SHADE is going (organisations,
an OAuth 2.1 provider, SSO). But it moves fast and had a steady stream of security advisories in 2026, mostly in
plugins SHADE doesn't use: device authorisation, the OIDC provider and MCP plugins (refresh-token replay, weak crypto
defaults), an IPv6 rate-limit bypass, and pre-account hijacking when email and password sign-up is open.

**What changes**
- **Only reviewed parts of Better Auth.** SHADE uses Better Auth's core (email and password, sessions), two-factor
  and passkeys. A test lists the Better Auth plugins SHADE loads (for editors and for visitors) and fails when one is
  added without updating it and 0069. The OIDC provider, MCP and device authorisation plugins are never used. When
  SHADE needs to be an identity provider for a client's own apps, it uses the OAuth 2.1 provider plugin, with its own
  decision and review first.
- **Better Auth never decides permissions.** Sessions come in through Better Auth; what an actor may do is SHADE's
  `can()`, roles, API tokens, the plugin actor and the audit log. Written into 0069, and the architecture test (or a
  lint rule) keeps Better Auth's imports to the users and visitors parts' auth files.
- **Pinned and watched.** Better Auth stays pinned to an exact version (it is: 1.7.6). Before each release, the
  release steps check Better Auth's GitHub security advisories against the pinned version and the plugins in use, and
  the check is recorded in the release notes. Confirm now that 1.7.6 is past every 2026 advisory that touches the parts
  SHADE uses (pre-account hijacking with open visitor sign-up above all), against the official GHSA pages.
- **SHADE's own limits stay in front.** SHADE's Postgres rate limits on sign-in and sign-up (counted per address, IPv6
  included) stay in front of Better Auth's own, so a bypass in Better Auth's limiter doesn't open sign-in.
- **A way out stays open.** SHADE owns its users, roles and visitor tables; replacing Better Auth would mean swapping
  the session and sign-in layer, not the accounts. 0069 says so.

**Tests:** the plugin list test; a test that sign-in and sign-up are limited by SHADE's own limiter for IPv4 and IPv6
addresses (one /64 counted as one address); the import rule.

**When:** before the first client launches. It is listed under *Before launch* in the roadmap too.

**Earlier decisions and what changes**
- **0016:** amended by 0069, which adds the four rules above (reviewed parts only, permissions are SHADE's, pinned
  and watched, SHADE's limits in front) and the way out. 0016 itself gets only its Status line and note.
- **0046** (release infrastructure, proposed): its release steps gain the advisory check.

## Step 9: visitor groups, declared by plugins and enforced by core

**Decision to record: 0070, "Visitor groups, declared by plugins and enforced by core" (amends 0053).** Added
19 October 2026, with Dimitri: client systems need people with different jobs on the frontend (customers, staff of a
location, managers), and without groups in core every plugin would build its own access checks. Written now as
Proposed; it is accepted when built.

**What changes**
- **A plugin declares visitor groups** in its manifest (`visitorGroups`), each with abilities, the lower groups it
  `includes`, an optional `scope` naming one of the plugin's own tables (`scope: 'locations'`: the group is given
  for one row of it, a location or a team), and which groups its members may give (`assigns`). Names are
  namespaced per plugin; the groups are signed and on the consent, and an update that widens them asks again.
- **Core keeps the memberships** (`visitor_memberships`, owned by the visitors part, in privacy's export and erase)
  and **checks before the handler**: a visitor route declares `auth: { visitor: '<ability>' }` and gets 403 without
  it. The SDK gains `inScope(column, visitor, ability)` beside `ownedBy`, and `assignVisitorGroup`, the only way a
  plugin gives groups.
- **Who gives groups:** admins, on the visitor's screen (a new permission, `visitors.groups`); and visitors whose
  group `assigns` lower ones, only in their own scopes, never their own level or above, never another plugin's.
  Every change is audited; giving a group that assigns others raises a security alert.
- **Plugins stay apart:** another plugin's groups only through step 5's `requires` and groups marked `shared`.
- **Bounded on purpose:** one optional scope, no policy language, no per-row permission lists, not multi-tenant, no
  SSO. For internal and small to medium systems (0043); the rest is under 0070's *Revisit when*.

**Tests:** each row of 0070's threat model: a visitor without the group (403), a staff member of one location
reading another (`inScope`), a manager giving their own level or another plugin's group (refused), a removed member
with an old session (refused at once), a plugin without `assigns` giving groups (refused), the consent asking again
when an update adds an ability. The appointments plugin gets staff and manager groups as the first user, with e2e
for both on the site.

**When:** after step 5 (it builds on `requires` and shared parts). Independent of steps 6 and 7.

**Earlier decisions and what changes**
- **0053**, points 1 and 2: amended by 0070 (abilities on visitor routes, `inScope`); 0053 itself gets only its
  Status line and note.
- **0036**: one new permission, `visitors.groups`, in the default admin role.
- **0055**: the consent lists groups and abilities beside the grants.

---

## The decisions at a glance

| New | Title | Amends | Leaves alone, on purpose |
| --- | --- | --- | --- |
| 0053 | Plugin routes for signed-in visitors | 0016, 0039, 0047 (OpenAPI), 0044 pt 2, 0050 pt 1 | 0034 (uploaded routes), 0014 |
| 0054 | An error log and security alerts in core | 0012, 0026, 0016, 0002 | 0019, 0029 (forwarding is opt-in) |
| 0055 | Plugins act as themselves, with permissions they declare | 0050 pt 1, 0031 pts 1–2, 0044 pts 2–3, 0036 | 0050 "What this is not" |
| 0056 | Where plugins appear in the admin | 0044 pt 6, 0048 pt 4 | 0040 pt 3, 0044 pt 9 |
| 0057 | The SDK's promise to plugin authors | 0044 pts 5, 10, 0042 §2, 0046, 0031 | 0023 pt 5 |
| 0058 | Core keeps the node tree; components are data | 0052, 0013 | 0041, 0042 §2, 0047 pt 3 |
| 0059 | Website editing is an official plugin | 0047 pts 1–2, 0043 pt 3 (in part), 0021, 0008, 0042 §1, 0032 pt 6 | 0035–0038, 0049, 0012 |
| 0069 | Better Auth kept within bounds (step 8) | 0016, 0046 | 0053 |
| 0070 | Visitor groups, declared by plugins and enforced by core (step 9) | 0053 pts 1–2, 0036, 0055 | 0016, 0069 |

The editor's own decisions (0060–0068) are listed in the editor plan.

## Effort, roughly
- Step 0: half a day.
- Step 1: 2–3 days.
- Step 2: 3–4 days, plus a day for the forwarding plugin.
- Step 3: 2–3 days, including moving the official plugins' jobs.
- Step 4: 3–4 days.
- Step 5: 2–3 days of code and docs. Publishing waits on 0046's server.
- Step 6: 3–4 days, after the editor plan's B1.
- Step 7: about a week and a half: the three dependencies, the read-API slot, moving pages, layout, theme, redirects
  and posts with their tests, the new repository, and the site and workspace on top.
- Step 8: 1–2 days.
- Step 9: 4–5 days, with the appointments plugin's groups.

Track A alone is about five weeks. With tracks B and C alongside (*Tracks* above), everything is done in about twelve
weeks of elapsed time.

## Proposal: how SHADE describes itself

CLAUDE.md and the docs call SHADE "a self-hosted, block-based CMS". After this plan that undersells what most
clients get. Proposed wording, for Dimitri to decide:

> SHADE (Self-Hostable Adaptive Data Engine) is a self-hosted platform for client systems: collections, accounts,
> permissions, audit, error tracking and privacy built in, extended by signed plugins, with any frontend on top.
> Website editing (pages, a visual editor, layout and theme) is an official plugin that clients with a site
> install.

If accepted, it changes the first paragraph of `CLAUDE.md`, the docs' home and getting-started pages, and the
README. That happens in the PR of step 7, when the plugin makes it true; the editor's part follows with editor plan C9.
