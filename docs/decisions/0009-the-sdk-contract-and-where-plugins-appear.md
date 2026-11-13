# 0009 — The plugin SDK: its contract, what it offers, and where plugins appear

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the old records 0031 (points 1, 4
and its consequences), old 0050, old 0056 and old 0057, with the SDK's parts of old 0044 (point 5), old 0047, old 0053,
old 0055, old 0059 and old 0070.

*Amended* on 11 November 2026 (navigation rework N1, Dimitri's choices of 11 November 2026): the admin has two places, work (the main sidebar) and settings (a menu of its own in five groups: Site, People, Connections, Plugins, Records). A plugin's sidebar entries stand under its own title (or the group it names) in work, or, with `area: 'settings'`, in the settings area's Plugins group; "Extensions" is gone. A plugin's settings form and its settings sections are on its settings page in the Plugins group, no longer a slideover and tabs of Settings.

*Amended* in place on 21 October 2026, settled with Dimitri: the code names of core parts and feature parts
(*Context*, names).

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2 and 3 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 21 October 2026: the capabilities declaration is built ([0008](0008-one-capabilities-declaration.md)); "What changed with this rewrite" says so.

*Amended* on 22 October 2026 (the team and users rename, naming pull requests 6 and 7, [0004](0004-the-code-and-the-api.md) point 18): the SDK's names changed directly in `contract.json` with a release note, without deprecations since 0.1.0 is not released (point 6): `teamMemberReference` (was `userReference`), `userReference` (was `visitorReference`), `assignUserRole`, `PluginUser`, `PluginUserRole`, `PluginUserRoleDefinition`, `PluginUserRoles` (were `assignVisitorGroup` and the `PluginVisitor*` types), the new `PluginUsers` and `PluginUserProfile`, the testing entry's `userRouteContext` (was `visitorRouteContext`), the manifest part `users` (was `visitorGroups`) and `shares.userRoles` (was `shares.visitorGroups`).

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`); `@shadestack/client`'s `callVisitorRoute` is `callUserRoute` (entry `@shadestack/client/user`, was `/visitor`), and the site context's `visitorApiUrl` is `userApiUrl`, renamed directly in `contract.json` with a release note since 0.1.0 is not released. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 28 October 2026 (editor plan C3): a plugin's admin page may be `fullScreen`; it gets the whole window, in
the admin's `full-screen` layout, without the sidebar, and brings its own header with a way back (the website editor).
It stays the plugin's own markup, where its package's stylesheet applies.

*Amended* on 29 October 2026 (editor plan C9, Dimitri, 28 October 2026: "remove now, rebuild next" and the theme on the canvas): the manifest part `blocks`, `defineBlock` and the block types, the block tree helpers, the preview bridge v1 and the admin host's `useBlockOperations`, `BlockPicker` and `FieldBlocks` are removed from the SDK, directly in `contract.json` with a release note (before 0.1.0, as point 4 allows). A plugin's site part (`site/index.ts`) exports only `head`.

*Amended* on 4 November 2026 by [0004](0004-the-code-and-the-api.md) point 19 (error messages by key): the SDK's error helpers
(`notFound`, `forbidden`, `unauthorized`, `conflict`, `validation`) also take a message by key first,
`{ key, params }` (type `MessageKey`), the key under the plugin's own name; additive, with a release note.

*Amended* on 29 October 2026 (the plugins' starter components, Dimitri, 29 October 2026: keep core out): point 21,
plugins hand each other data with `contributes` and `accepts`, never a requirement; untrusted plugins may contribute
(point 20). The website editor takes components from other plugins this way ([0013](0013-website-editing-is-an-official-plugin.md)).

*Amended* on 7 November 2026 (framework adapters versioned on their own, Dimitri, 7 November 2026): point 7. The
framework adapters, `@shadestack/next`, `@shadestack/nuxt` and `@shadestack/sveltekit`, have version lines of their own,
so a new Next.js, Nuxt or SvelteKit major can ship as an adapter release without a SHADE release; every other package
keeps SHADE's version. Each adapter says which SHADE versions it supports as peers on SHADE's packages, one range for
all of them, and which framework versions as explicit peer ranges; it has a changelog of its own; `pnpm
release:packages --publish --adapter <name>` publishes it alone; and a test matrix runs it against its framework's
current major, the next one, and every older major its peer range still promises (`pnpm test:frameworks`).

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 2; Dimitri, 7 November 2026): removed
directly in `contract.json` with a release note (before 0.1.0, as point 4 allows): the field kind `tree`, the admin
host's `FieldTree`, the manifest parts `treeComponents`, `treeEmbeds`, `treeRoles` and `treeInteractions`, the
server entry's types `TreeComponents` and `TreeInteractions` and its `asNodeTree` (now `@shadestack/tree`'s). Added:
`jsonValueType` and `JsonValueType` (shared), `eachSourceIssues` (server), `setCustomRoles` (testing), and `data` in
a json field check's context.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 4; Dimitri, 7 November 2026): removed
directly in `contract.json` with a release note: the server entry's `treeTypes`, `eachSourceIssues` and
`treeFormLookup`, binding types the website plugin now keeps. Added to the server entry, lookups that are not about
trees, for a json field's check: `findDataSource` and `dataSourceParameterIssues` (a data source by name and what its
settings refuse), `findPublishedForms` (published forms by id) and `findMediaTypes` (each media library file's type),
so a plugin no longer reads core's media table.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 5; Dimitri, 7 November 2026): removed directly in `contract.json` with a release note, from the shared,
server and site entries: `PublishedPage`, `PublishedPart`, `PublishedLayout` and `PublishedComponent` (now
`@shadestack/render`'s), `sourceItemValue` (now `@shadestack/render`'s), `ThemeTokens`, `WebFont` and
`DEFAULT_THEME` (the website plugin's own), and `themeToCss`, `themeToCssVariables` and `fontFacesCss` (now
`@shadestack/styles`'). `PublishedSiteData` stays, without `theme` and `fontFaces`. Nothing is added.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 7; Dimitri, 7 November 2026): removed
directly in `contract.json` with a release note: the `@shadestack/plugin-sdk/build` entry (the tree and style builders
and the starter helpers), `NodeTree`, `TreeNode` and `TreeOperationError`, the binding types (`fieldExpressionType`,
`fieldsExpressionType`, `sourceItemType`, `bindableValues`, `SITE_EXPRESSION_TYPE`, `VISITOR_EXPRESSION_TYPE`), the
canvas protocol's names (now `@shadestack/tree/canvas`), `NavigationContent`, `FooterContent` and `NavigationItem` (the
website plugin's), and the testing entry's `checkComponent`, `CheckComponentOptions` and `ComponentInCode`. The editor's
names are the website plugin's SDK, `@shadestack/plugin-website/sdk` and `/sdk/testing`, a package with its own
version line like the adapters' (point 7; [0013](0013-website-editing-is-an-official-plugin.md) point 20); point 1 lets a
plugin that gives the website plugin starters import it. A server package no longer gets `@shadestack/plugin-sdk/build`
from the instance (`SHARED_MODULES`). `AnswerType` stays, as plain data. Nothing is added.

## Context
Every plugin, official or a client's own, is built on one package: `@shadestack/plugin-sdk`. It began (old 0031) as one
entry point so plugins stopped importing core's internal files by relative path; commerce and appointments then used
about 20 of them, and a refactor in core could break a plugin without anyone seeing it. It was trimmed (old 0050) when
it turned out to hand plugins every core table and any plugin's secrets. It became a written promise (old 0057), with a
contract file, deprecations, a changelog and real versions. Plugins got places in the admin beyond their own pages
(old 0056).

What changed with this rewrite:
- "Uploaded" and "signed" plugins are now untrusted and trusted plugins ([0007](0007-trusted-and-untrusted-plugins.md)).
  What the old records gave only to "plugins with full access" is for trusted plugins.
- The signed abilities kinds this record's parts added (`adminPlaces`, `sharedCollections`, `sharedVisitorGroups`)
  become entries of the one capabilities declaration of [0008](0008-one-capabilities-declaration.md), as built
  (`adminPlaces`, `sharedCollections`, and `users` for shared roles); a package built before is read through its signed
  `abilities`.
- Publishing goes to npm under the owned `@shadestack` scope, with GitHub's runners, not to RG Digital's own registry
  (old 0046, old 0057 point 5). How releases work is in [0020](0020-releases-licence-and-names.md); this record keeps
  what the SDK's package promises.
- 0.1.0 has no release date, so the deprecation rule binds from the first release; before it, names change directly
  (point 6).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): the
  **manifest** is the `definePlugin` object in a plugin's `plugin.ts`, and its top-level keys are **manifest parts**:
  **core parts** (was "kernel parts"; `KERNEL_PARTS` is now `CORE_PARTS`) and **feature parts** (was "slots";
  `PluginSlot` is now `ManifestPart`, and each feature's `plugin-slot.ts` its `manifest.ts`); user routes,
  user roles and user accounts (was visitor routes, visitor groups and visitor accounts); team members (was editors);
  the content API (was the read API); `Published*` shapes (was `Public*`); `content.read` (was `site.read`); rebuild and
  `rebuild.request` (was `deploy.request`). Where code still uses an old name it is renamed by the naming pull requests
  ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
1. **One entry for plugins.** `@shadestack/plugin-sdk` is the only package a plugin imports from SHADE, beside its own
   folder and, for a plugin that gives the website plugin starter components, the website plugin's SDK
   (`@shadestack/plugin-website/sdk`, an optional peer, [0013](0013-website-editing-is-an-official-plugin.md) point 13); a lint rule holds the official plugins and the template to it. Its entry points are `/shared`, `/server`,
   `/site`, `/testing`, `/test-database` and `/contract`, as its `package.json` `exports` give them. Shared libraries
   (Vue, Nuxt UI, Zod, the database client) come from SHADE and are never bundled by the plugin (old 0044 point 5).
   Behind the SDK, core may change freely. Core's feature that manages plugins is `features/plugin-manager` (renamed
   from `features/plugins`, old 0031 point 4), so "plugins" means the plugins themselves.
2. **Core's tables are not in the SDK.** A plugin reaches core's data through services that check permissions, validate,
   write in a transaction and audit (old 0050 point 1, old 0055 point 4). In place of the tables:
   - `teamMemberReference(name)`: a column referring to a team member, set to null when the team member is deleted;
   - `userReference(name)`: a column referring to a user account, on delete cascade
     ([0011](0011-visitors-routes-and-groups.md));
   - the two swapped meaning in two steps of one release (22 October 2026): the team PR gave the team's reference a
     team name (`teamMemberReference`, was `userReference`), and the users PR made `userReference` the user account's
     (was `visitorReference`) ([0004](0004-the-code-and-the-api.md) point 18);
   - `isSitePath(db, path)`, `getPaymentById` (also inside a transaction), `collectionReferences` (the core tables a
     collection's columns may point at: `media`; for its generated tables only, a check reads a file's type with
     `findMediaTypes`);
   - the content services: `listEntries`, `getEntry`, `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`,
     `deleteEntry`, `listMedia`, `getMedia`, `uploadMedia`, each checking the context's actor;
   - `actAsPlugin(ctx)`: the context of the plugin's own actor, for a data source that reads with the plugin's grants
     ([0008](0008-one-capabilities-declaration.md) holds the plugin actor);
   - for users: `ownedBy`, `inScope`, `assignUserRole` (giving user roles; renamed by the users PR)
     ([0011](0011-visitors-routes-and-groups.md)).

   Tests keep `tables` from `@shadestack/plugin-sdk/testing`, to seed and check an instance, and make a proper plugin
   context with `pluginContext`. The testing harness is for tests and follows core's services more loosely than the SDK
   does (old 0050).
3. **A plugin reads its own settings only.** `getPluginSettings` answers for the plugin core recorded on the context it
   made (`pluginOfContext`), never for a name a plugin's code sets on a context of its own (FORBIDDEN otherwise). Core's
   own code reads any plugin's settings with `readPluginSettings`, which is not in the SDK.
4. **Plugins audit their own actions.** `recordAudit` and `SYSTEM_ACTOR_ID` stay in the SDK; the system's actions are
   told apart from a plugin's by the actor's role and name and by `audit_log.actor_plugin`.
5. **The SDK's names are a contract** (`shade/plugin-sdk/contract.json`, rules in `contract.ts`, exported as
   `@shadestack/plugin-sdk/contract`). It lists per entry every name a plugin may rely on, with `since` (the SHADE
   version that added it) and its kind:
   - each entry point's exports, values and types alike, as TypeScript sees them (`tools/exports.ts`);
   - the manifest's parts (`manifest`): the core parts and every feature part;
   - the admin host's names a plugin's admin screens use without importing them: `ADMIN_HOST_IMPORTS`,
     `ADMIN_VUE_IMPORTS` and `ADMIN_HOST_COMPONENTS`.

   `sdk.test.ts` holds the SDK to it with `contractProblems`: a name the SDK has that the contract does not list fails,
   so does one of another kind, and so does a listed name that is gone without a deprecation; an entry point that is
   gone counts as all its names gone. The first contract is SHADE 0.1.0's: every name, `since: "0.1.0"`.
6. **A name goes only after a deprecation kept for a minor version, from the first release.** 0.1.0 has no release
   date. Until it is released, SDK names change directly in `contract.json` with a release note, without deprecations;
   the naming pull requests ([0004](0004-the-code-and-the-api.md) point 18) do so. From the first release, a name gets
   `deprecated: { in, use?, note? }` in the contract and a `@deprecated` tag on its declaration (the test checks both
   agree). It may be listed as `removed` no earlier than the next minor (`earliestRemoval`); the test refuses an earlier
   removal, a removal without a deprecation, a deprecation dated before the name was added, and a removal whose
   deprecating version was never released (no `date` in `releases`). A plugin that uses a deprecated name is warned
   about by name:
   - when the API loads it (`pluginDeprecationWarnings` in `apps/api/src/plugin-packages.ts`): the manifest parts it
     sets and the SDK names its `plugin.mjs` imports (`sdkImportsOf`);
   - when `shade-plugin build` packages it, the same plus the admin host names its screens use
     (`deprecatedHostNamesIn`).

   Types and namespace imports are invisible to the API; the `@deprecated` tag covers them when the plugin is
   type-checked. Comparing with the last release tag's contract waits for the first release.
7. **SHADE's version is the SDK's.** The SDK, `@shadestack/core` and the packages frontends build on
   (`@shadestack/client`, `astro`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`) carry SHADE's
   version and move with it (`compat.test.ts` and the release script check it). The framework adapters do not
   (amended 7 November 2026):
   - **The website plugin's package, `@shadestack/plugin-website`, has a version line of its own too** (7 November
     2026, [0013](0013-website-editing-is-an-official-plugin.md) point 20): `versioning: 'own'`, the plugin SDK as a
     peer with one range, and a changelog of its own; it lives in its own repository, so the release script's checks
     reach it once its release job is built.
   - **`@shadestack/next`, `@shadestack/nuxt` and `@shadestack/sveltekit` have version lines of their own**
     (`versioning: 'own'` in their package.json), so a new major of their framework ships as an adapter release, with
     no SHADE release, and a SHADE release needs no adapter release while the adapters' ranges hold it. `@shadestack/astro`
     stays on SHADE's line: SHADE's own site and the plugins' site parts build on it, and the SDK depends on it at
     SHADE's exact version (point 9).
   - **An adapter supports a range of SHADE versions:** it takes `@shadestack/client`, `@shadestack/render` and
     `@shadestack/interactions` as peers (never as dependencies), all with one range (`^0.1.0`), within one major as
     point 10's ranges are; the release script refuses a range that leaves out the SHADE version in the workspace, the
     one its tests ran against. So a SHADE release that an adapter's range leaves out (before 1.0, a new minor) stops
     until that adapter has a release whose range takes it.
   - **Its framework by explicit ranges**, one caret per major it is tested on: Next.js `^15.0.0 || ^16.0.0` with React
     `^19.0.0`, Nuxt and `@nuxt/kit` `^4.0.0` with Vue `^3.5.0`, Svelte `^5.0.0`. A major joins the range once the
     framework matrix passes on it (below), in an adapter release.
   - **A changelog per adapter** (`packages/<adapter>/CHANGELOG.md`, written by hand: a `## <version>` section per
     release, saying the SHADE and framework versions it supports); the release script refuses a version without its
     section. The SDK's changelog (point 8) keeps the SDK's names only.
   - **Released alone:** `pnpm release:packages --publish` publishes SHADE's packages; `--publish --adapter <name>`
     (`next`, `nuxt`, `sveltekit`; more than once for several) publishes only those adapters, at their own versions.
     Every run packs and checks every package, the adapters too.
   - **The framework matrix** (`pnpm test:frameworks`, `scripts/framework-matrix.mjs`): each adapter's typecheck, its
     tests (the rendering core's conformance suite) and the render bundles' browser tests
     (`e2e/tests/render-frameworks.spec.ts`, `render-deferred.spec.ts`), against the framework version the lockfile
     installs (`current`) and against the newest version of its next major that pnpm may install, a release or else a
     pre-release, at least `minimumReleaseAge` old (`next`, none while there is no such version), at the newest release
     of each older major its peer range still promises (Next.js 15 while the range says `^15.0.0 || ^16.0.0`), or an
     exact version.
     Another version is installed into the adapter's folder in CI only, on a checkout that is thrown away, never in the
     lockfile; CI runs the lines nightly and one by hand ([0020](0020-releases-licence-and-names.md)).
   - From 1.0, removing or changing a name is a major version: the test allows a removal only in an `x.0.0`, and only a
     whole minor version after its deprecation. A plugin's `shade` range (`^1.4.0`) then promises every 1.x from 1.4.
   - Before 1.0 (now, 0.1.0), a minor version may still break plugins, and `^0.1.0` means 0.1.x only. Already true:
     every name is in the contract and every change is in the changelog. From the first release, nothing goes without a
     deprecation kept for a minor version (point 6).
8. **A changelog written from the contract** (`shade/plugin-sdk/CHANGELOG.md`, `pnpm sdk:changelog`, `changelogOf`):
   what each version added, deprecated and removed, with the release's notes (`releases` in the contract). `sdk.test.ts`
   fails while the file differs.
9. **The SDK's package depends on core's.** `@shadestack/plugin-sdk` depends on `@shadestack/core` at SHADE's exact
   version (never a range) and imports core through it (Dimitri, 19 October 2026: "have the sdk depend on the package"),
   instead of carrying about 360 copied core files. Staging (`pnpm release:packages`, `scripts/release-packages.mjs`)
   rewrites each relative import of another published package's file into an import of that package, by its `exports`,
   else by `@shadestack/core/internal/<path>` (`INTERNAL_EXPORT`), which `@shadestack/core` has only as published.
   `internal/` is not a name a plugin may rely on. The two Astro components of `/site` come through `@shadestack/astro`;
   the test database's scripts are copied in. The packages stay `private` in the workspace, so a stray `pnpm publish`
   refuses them; only the release script publishes, and only with `--publish`. Where it publishes, and with which token,
   is [0020](0020-releases-licence-and-names.md).
10. **Plugins depend on plugins: `requires`.** The manifest names each required plugin with a range:
    `requires: { website: '^1.0.0' }` (a list is refused with a message saying so).
    - The range stays within one major version (Dimitri, 19 October 2026: "with in major, ensures that no rerelease is
      needed for patch fixes"): an exact version, `^` or `~` (`isRangeWithinMajor`, `kernel/plugins/compat.ts`). `*`,
      `x`, an open end and ranges across majors are refused naming both plugins (`requiresRangeProblem`), by
      `validatePlugin` (load and `shade-plugin build`) and at install. The `shade` range keeps npm's forms.
    - Required plugins load first; a cycle is refused (`Plugins "hen" → "egg" → "hen" require each other in a
      cycle`); a missing one or one of another version is refused naming both
      (`Plugin "reader" requires "shelf" ^1.0.0, but "shelf" is 2.0.0`).
    - At the API's start a plugin whose requirements are not met is left out with the plugins that build on it
      (`withRequirementsMet`, `leftOut` reason `requires`); the rest start. The Plugins screen says why, and so do the
      log and the error log. The loader itself still refuses such a set.
    - A plugin counts as off while a plugin it requires is off (`isPluginOn`). Switching off, uninstalling or removing a
      plugin that an enabled plugin requires is refused (CONFLICT, `plugins.manage`); switching one on needs its
      required plugins on first. Uninstalling names the plugins that build on it while they are off (`builtOnBy`).
    - Versions are read as npm reads them, a pre-release before its release (`1.2.0-beta.1` is not `^1.2.0`).
    - `requires` is in the package, covered by its signature or approval hash; at start a manifest that requires other
      plugins than the signed list is left out. Installing checks it against what is installed, both ways (a new plugin,
      and an update of a plugin others build on).
11. **`shares`: what a plugin offers the plugins that require it.**
    - `shares.collections`: its own collections only. A requiring plugin's `uses` may then list actions of them; a
      collection not shared, or of a plugin not required, is refused at load, left out at start and refused at install.
      A grant on a shared collection goes through core's content services as `plugin:<name>`; the never-grantable list
      ([0008](0008-one-capabilities-declaration.md)) still holds.
    - At install, whose collection a grant names is settled by the plugin that declares or shares it, else by the
      namespace rule over every installed plugin (old 0057 point 7).
    - shared roles (`shares.userRoles`, was `shares.visitorGroups`): user roles whose abilities a requiring plugin may check
      ([0011](0011-visitors-routes-and-groups.md)).
    - Any other key is refused. Both are capabilities on the consent, naming both plugins ("Read Shelf items, drafts
      included (shared by the shelf plugin)"); an update that starts using a shared collection, or a provider that
      shares more, asks again.
12. **Where a plugin appears in the admin** (the manifest's `admin` part, the plugin manager's feature part,
    `features/plugin-manager/shared/admin-parts.ts`, each a `.vue` file compiled by `shade-plugin build` into
    `admin-dist/`):
    - pages and sidebar entries under `/plugins/<name>/`, in "Extensions", or in a sidebar group of its own
      (`sidebar: { group: { label, icon }, entries }`) after core's groups;
    - `widgets`: dashboard cards, `{ id, label, file, requires, size }`, `size` `small` (default), `medium` or `large`;
    - `panels`: beside the entry editor of the named collections, `{ id, label, file, requires, collections }`; it gets
      the entry read-only (`PluginPanelProps`), changes it only through the API with the team member's rights and emits
      `changed` so the editor reloads the entry (unless it has unsaved changes, whose save then meets the usual
      conflict). Only core's collections and the plugin's own, not yet a shared collection of a required plugin (see
      Revisit when);
    - `settings`: a tab of the Settings screen, `{ id, label, file }` (`PluginSettingsProps`). Core's own settings stay
      together on the first tab, "Site" (Dimitri's ruling); without plugin sections there are no tabs.

    `label` is a translation key of the plugin's texts or plain text.
13. **Who sees what.** Nothing of a plugin shows while it is off. Widgets and panels need `requires` (nothing shows to
    every team member by default): one of the plugin's own actions, a core action, or an action of core's or the
    plugin's own collections. Settings sections are plugin configuration and show to admins only (`plugins.manage`;
    Dimitri's rule: only admins do anything plugin-related); they take no `requires`. The API sends them only to admins
    (`pluginPackagesAdmin`), and every route a section calls checks `plugins.manage` itself: the plugin's session routes
    start with `assertPluginAdmin(ctx)`, or the section saves through core's `PUT /api/plugins/catalog/<name>/settings`.
    Hiding is a convenience; the API decides.
14. **Checked strictly.** The feature part's schema (`PluginAdminPart`) refuses a key SHADE doesn't know at every level;
    ids are kebab-case and unique per kind; files are `.vue` inside the plugin's folder (no `..`, no absolute path);
    `requires` must be known; paths and badges have no `.` or `..` segment, `//`, backslash or `%` (`adminPathProblem`);
    `locales` is a folder inside the plugin's. Every problem is listed at once and a load with one bad part registers
    nothing.
15. **Contained failures.** Each widget, panel and settings section is mounted in its own error boundary and `Suspense`
    (`PluginPart`). A failure shows a notice naming the part, never the error, and is reported once per part and message
    to `POST /api/errors/plugin-parts` (`reportPluginPartError`): stored as `source: 'plugin:<name>'`, the part as
    scope, the admin's path without query string, never who was signed in, marked `reported: 'browser'`, with a
    fingerprint that includes the part. The route takes signed-in team members only, parts of trusted plugins that are
    on (`pluginHasAdminPart`, NOT_FOUND otherwise), 16 KB at most, 30 reports per account in ten minutes, the session
    routes' origin check, and an overflow group past 50 new groups an hour. Errors a plugin's code raises outside Vue (a
    timer, a promise nobody waits for) are not Vue's to catch, so no part boundary reports them. How the error log
    treats browser reports is [0019](0019-errors-alerts-and-security-testing.md).
16. **Field forms as host components.** `ADMIN_HOST_COMPONENTS` (`plugin-manager/shared/admin-host.ts`) lists what a
    plugin's screens build forms with: `FieldForm` (a form from field descriptors with the server's issues beside them;
    `EntryForm` is built on it), `FieldRenderer`, and every field kind's editor. They are part of the contract;
    `apps/admin/scripts/plugin-host.test.ts` checks the admin has each.
17. **Where a package shows is on the consent, for information.** Widgets, panels and settings sections give a plugin no
    data access its admin code did not have, but a widget runs by itself in every eligible team member's session each
    time the dashboard loads. So `shade-plugin build` writes the places (widgets' ids, panels' collections, settings
    sections' ids) into the package, covered by the signature or approval hash; the consent lists them under "Where it
    shows in the admin", marks the new ones, and asks nothing for them; at start a package that shows in more places
    than its list says is left out (`unlistedAdminPlaces`). In [0008](0008-one-capabilities-declaration.md) this is an
    information-only entry of the declaration.
18. **A package's stylesheet applies to its own markup only.** `shade-plugin build` puts every style rule under
    `:where([data-shade-plugin="<name>"])` (`plugin-sdk/tools/scope-css.ts`); the admin renders the plugin's pages,
    parts and overlays inside such an element (`PluginScope`, `display: contents`; the host's `useOverlay`). Global
    at-rules are checked: `@keyframes`, `@counter-style` and `@font-face` names start with `<name>-`; `@property`,
    `@font-palette-values` and `@position-try` names with `--<name>-`; any other global at-rule, `@scope` and `@import`
    are refused, naming the plugin and the rule. In an `@font-face`, every `font-family` must carry the prefix, since a
    browser uses the last one. Tailwind's own output from the admin's theme is exempt. Layer order statements stay; the
    admin's stylesheet loads first. Dark mode is Tailwind's `dark:` variant. A selector naming what is outside the
    plugin's markup (`html`, `:root`, `body`, `.dark .card`) matches nothing. The scoping keeps a package's mistakes off
    the admin's screens; it does not contain a hostile package, whose code can add styles of its own at runtime.
19. **The rest of the SDK's surface**, listed here and used by [0013](0013-website-editing-is-an-official-plugin.md) and
    others: the content API's manifest part (`read` today; read models under `/api/v1/content/<plugin>/…`, the
    `content` capability), `paths` with the `onAddressesMoved` hook, `createPreviewToken` and `readPreviewToken`, the
    `rebuild` target and `requestRebuild` (the `rebuild` capability), `saveChecks`,
    `publishChecks`, `publishPrechecks`, `mediaUsers`, `adminFrames`, the `onPluginSwitch` hook,
    `versionsAwaitingPublish`, a head part for a plugin's site parts (an Astro component in every page's `<head>` while
    the plugin is on, old 0047), `crossOrigin: true` on a public route (`Cross-Origin-Resource-Policy: cross-origin`),
    and `callUserRoute` in `@shadestack/client`. Deprecated names kept by the promise: `createRedirect`,
    `getPublicPage`, `listPublicPages`, `listPublicRedirects` in `/testing` (old 0059 point 10); the shapes they give
    are the `Published*` ones (was `Public*`), and before 0.1.0 is released they may go directly (point 6).
20. **Untrusted plugins get none of points 10-18.** They may not have `requires`, `shares`, `uses` or any `admin` part;
    they keep admin pages described with fields, for admins only ([0007](0007-trusted-and-untrusted-plugins.md)). A
    sandbox package declares its capabilities like a server package does
    ([0008](0008-one-capabilities-declaration.md)). They may contribute (point 21), never accept.
21. **Contributions: data one plugin hands another, never a requirement** (`kernel/plugins/contributions.ts`). A
    plugin declares `contributes: { <plugin>: { <key>: data } }`, plain JSON of at most 256 KB in all, such as
    `{ website: { starters: [...] } }`; the receiver declares `accepts: { <key>: schema }` (trusted plugins only) and
    reads what it is given with `pluginContributions(name, key)`. Core passes the data on and never knows what it is.
    - A contribution counts only while both plugins are installed and on. Neither requires the other: a client who
      uses the shop without website editing installs the shop alone, and nothing of its contribution happens.
    - Each contribution is parsed by the receiver's schema when read, never at start: a receiver that changes what it
      accepts leaves out what no longer fits (`contributionIssues` says why) instead of keeping SHADE from starting.
      What a receiver does with it is the receiver's to check: the website editor checks a given component as any
      component, refuses raw HTML in it, and only shows it when an admin adds it.
    - Not a capability and not on the consent: data handed over gives the giver nothing of the receiver's, and the
      receiver decides what it takes. Rejected: a core part per kind of data (`starters` in core would put website
      words into core), and a plugin-to-plugin API through `requires` (bookings would need website editing).

## Rejected alternatives
- **Core's tables in the SDK** (as first built): every core table, users and API tokens included, for three real uses.
- **`getPluginSettings(ctx, name)` by name**: one plugin's code could read another's secrets.
- **`requires` as a list, or ranges across major versions** (`*`, `>=1.0.0`, `1.x || 2.x`): a major version that changes
  or stops sharing what a plugin uses would run under it unreviewed. A plugin that works with two majors of another is
  released once for each.
- **The SDK carrying a copy of core's files**: about 360 files, drifting from core's own.
- **Settings tabs for core's own settings now**: it would change every admin's screen and the plugins' browser tests for
  no need yet; Settings is reorganised when the need shows.
- **Listing nothing on the consent for admin places**, since a trusted plugin's access covers them: listing is safer, an
  admin sees that a widget runs on every team member's dashboard.
- **A sub-layer for plugin CSS** (`@layer utilities.plugins`, this step's first fix): by the cascade's layer rules a
  class directly in the admin's `utilities` layer beats every rule of its sub-layers, so a plugin's `md:block` lost to
  the admin's `hidden`; and unscoped `<style>` blocks still applied everywhere.
- **Panels beside another plugin's collections without `requires`**: a panel would read data its plugin was never given.
- **A workspace range or a bare range without an owned scope** for a new plugin's SDK dependency: anyone could publish
  under the name on the public registry (dependency confusion). With the scope owned on npm
  ([0020](0020-releases-licence-and-names.md)), the template may write the published range.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A plugin reading another plugin's settings and secrets through a context it copied or built (`{ ...ctx, plugin }`, `{ db, vault }`) | `getPluginSettings` answers only on a context core made for that plugin (`pluginOfContext`) | `plugins.test.ts`: "keeps secrets encrypted and never sends them back" |
| A plugin picking which plugin `actAsPlugin` acts as | Core's record of the contexts it made | `plugin-sdk/content.test.ts`: "never lets a plugin's code pick the plugin actAsPlugin acts as" |
| A plugin reading or changing another plugin's collections without that plugin sharing them | Only shared collections of a required plugin, only the actions its signed `uses` list; refused at load and install, left out at start | `loader.test.ts`: "grants a required plugin's shared collections, never one it does not share, nor any of a plugin not required", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares, …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, …" |
| An update quietly using another plugin's shared collection, or a provider quietly sharing more | Both are in the declaration; the consent marks them new and installing needs consent | `packages.test.ts`: "installs a plugin that builds on another …" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on, its version and the shared collections it uses | e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins …" |
| A plugin running against a version of the one it builds on it was not made for | The range and shared collections are checked at install (both ways) and at every start | `loader.test.ts`: "refuses a plugin whose required plugin is missing or of another version, …"; `compat.test.ts`: "puts a pre-release before its release …" |
| A plugin half-working while its required plugin is off, or the provider removed under it | It counts as off; switching off, uninstalling and removing are refused while an enabled plugin needs it; admins only | `loader.test.ts`: "counts a plugin as off while a plugin it requires is off"; `plugins.test.ts`: "switches plugins on and off in the order their requirements allow", "counts a plugin as off while a plugin it requires is off, and never uninstalls or removes …", "leaves plugin management to admins" |
| One package with an unmet requirement keeping the instance from starting | Left out at start with the plugins that build on it | `loader.test.ts`: "leaves out, for the API's start, a plugin whose requirements are not met, …"; e2e `plugins-packages.spec.ts` (needs-probe) |
| A plugin named `constructor` counted as required by every plugin, or crashing an install | `requires` is read by its own entries only | `loader.test.ts`: "reads requires by its own entries only: …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0009)" (its `constructor` case) |
| Plugins requiring each other, to loop the load order or the switch | A cycle is refused at load; the switch's walk stops at a plugin it has seen | `loader.test.ts`: "refuses … plugins that require each other" |
| A malformed `requires` or `shares`, or sharing what isn't its own | `validatePlugin`; the collections manifest part; unknown `shares` keys refused | `loader.test.ts`: "refuses requires that is a list, names no plugin, has a range not within one major version or names itself", "refuses to share what is not its own collection or user role, or anything but collections and user roles" |
| A plugin taking any future major version of the one it builds on | Ranges stay within one major version | `compat.test.ts`: "isRangeWithinMajor …"; `packages.test.ts`: "installs a plugin that builds on another …" |
| An untrusted plugin using `requires` or `shares` | Not a part it may have | `loader.test.ts`: "leaves requires and shares to plugins with full access …" |
| A requirement edited into a package after signing | `requires` is covered by the signature; the manifest's must equal the signed one | `package.test.ts`: "writes the plugins it builds on into the package, covered by its signature"; `plugin-packages.test.ts` (API): "refuses a package whose manifest requires other plugins than its signed list says" |
| A SHADE update silently dropping an SDK name, type, manifest part, host name or entry point | The contract; removals only after a released deprecation and a minor version (from 1.0, in a major) | `contract.test.ts`: "refuses a name it doesn't list, one listed of another kind, and one removed or renamed without a deprecation", "keeps a deprecated name for at least one minor version …", "from SHADE 1.0, removes a name only in a major version", "counts an entry point that is gone as every name of it gone", "refuses a deprecation dated before the name was added, and a removal whose deprecation never shipped"; `sdk.test.ts`: "is kept: …", "offers exactly the entry points the contract lists …", "exports at runtime exactly the values the contract lists …" |
| A plugin author not noticing a deprecation | Warnings naming the plugin at load and at build | `plugin-packages.test.ts` (API): "warns about each, naming the plugin …"; `package.test.ts`: "warns, naming the plugin, about each deprecated name it uses …"; `contract.test.ts`: "says which are deprecated, with a warning …" |
| A changelog that says something else than what changed | Written from the contract and checked | `sdk.test.ts`: "has a changelog that says what the contract says"; `contract.test.ts`: "lists per version, newest first, …" |
| A site's adapter running on a SHADE version, or a framework major, it was never tested with | An adapter's SHADE packages are peers with one range, which the release script refuses when it leaves out the SHADE it was tested on; its framework peers are explicit ranges, a major joining once the framework matrix passes on it | `release-packages.test.ts`: "refuses an adapter that depends on SHADE's packages, gives them different ranges, leaves out SHADE's version, or has no changelog section for its version"; `compat.test.ts`: "is not the framework adapters' version: …"; `framework-matrix.test.ts` |
| Publishing what the packages don't use (tests, `.env`, fixtures) or something broken | Staged with only the files the entry points reach; the tarball checked | `release-packages.test.ts`: "takes exactly the files its entry points reach …", "stages the SDK as its folder: core through core's package at SHADE's exact version, no core file in it", "refuses an SDK tarball that holds core's files, …", "stages SHADE's own SDK without core's files …", "refuses a version other than SHADE's, a dependency that is not published, …" |
| Publishing by mistake, over plain http, or a token in a repository | `private` packages; only the script publishes, only with `--publish`, only to an https registry it is given | `release-packages.test.ts`: "publishes only to an https registry it is given", "is a dry run unless told to publish, whatever registry the environment names" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | Today `init` writes a range only with a registry it is given, else the workspace's SDK; once the scope is published on npm ([0020](0020-releases-licence-and-names.md)), the scope is SHADE's own | `template.test.ts`: "depends on the published SDK of this SHADE version from the registry it is given, else on the workspace's, never on the public npm registry …"; the npm form: to be built |
| Using a package registry to get code onto an instance | An instance never installs from a registry: only trusted (signed or approved) packages ([0007](0007-trusted-and-untrusted-plugins.md)) | `packages.test.ts`: "installs only what a trusted key signed, …" |
| An admin part SHADE doesn't check slipping through | Strict schema at every level; a bad load registers nothing | `admin-parts.test.ts`: "refuses a key it does not know, at every level …", "lists every problem at once, and a load with one bad part registers nothing" |
| A widget or panel shown to every team member | `requires` required, and known | `admin-parts.test.ts`: "refuses a widget or panel without requires …", "refuses requires that are another plugin's, undeclared, or unknown to SHADE" |
| A plugin's configuration shown to or changed by a team member with the editor role or a custom role | Sections to `plugins.manage` holders only; every section route checks it | `admin-parts.test.ts`: "refuses a settings section with requires …", "hands every signed-in editor the widgets and panels, and settings sections to admins only"; `plugin-sdk/server.test.ts`: "lets admins through, and refuses everyone else …"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A panel changing an entry with more than the team member's rights | Saving goes through the API as the team member | e2e `slots.spec.ts`: "puts its panel beside the form editor: it reads the entry, and changes it only through the API" |
| A part's file reaching outside the plugin's folder at build | `.vue` inside the folder only | `admin-parts.test.ts`: "refuses ids that are not kebab-case …, and files outside the plugin's folder" |
| One failing plugin breaking the dashboard, the editor or Settings | Own error boundary and `Suspense` per part | e2e `slots.spec.ts`: "… a widget that throws leaves the dashboard working, its error in the log", "puts its panel beside the form editor: …", "gives an admin its settings section as a tab of Settings" |
| A team member's text quoted in admins' alert emails as a plugin's error | Reports marked `reported: 'browser'`, counted, never quoted | `alerts.test.ts`: "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors" |
| A report hiding a plugin's server error or reopening it | The fingerprint includes the part | `errors.test.ts`: "keeps a report apart from the plugin's server-side groups …" |
| Reports made up for a plugin that is off | `pluginHasAdminPart` knows enabled plugins' parts only | `admin-parts.test.ts`: "knows the loaded plugins' widgets, panels and settings sections, and nothing else" |
| Flooding the error log or the inboxes with made-up reports | Signed-in team members only, 30 per account in ten minutes, 16 KB, an overflow group past 50 an hour | `errors.test.ts`: "takes reports from signed-in editors only …", "counts made-up errors past the hourly limit in one overflow group …"; `plugin-part-errors.test.ts`: "refuses anyone not signed in …", "takes at most 16 KB, and 30 reports per account in ten minutes" |
| Another site sending reports with a team member's cookie | The session routes' origin check | `plugin-part-errors.test.ts`: "refuses a report another site's page sends, before anything is read" |
| A report carrying personal data | Only the error, part and path without query | `errors.test.ts`: "records a failing widget as the plugin's error …" |
| A package's stylesheet restyling the admin | Every rule under the plugin's root; markup inside `PluginScope` | `scope-css.test.ts`: "puts every style rule under the plugin's root, …"; `package.test.ts`: "compiles dashboard widgets, entry panels and settings sections like pages …"; e2e `slots.spec.ts`: "applies a package's stylesheet to the plugin's own markup only, …" |
| A stylesheet reaching past the scoping (`@scope (body)`, `@import`, `@keyframes spin`) | The build refuses them; Tailwind's own output exempt | `scope-css.test.ts`: "refuses @scope and @import, …", "refuses a global name without the plugin's prefix …", "takes Tailwind's own keyframes and registered properties …"; `package.test.ts`: "builds Tailwind's own keyframes, and refuses a global name of the plugin's own without its prefix" |
| A link, page or badge resolving outside the plugin's paths, or texts read from outside its folder | `adminPathProblem`; `locales` inside the folder | `admin-parts.test.ts`: "keeps pages and sidebar entries under the plugin's own paths", "reads the plugin's admin texts from a folder inside its own" |
| An untrusted plugin putting code into the admin | The admin manifest part accepts no untrusted plugins | `admin-parts.test.ts`: "leaves admin parts to plugins with full access …" |
| An update quietly adding admin parts | Listed for information, signed, checked at start | `admin-parts.test.ts`: "asks no new consent …"; `packages.test.ts`: "lists where an update shows in the admin for information …", "lists where it shows in the admin, and finds the places its signed list leaves out"; `plugin-packages.test.ts` (API): "refuses a package whose manifest shows in more places of the admin than its signed list says" |
| A host component a plugin's screens rely on missing from the admin | The admin is checked against `ADMIN_HOST_COMPONENTS` | `apps/admin/scripts/plugin-host.test.ts` |
| A contribution carrying code, filling memory, or reaching a plugin that is off | Plain JSON only, 256 KB at most, checked at load; counted only while both plugins are on | `contributions.test.ts` (kernel): "checks a manifest's contributions on their own …"; `contributions.test.ts` (plugin manager): "hands the receiver what trusted and untrusted plugins that are on give it, …" |
| A receiver changing its schema and stopping SHADE from starting, or taking what doesn't fit | Parsed by the receiver's schema when read; what doesn't fit is left out with why | `contributions.test.ts` (kernel): "leaves out what doesn't fit the receiver's schema, saying why, and keeps the rest" |

## Consequences
- Adding a name to the SDK means adding it to `contract.json` with `since` and running `pnpm sdk:changelog`; renaming
  one before 0.1.0 is released means changing it there directly, with a release note (point 6);
  `sdk.test.ts` reads every entry point with TypeScript (about five seconds) and says which.
- The SDK's tarball holds its own files and depends on `@shadestack/core` and `@shadestack/astro` at SHADE's exact
  version; a plugin installs `@shadestack/astro` even without a site part.
- A package that requires a missing plugin, uses a collection no longer shared, or shows in more admin places than it
  lists is left out at start, not fatal; the Plugins screen says why. Deprecation warnings go to the API's log and the
  build, not yet to the Plugins screen.
- Packages built before scoping keep an unscoped stylesheet until built again.
- A site on Next.js, Nuxt or SvelteKit installs the adapter and SHADE's packages at versions of their own: the adapter's
  peer range says which SHADE versions go with it, and its changelog says what changed. A SHADE release whose version an
  adapter's range leaves out waits for that adapter's release (point 7).
- The fixtures `shelf`, `reader`, `needs-probe` (`e2e/fixtures/make-requires-packages.ts`) and `slot-probe` test this.
- The SDK exports the admin parts' types from the plugin manager's shared part: `PluginAdmin`, `PluginWidget`,
  `PluginPanel`, `PluginSettingsSection`, `PluginSidebarGroup`, `PluginWidgetSize`, `PluginPanelProps` and
  `PluginSettingsProps`. A manifest with an unknown `admin` key no longer loads (before old 0056 it was ignored).
- A plugin made against a registry and then put in the SHADE workspace needs the workspace's own SDK there: an
  `overrides` entry, `'@shadestack/plugin-sdk': 'workspace:*'`, which the workspace sets when such a plugin joins (not
  set today).
- The plugins guide and "Build a client plugin" list the checks that stay the author's own: input, rate limits beyond
  the declared ones, what routes return and to whom, the data kept.

## What this is not
A sandbox. A trusted plugin runs in the API's process and can do anything it can: it could import core's files or read
memory ([0007](0007-trusted-and-untrusted-plugins.md)). The SDK's surface and its contract keep honest code from
reaching too far by accident and keep it working across versions; they do not stop code that sets out to do more. A
trusted plugin's admin code runs in the team member's browser with their session; the error boundary keeps a failing
part from breaking a screen, not a hostile one from doing what the team member may do.

## Revisit when
- SHADE reaches 1.0: the major-version rule of point 7 binds every removal; the release notes say so.
- 0.1.0 gets a release date: from then on renames go through deprecations (point 6), and the naming pull requests
  should have landed before it.
- The first release is published ([0020](0020-releases-licence-and-names.md)): compare with the last tag's contract, and
  move the official plugins to the published SDK.
- The SDK stops being made of core's files: drop `INTERNAL_EXPORT` and keep the core dependency for entry points only.
- Plugins without a site part mind installing `@shadestack/astro`: make it an optional peer dependency.
- The Settings screen outgrows one "Site" tab: reorganise it in a record of its own.
- A panel is wanted beside a required plugin's shared collection: allow it (point 12), as old 0056 foresaw.
- An adapter must support two SHADE majors at once, or `@shadestack/astro` a new Astro major without a SHADE release:
  widen the adapters' range rule, or give Astro its own line too (point 7).
- A plugin needs a type deprecation the API can see, or the Plugins screen should show deprecation warnings.
