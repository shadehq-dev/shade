# 0012 — The plugin SDK, where plugins appear, and how plugins connect

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except, each with its first user and marked in its point: the rest of point 27's panels, point 28's tools for the plugins without them, and commerce's order status and appointments' booking in point 29. Comparing the contract with the last release's runs in the release script, a no-op until the first release (point 6). Changes: [history](history/0012.md).

## Context
Every plugin, official or a client's own, is built on one package: `@shadestack/plugin-sdk`. It began (old 0031) as one
entry point so plugins stopped importing core's internal files by relative path; commerce and appointments then used
about 20 of them, and a refactor in core could break a plugin without anyone seeing it. It was trimmed (old 0050) when
it turned out to hand plugins every core table and any plugin's secrets. It became a written promise (old 0057), with a
contract file, deprecations, a changelog and real versions. Plugins got places in the admin beyond their own pages
(old 0056).

What changed with the rewrite of 21 October 2026:
- "Uploaded" and "signed" plugins are now untrusted and trusted plugins ([0011](0011-trusted-and-untrusted-plugins.md)).
  What the old records gave only to "plugins with full access" is for trusted plugins.
- The signed abilities kinds this record's parts added (`adminPlaces`, `sharedCollections`, `sharedVisitorGroups`)
  became entries of the one capabilities declaration of [0011](0011-trusted-and-untrusted-plugins.md), as built
  (`adminPlaces`, `sharedCollections`, and `users` for shared roles).
- Publishing goes to npm under the owned `@shadestack` scope, with GitHub's runners, not to RG Digital's own registry
  (old 0046, old 0057 point 5). How releases work is in [0005](0005-releases-docs-and-the-native-flake.md); this record keeps
  what the SDK's package promises.
- 0.1.0 has no release date, so the deprecation rule binds from the first release; before it, names change directly
  (point 6).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): the **manifest** is
  the `definePlugin` object in a plugin's `plugin.ts`, and its top-level keys are **manifest parts**: **core parts**
  (was "kernel parts"; `CORE_PARTS`) and **feature parts** (was "slots"; `ManifestPart`, declared in each feature's
  `manifest.ts`); user routes, user roles and user accounts (was visitor routes, visitor groups and visitor accounts);
  team members (was editors); the content API (was the read API); `Published*` shapes (was `Public*`); `content.read`
  (was `site.read`); rebuild and `rebuild.request` (was `deploy.request`). Every earlier name is listed in
  [0003](0003-the-code-and-the-api.md) point 18. "Visitor" still means anyone on a frontend, signed in or not: the render
  context's `visitor`, the tree's `visitor` bindings, the content API's `visitorAccounts` and the signed `abilities`
  kinds (`visitorRoutes`…) keep the word.

The dashboard (point 22) was a greeting with quick actions, then the plugins' cards (`admin.widgets`), each with a label,
a `requires` action and a size, in the order the plugins load. Nobody chose what showed or where: every card a team
member could see was there, the same for everyone. Dimitri asked on 11 November 2026 for a module system with an editor,
where plugins add modules.

Dimitri asked (17 November 2026) which building blocks are missing for the official plugins to work together as
natively as website editing and commerce, and as forms will once it is a plugin; and whether a plugin owns a part of
another or each stays in its own plugin, open to connections. A reading of the code that day:

- **Each plugin stays in its own package.** No official plugin imports another's server code or tables. Commerce,
  appointments and analytics import `@shadestack/plugin-website/sdk` as an optional peer, only to write the starters
  they hand over (`plugins/commerce/server/starters.ts`, likewise in the others).
- **Contributions flow one way.** Website editing is the only receiver, of one key: `accepts: { starters }`
  (`plugins/website/plugin.ts`, `plugins/website/shared/starters.ts`). Commerce, appointments and analytics give.
  A contributed starter is fixed JSON. Website's own Form starter asked for a form when it was added (`form: true`,
  `AddStarterInput.form`); a contributed one could not ask for anything (changed by point 26, built 18 November 2026,
  batch E3a).
- **The event bus has no official listener.** Commerce emits `order.created`, `order.paid`, `order.cancelled` and
  `order.refunded`; no official plugin has an `on` part ([0014](0014-one-event-bus-and-realtime.md)). The forms and payments
  adapters wait for their plugins (0014 point 6).
- **`requires` and `shares` are unused** by the official plugins. There is no call from one plugin to another
  (D8 is planned with the payments plugin, E2).
- **Data binding** across plugins is core's data sources: commerce's `productsSource` is the only one.
- **Every plugin keeps its own copy of a person.** `commerce_orders.email` and `appointments_bookings.email` are plain
  text; core's form submissions kept answers by position (they are the forms plugin's now, by key). They meet only in privacy's find and erase by email
  (each plugin's `personalData` source). Nothing can say "this person booked, ordered and wrote to us", and the
  profile table of 0009 point 16 covers people who signed in, not the guests who place most orders and bookings.
- **The admin can't be extended across plugins.** `admin.settings` sections add to a plugin's own page; editor slots
  and list columns (D2, D3) are planned for core's entries only.
- **MCP tools**: only website editing has them, so an AI building a page can't read or set up products, services or
  forms.
- **The shared primitives forms and commerce stand on** are part built. Incoming webhook verification (C1) is merged
  (shade#249), and the money type (C9) is being integrated with C2, C5, C6 and C13 as phase C's first wave. Notify
  channels (C3), a spam helper (C7) and plugins' email templates (C8) are built and stable (the forms plugin is their second user, E3a);
  uploads on plugin routes (D7) are not: only its session-only part is built (`personal: true`), and uploads wait for
  the first plugin that needs them after 0.1.0.

## Decision
1. **One entry for plugins.** `@shadestack/plugin-sdk` is the only package a plugin imports from SHADE, beside its own
   folder and, for a plugin that gives the website plugin starter components, the website plugin's SDK
   (`@shadestack/plugin-website/sdk` and `/sdk/testing`: the editor's tree and style builders, starter helpers,
   `NodeTree`, `TreeNode`, the binding types and `checkComponent`; an optional peer whose builders the plugin bundles,
   [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 13); a lint rule holds the official plugins and the
   template to it. Its entry points are `/shared`, `/server`, `/site`, `/testing`, `/test-database` and `/contract`, as
   its `package.json` `exports` give them. Shared libraries (Vue, Nuxt UI, Zod, the database client) come from SHADE and
   are never bundled by the plugin (old 0044 point 5). Behind the SDK, core may change freely. Core's feature that
   manages plugins is `features/plugin-manager` (renamed from `features/plugins`, old 0031 point 4), so "plugins" means
   the plugins themselves.
2. **Core's tables are not in the SDK.** A plugin reaches core's data through services that check permissions, validate,
   write in a transaction and audit (old 0050 point 1, old 0055 point 4). In place of the tables:
   - `teamMemberReference(name)`: a column referring to a team member, set to null when the team member is deleted;
   - `userReference(name)`: a column referring to a user account, on delete cascade
     ([0009](0009-signing-in.md));
   - `isSitePath(db, path)`, `getPaymentById` (also inside a transaction), `collectionReferences` (the core tables a
     collection's columns may point at: `media`);
   - for a json field's check, lookups that are not about trees: `findDataSource` and `dataSourceParameterIssues` (a
     data source by name and what its settings refuse) and
     `findMediaTypes` (each media library file's type), so a plugin never reads core's media table;
   - the content services: `listEntries`, `getEntry`, `createEntry`, `saveEntry`, `publishEntry`, `unpublishEntry`,
     `deleteEntry`, `listMedia`, `getMedia`, `uploadMedia`, each checking the context's actor;
   - `actAsPlugin(ctx)`: the context of the plugin's own actor, for a data source that reads with the plugin's grants
     ([0011](0011-trusted-and-untrusted-plugins.md) holds the plugin actor);
   - for users: `ownedBy`, `inScope`, `assignUserRole` (giving user roles) ([0009](0009-signing-in.md)).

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

   `/contract` exports the contract and the plugin warnings: the data (`SDK_CONTRACT`, `SdkContract`, `ContractName`),
   the contract's `lastRelease` and the warnings about a plugin (`sdkImportsOf`, `deprecatedUses`,
   `deprecationWarning`, `deprecationWarningsOf`, `experimentalPartsOf`, `experimentalNoticeOf`,
   `deprecatedHostNamesIn`), for tools outside SHADE such as a plugin hub or a CI linter. SHADE's release guards are
   internal (`contract-guards.ts`, read by the release script, the changelog writer
   and the tests): `contractProblems`, `releasedContractProblems`, `earliestRemoval` and `changelogOf`.

   The 0.1.0 surface was reviewed export by export (25 November 2026). `TEST_DATABASE_URL` and the release guards
   became internal, and every other export stays public: the business helpers (the withdrawal right, opening hours'
   `withoutPast`, `toTranslation`, `sendEmailInLanguages`) and the shape types (`PeekedCode`, `RedeemedCode`,
   `DataMigrationBatch`, `DataMigrationInput`, `UnsubscribeBulkInput`, `CapabilityNeed`) stay a plugin's toolbox, as
   the business layer is ([0002](0002-what-belongs-in-core.md)), even where no official plugin uses them yet.

   **Public surface.** Every entry point is a named list, never `export *`: what only tests use sits in `/testing`
   (and `/test-database`), and SHADE's own guards stay internal. The website plugin's SDK names its builders the same
   way. A name is exported when a plugin, starter or the docs use it through that entry, or when it belongs to the
   business toolbox above; a name only the SDK's own tests need is not.
6. **A name goes only after a deprecation kept for a minor version, from the first release.** 0.1.0 has no release
   date. Until it is released, SDK names change directly in `contract.json` with a release note, without deprecations.
   From the first release, a name gets `deprecated: { in, use?, note? }` in the contract and a `@deprecated` tag on its
   declaration (the test checks both agree). It may be listed as `removed` no earlier than the next minor
   (`earliestRemoval`); the test refuses an earlier removal, a removal without a deprecation, a deprecation dated before
   the name was added, and a removal whose deprecating version was never released (no `date` in `releases`). A plugin
   that uses a deprecated name is warned about by name:
   - when the API loads it (`pluginDeprecationWarnings` in `apps/api/src/plugins/plugin-packages.ts`, to the API's
     log): the manifest parts it sets and the SDK names its `plugin.mjs` imports (`sdkImportsOf`);
   - when `shade-plugin build` packages it, the same plus the admin host names its screens use
     (`deprecatedHostNamesIn`).

   Types and namespace imports are invisible to the API; the `@deprecated` tag covers them when the plugin is
   type-checked. The Plugins screen does not show deprecation warnings yet (see Revisit when).

   The release script compares the contract with the last release's (as built, 14 November 2026):
   `pnpm release:packages` takes the newest version with a `date` in `releases` and reads `contract.json` from its tag
   (`v<version>`, `git show`); a name that release listed must still be listed, with the same kind and `since`
   (`releasedContractProblems`), so a name taken out of the code and the contract together, which `sdk.test.ts` cannot
   see, stops the release. A missing tag stops it too. Before the first release no version has a date, and the
   comparison is a no-op. The same run compares the API's snapshot ([0003](0003-the-code-and-the-api.md) point 15).

   **Experimental manifest parts** (15 November 2026, batch Q4 of [0002](0002-what-belongs-in-core.md)). A contract
   entry may say `experimental: true`: the name works, but may change in a minor version, from 1.0 too. Its shape may
   change without notice; its removal still needs a deprecation, kept for a minor version rather than until the next
   major (`earliestRemoval(version, true)`). Experimental covers the SDK's shape only: what a plugin stores through an
   experimental part follows the release rules like any stored data ([0004](0004-an-instance.md) point 6), and the
   second user that makes a name stable is a different plugin, never a fixture. In 0.1 these manifest parts are experimental, because work planned in
   0002 will reshape them or they have no official plugin using them yet: `consent`, `contractAfter`, `dataMigrations`, `processes`, `searchText`, `on`, `emits`, `shares`, `requires`, `export`, `sandbox`, `payments` and `oauth`.
   One export is too, by the same rule: `previewLinkFor` (a plugin's preview link at a frontend's preview route; C14,
   16 November 2026), until a second plugin uses it; and, while the event bus is built ([0014](0014-one-event-bus-and-realtime.md),
   P2b), `emit` with the types `ShadeEvent`, `EventSubject`, `EventPrincipal`, `PluginEventDeclaration`,
   `PluginEventListener`, `PluginSubscription`, `PluginEventHandlers`, `EventPayloads` and `EventPayload`. So is `conditionsOf` with its type `EntriesCondition` (a grant's `entries`
   condition for a plugin's own tables, [0010](0010-permissions.md) point 8), until a plugin filters by it. So are
   incoming webhooks ([0002](0002-what-belongs-in-core.md) point 9.9, batch C1): `verifyByFetchingBack` with the types
   `PluginRouteWebhook`, `WebhookScheme`, `FetchBackOptions` and `FetchBackVerdict`, until a second, different plugin
   receives webhooks (core's Mollie webhook and the `webhook-probe` fixture are the first users). So is the OAuth2
   client ([0002](0002-what-belongs-in-core.md) point 9.9, batch C2): the manifest part `oauth` and `oauthFetch`,
   `oauthAccessToken` and `oauthAccounts` with the types `PluginOAuthProvider` and `OAuthAccount`, until a second,
   different plugin connects accounts with it (the `oauth-probe` fixture is the first user). So are
   `listPublishedSummaries` and its type `PublishedSummary` (the light published read for lists of addresses, read and
   publish speed RP2), until a second plugin uses them. So is the money type (decision 0002 point 25, batch C9): `Money` and `Rounding` with
   `AllocateOptions`, `money`, `isMoney`, `currencyDigits`, `addMoney`, `subtractMoney`, `negateMoney`, `sumMoney`,
   `multiplyMoney`, `compareMoney`, `isZeroMoney`, `scaleMoney`, `allocateMoney`, `rateTenths`, `vatInGross`,
   `netOfGross`, `vatOnNet`, `formatMoney` and `parseMoney`, until a second, different plugin (payments, deposits or
   bookkeeping) uses it; commerce is the first. So is `findVisitorSocket` (the lookup of a plugin's socket and the
   messages a visitor may send on it, for the website editor's `listenSocket` and `sendSocket` actions;
   [0014](0014-one-event-bus-and-realtime.md) point 15.6, batch C13), until a second, different plugin gives islands a socket (appointments' Free times is the first). So are notify's notification method choices ([0002](0002-what-belongs-in-core.md)
   point 9.6, batch C3): `notifyChoices`, `chooseNotificationMethods` and the type `NotificationMethodChoice`, until a second,
   different plugin offers people a choice of notification methods (the appointments plugin's reminders are the first). So are bulk mail rules ([0013](0013-capabilities-shade-gives-plugins.md) point 24, batch C4): `requestBulkSubscription`, `confirmBulkSubscription`, `unsubscribeBulk`, `sendBulkEmail` and `importBulkSubscribers` with the types `RequestBulkSubscriptionInput`, `RequestBulkSubscriptionResult`, `UnsubscribeBulkInput`, `BulkSubscriptionRef`, `SendBulkEmailInput`, `SendBulkEmailResult`, `ImportBulkSubscribersInput` and `ImportBulkSubscribersResult`, until a second, different plugin uses them (the `newsletter-probe` fixture is the first). Editable emails for plugins ([0013](0013-capabilities-shade-gives-plugins.md) point 25, batch C8: the manifest part `emailTemplates`, `composePluginEmail`, `PluginEmailTemplate`) and the spam check for public routes (batch C7: `SpamCheckFields`, `isSpam`, `SPAM_CHECK_RATE_LIMIT`) are stable since 18 November 2026: a second, different plugin, the forms plugin, uses each (batch E3a). So are the paths' `hasPublicAddress` and a plugin route's `personal: true` (session routes only: a signed-in team member's session, never an automation token), until a second, different plugin uses them (the forms plugin's address check and CSV export are the first; batch E3a, D7). So is the one
   build-hook path ([0016](0016-frontends-and-the-rendering-core.md), batch ES5): `callBuildHook`, `listBuildHooks` and
   `reportBuildHooks` with `BuildHookDelivery`, `BuildHookStatus`, `BuildReportStatus`, `ReportBuildHookInput`,
   `BuildHookBurst` and `BuildHookResult`, until a second, different plugin keeps a site's builds (the website plugin is
   the first; core's frontends use it from inside). So are two keys inside
   the manifest part `users` ([0009](0009-signing-in.md) point 16 and [0010](0010-permissions.md) point 20, batch C12): `profile` (commerce
   is the first user) and a role's `default` (appointments is the first), each until a second, different plugin uses
   it; the notice names whole parts only, so it says nothing for them, and the changelog lists them. So is each admin pattern among the admin host components (point 16), until a second screen uses it. The changelog lists them under "Experimental", and a plugin that sets one gets a notice naming it and the parts
   (`experimentalNoticeOf`): from `shade-plugin build` (`onNotice`, printed as `Notice: …`) and from the API when it
   loads the plugin (`pluginExperimentalNotices`, an `info` line). `sdk.test.ts` holds the contract to this list.
7. **SHADE's version is the SDK's.** The SDK, `@shadestack/core` and `@shadestack/svg` carry SHADE's version and move
   with it (`compat.test.ts` and the release script check it). The packages frontends build on (`@shadestack/client`,
   `astro`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y` and the adapters) are the frontend
   kit, in its own repository, `shade-frontend`, on a version line of its own
   ([0016](0016-frontends-and-the-rendering-core.md) point 12). The framework adapters and the website plugin's package have
   lines of their own:
   - **The website plugin's package, `@shadestack/plugin-website`, has a version line of its own** (`versioning:
     'own'`, [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 20): the plugin SDK as a peer with one caret
     range that holds the SDK version its tests ran against, and a changelog of its own. It lives in its own repository
     and is released by its own script and job (`pnpm release`, `scripts/release.ts`, the `Release` workflow), which
     hold it to the rules SHADE's release script holds an adapter to.
   - **`@shadestack/next`, `@shadestack/nuxt` and `@shadestack/sveltekit` have version lines of their own**
     (`versioning: 'own'` in their package.json), so a new major of their framework ships as an adapter release, with
     no kit release, and a kit release needs no adapter release while the adapters' ranges hold it.
     `@shadestack/astro` stays on the kit's line: SHADE's own site and the plugins' site parts build on it.
   - **An adapter supports a range of kit versions:** it takes `@shadestack/client`, `@shadestack/render` and
     `@shadestack/interactions` as peers (never as dependencies), all with one range (`^0.1.0`), within one major as
     point 10's ranges are; the release script refuses a range that leaves out the kit's version in its repository, the
     one its tests ran against. So a kit release that an adapter's range leaves out (before 1.0, a new minor) stops
     until that adapter has a release whose range takes it.
   - **Its framework by explicit ranges**, one caret per major it is tested on: Next.js `^15.0.0 || ^16.0.0` with React
     `^19.0.0`, Nuxt and `@nuxt/kit` `^4.0.0` with Vue `^3.5.0`, Svelte `^5.0.0`. A major joins the range once the
     framework matrix passes on it (below), in an adapter release.
   - **A changelog per adapter** (`packages/<adapter>/CHANGELOG.md`, written by hand: a `## <version>` section per
     release, saying the kit and framework versions it supports); the release script refuses a version without its
     section. The SDK's changelog (point 8) keeps the SDK's names only.
   - **Released alone:** in `shade-frontend`, `pnpm release:packages --publish` publishes the kit's packages; `--publish --adapter <name>`
     (`next`, `nuxt`, `sveltekit`; more than once for several) publishes only those adapters, at their own versions.
     Every run packs and checks every package, the adapters too.
   - **The framework matrix** (`pnpm test:frameworks`, `scripts/framework-matrix.mjs`, in `shade-frontend`): each adapter's typecheck, its
     tests (the rendering core's conformance suite) and the render bundles' browser tests
     (`e2e/tests/render-frameworks.spec.ts`, `render-deferred.spec.ts`, `render-preview.spec.ts`), against the
     framework version the lockfile installs (`current`), against the newest version of its next major that pnpm may install, a release or else a
     pre-release, at least `minimumReleaseAge` old (`next`, none while there is no such version), at the newest release
     of each older major its peer range still promises (Next.js 15 while the range says `^15.0.0 || ^16.0.0`), or an
     exact version. Another version is installed into the adapter's folder in CI only, on a checkout that is thrown
     away, never in the lockfile; CI runs the lines nightly and one by hand ([0016](0016-frontends-and-the-rendering-core.md)).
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
   `internal/` is not a name a plugin may rely on. `/site` gives no Astro component: a site part imports them from the
   kit's `@shadestack/astro/site`, since the SDK depends on no package of the kit
   ([0016](0016-frontends-and-the-rendering-core.md) point 12.6). The test database's scripts are copied in. The packages stay `private` in the workspace, so a stray `pnpm publish`
   refuses them; only the release script publishes, and only with `--publish`. Where it publishes, and with which token,
   is [0016](0016-frontends-and-the-rendering-core.md). A server package gets from the instance only the SDK's `/server` and
   `/shared`, zod and drizzle (`SHARED_MODULES`).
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
      ([0011](0011-trusted-and-untrusted-plugins.md)) still holds.
    - At install, whose collection a grant names is settled by the plugin that declares or shares it, else by the
      namespace rule over every installed plugin (old 0057 point 7).
    - `shares.userRoles`: user roles whose abilities a requiring plugin may check
      ([0009](0009-signing-in.md)).
    - Any other key is refused. Both are capabilities on the consent, naming both plugins ("Read Shelf items, drafts
      included (shared by the shelf plugin)"); an update that starts using a shared collection, or a provider that
      shares more, asks again.
12. **Where a plugin appears in the admin** (the manifest's `admin` part, the plugin manager's feature part,
    `features/plugin-manager/shared/admin-parts.ts`, each a `.vue` file compiled by `shade-plugin build` into
    `admin-dist/`). The admin has two places: work (the main sidebar: Home, then core's fixed sections in this order,
    Inbox, Content, Customers, Sales, Bookings, Website, Insights, each shown only when it holds something the team
    member may open; under them a pinned foot with the Trash and Settings) and settings (a menu of its own in five
    groups: Site, Team, Connections, Plugins, Records).
    - pages under `/plugins/<name>/`. A page may be `fullScreen`: it gets the whole window, in the admin's `full-screen`
      layout, without the sidebar, and brings its own header with a way back (the website editor). It stays the
      plugin's own markup, where its package's stylesheet applies;
    - sidebar entries: in work, in the section an entry names (`section`, one of core's `NAV_SECTIONS`), or the one
      its group names (`sidebar: { group: { label, icon, section }, entries }`), as links under the section's name
      after core's screens there; an entry in the Inbox shows the count of what waits there, so it must have a `badge`.
      Without a section, after the sections, under the plugin's own title (`<camelName>.plugin.title`) or its group.
      With `area: 'settings'`, in the settings area's Plugins group, which has no sections. A collection places itself
      the same way with `admin.section`; without one it is in Content, under its `admin.group`. The plugin manager and
      the collection check refuse an unknown section. There is no catch-all "Extensions" group;
    - `widgets`: the dashboard's modules (point 22), `{ id, label, file, requires, description?, size?, sizes?,
      inDefault?, settings? }`;
    - `panels`: beside the entry editor of the named collections, `{ id, label, file, requires, collections }`; it gets
      the entry read-only (`PluginPanelProps`), changes it only through the API with the team member's rights and emits
      `changed` so the editor reloads the entry (unless it has unsaved changes, whose save then meets the usual
      conflict). Only core's collections and the plugin's own, not yet a shared collection of a required plugin (see
      Revisit when);
    - `settings`: sections `{ id, label, file }` (`PluginSettingsProps`) on the plugin's settings page
      (`/plugin-settings/<name>`, in the settings area's Plugins group), after its settings form (`settings.fields`).

    `label` is a translation key of the plugin's texts or plain text.
13. **Who sees what.** Nothing of a plugin shows while it is off. Widgets and panels need `requires` (nothing shows to
    every team member by default): one of the plugin's own actions, a core action, or an action of core's or the
    plugin's own collections. Settings sections are plugin configuration and show to admins only (`plugins.manage`;
    Dimitri's rule: only admins do anything plugin-related); they take no `requires`. The API sends them only to admins
    (`pluginPackagesAdmin`), and every route a section calls checks `plugins.manage` itself: the plugin's session routes
    start with `assertPluginAdmin(ctx)`, or the section saves through core's `PUT /api/plugins/catalog/<name>/settings`.
    Hiding is a convenience; the API decides.
14. **Checked strictly.** The feature part's schema (`PluginAdminPart`) refuses a key SHADE doesn't know at every level;
    ids are kebab-case and unique per kind; sizes are ones it knows; files are `.vue` inside the plugin's folder (no
    `..`, no absolute path); `requires` must be known; paths and badges have no `.` or `..` segment, `//`, backslash or
    `%` (`adminPathProblem`); `locales` is a folder inside the plugin's. Every problem is listed at once and a load with
    one bad part registers nothing.
15. **Contained failures.** Each widget, panel and settings section is mounted in its own error boundary and `Suspense`
    (`PluginPart`). A failure shows a notice naming the part, never the error, and is reported once per part and message
    to `POST /api/errors/plugin-parts` (`reportPluginPartError`): stored as `source: 'plugin:<name>'`, the part as
    scope, the admin's path without query string, never who was signed in, marked `reported: 'browser'`, with a
    fingerprint that includes the part. The route takes signed-in team members only, parts of trusted plugins that are
    on (`pluginHasAdminPart`, NOT_FOUND otherwise), 16 KB at most, 30 reports per account in ten minutes, the session
    routes' origin check, and an overflow group past 50 new groups an hour. Errors a plugin's code raises outside Vue (a
    timer, a promise nobody waits for) are not Vue's to catch, so no part boundary reports them. How the error log
    treats browser reports is [0018](0018-errors-alerts-and-security-testing.md).
16. **Field forms and admin patterns as host components.** `ADMIN_HOST_COMPONENTS`
    (`shade/features/plugin-manager/shared/admin-host.ts`) lists what a plugin's screens build forms with: `FieldForm`
    (a form from field descriptors with the server's issues beside them; `EntryForm` is built on it), `FieldRenderer`,
    and every field kind's editor. They are part of the contract; `apps/admin/test/app/plugin-host.test.ts` checks the
    admin has each.

    **Admin patterns are host components too** (18 November 2026, plan admin-patterns). Beside the field forms,
    `ADMIN_HOST_COMPONENTS` lists the admin's layout and data patterns (`apps/admin/app/components/patterns`), built
    from Nuxt UI and the theme only. Each is in the SDK's contract (point 5) and marked experimental until a second
    screen uses it; an experimental pattern may change without the deprecation of point 6. Nuxt UI's own components
    (buttons, inputs, selects, badges, tabs, modals, alerts, the dashboard shell) stay what plugins build everything else
    with, styled only through the generated theme; SHADE doesn't wrap them. The rules for a pattern:
    1. It is something Nuxt UI doesn't have, built from Nuxt UI parts and the theme's variables, with no colour or
       radius of its own; a value the tokens lack goes into the tokens (`shade-brand`), not into the component.
    2. It is accessible as a whole: every chart has a table or a text summary, every status a word beside its colour,
       and it works by keyboard and at 375 px.
    3. It ships with the screen that first needs it, is shown in each of its states in the admin's component gallery
       (`apps/admin/gallery`, development only), and leaves the experimental list when a second screen uses it.

    The patterns (AP1, analytics' report the first user): `PageHeader` (a page's title below the navbar's, its lead
    line, its controls in the `actions` slot and an optional note), `StatCard` in a `StatRow` (a figure in mono with
    its change on the period before, in words), `RankList` (ranked values with a bar behind each), `BarChart` (bars in
    one colour with a line of text and a "Show as a table" view), `CopyField` (a value to copy, optionally masked) and
    `SectionLabel` (the mono, uppercase label). AP3 adds `SettingRow` (a switch with its label and one line of help;
    `FieldRenderer` draws every toggle field as one, so a plugin's settings form has it without code) and
    `ConnectionCard` (an outside service: connected or not in words, its account, the data it receives, connect and
    disconnect; the newsletter's Brevo is its first user). AP2, with the shop's orders, adds `StatusBadge` (a state in a
    dot and a word, from the screen's one map of its states to tones), `ListDetail` (a list with the selected item
    beside it on a wide screen and as a sheet below that), `Timeline` (what happened, when, by whom or what) and
    `KeyValue` (label and value rows, a row without a value left out). AP4 adds `ContactPanelList` (what a plugin
    keeps about one person on a contact of the People screen, decision [0002](0002-what-belongs-in-core.md) point 24.5: its newest records with
    their states, a line for the rest and the way to the plugin's screen), stable from the start since two plugins'
    contact panels use it; a pattern leaves the experimental list when a different plugin's screen uses it (the same
    plugin's widget, or the admin's own `FieldRenderer`, doesn't count). Rejected: wrapping Nuxt UI's basics in SHADE components (a layer to keep
    in step with every Nuxt UI release, for no gain the theme doesn't already give), and a separate
    `@shadestack/plugin-sdk/admin` package (a plugin's pages take the admin's components from the host at runtime,
    decision [0011](0011-trusted-and-untrusted-plugins.md), so a package would ship a second copy).
17. **Where a package shows is on the consent, for information.** Widgets, panels and settings sections give a plugin no
    data access its admin code did not have, but a widget runs by itself in every eligible team member's session each
    time the dashboard loads. So `shade-plugin build` writes the places (widgets' ids, panels' collections, settings
    sections' ids) into the package, covered by the signature or approval hash; the consent lists them under "Where it
    shows in the admin", marks the new ones, and asks nothing for them; at start a package that shows in more places
    than its list says is left out (`unlistedAdminPlaces`). In [0011](0011-trusted-and-untrusted-plugins.md) this is an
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
19. **The rest of the SDK's surface**, listed here and used by [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) and
    others: the content API's manifest part (`read`; read models under `/api/v1/content/<plugin>/…`, the `content`
    capability), `paths` with the event `paths.addresses.moved`, `createPreviewToken` and `readPreviewToken`, the `rebuild`
    target and `requestRebuild` (the `rebuild` capability), `saveChecks`, `publishChecks`, `publishPrechecks`,
    `mediaUsers`, `adminFrames`, the event `plugins.plugin.switched` (heard in `on`), `versionsAwaitingPublish`, a head part for a plugin's site
    parts (an Astro component in every page's `<head>` while the plugin is on, old 0047; a plugin's site part,
    `site/index.ts`, exports only `head`), `crossOrigin: true` on a public route
    (`Cross-Origin-Resource-Policy: cross-origin`), and `callUserRoute` in `@shadestack/client` (entry
    `@shadestack/client/user`; the user API's paths are `/api/v1/user/*` and the site context's address `userApiUrl`).
    - The json field and its `fieldChecks` ([0008](0008-content.md) point 6a):
      `jsonValueType` and `JsonValueType` (shared), `data` (the entry's other values) in a check's context, and
      `setCustomRoles` (testing). `PublishedSiteData` has no `theme` or `fontFaces`; the page shapes, the theme and its
      CSS are `@shadestack/render`'s, `@shadestack/styles`' and the website plugin's own. `AnswerType` (server) is plain
      data.
    - The error helpers (`notFound`, `forbidden`, `unauthorized`, `conflict`, `validation`) take a message by key
      first, `{ key, params }` (type `MessageKey`), the key under the plugin's own name in its admin texts
      (`<plugin>.errors.…`), which `checkPluginTexts` checks ([0003](0003-the-code-and-the-api.md) point 19).
    - `svgToPng(svg, { width, height })` (server, experimental until a second plugin uses it): an SVG the plugin drew,
      checked as an SVG upload is (`checkSvg`, [0008](0008-content.md)) and drawn as a
      PNG with the image library SHADE already runs (sharp), so a plugin needs no native renderer of its own; the
      website's generated social image is its first user ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 10).
    - Deprecated names kept by the promise: `createRedirect`, `getPublicPage`, `listPublicPages`, `listPublicRedirects`
      in `/testing` (old 0059 point 10); the shapes they give are the `Published*` ones, and before 0.1.0 is released
      they may go directly (point 6).
20. **Untrusted plugins get none of points 10 to 18 and 22.** They may not have `requires`, `shares`, `uses` or any
    `admin` part; they keep admin pages described with fields, for admins only
    ([0011](0011-trusted-and-untrusted-plugins.md)). A sandbox package declares its capabilities like a server package
    does ([0011](0011-trusted-and-untrusted-plugins.md)). They may contribute (point 21), never accept.
21. **Contributions: data one plugin hands another, never a requirement** (`kernel/plugins/contributions.ts`; Dimitri,
    29 October 2026: keep core out). A plugin declares `contributes: { <plugin>: { <key>: data } }`, plain JSON of at
    most 256 KB in all, such as `{ website: { starters: [...] } }`; the receiver declares `accepts: { <key>: schema }`
    (trusted plugins only) and reads what it is given with `pluginContributions(name, key)`. Core passes the data on and
    never knows what it is. The website editor takes components from other plugins this way
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
    - A contribution counts only while both plugins are installed and on. Neither requires the other: a client who
      uses the shop without website editing installs the shop alone, and nothing of its contribution happens.
    - Each contribution is parsed by the receiver's schema when read, never at start: a receiver that changes what it
      accepts leaves out what no longer fits (`contributionIssues` says why) instead of keeping SHADE from starting.
      What a receiver does with it is the receiver's to check: the website editor checks a given component as any
      component, refuses raw HTML in it, and only shows it when an admin adds it.
    - Not a capability and not on the consent: data handed over gives the giver nothing of the receiver's, and the
      receiver decides what it takes. Rejected: a core part per kind of data (`starters` in core would put website
      words into core), and a plugin-to-plugin API through `requires` (bookings would need website editing).
    - (Built 18 November 2026, batch E3a.) A contributed starter may declare one `pick` (`{ source, parameter, prop, label }`):
      the editor lists that data source's items ("which form?"), puts the chosen one as the starter's source property
      default, and allows the starter once per item, named `<starter>-<item title slug>`; the website's own Form starter
      and `form: true` are gone, and the forms plugin's Form starter (data source `forms.forms`) is the first user. A receiver may accept
      panels for its own screens the same way (points 26 and 27).
22. **Dashboard modules** (`shade/features/dashboard`; Dimitri, 11 November 2026). The dashboard is a layout of modules
    each team member may arrange. The plugins' part stays `admin.widgets` (point 12), whose entries are the modules; the
    name did not change.
    1. **Everything on the dashboard is a module.** Core's own and the plugins'. A module is an id (`core:<name>` or
       `<plugin>:<id>`), a label and a description for the list it is added from, the sizes it allows, its default
       size, whether it is in the default layout, its `requires`, and optional settings (fields, as plugin settings
       are, [0011](0011-trusted-and-untrusted-plugins.md)). Core's modules are the greeting with quick actions
       (`core:greeting`) and edited lately; what waits for review or for a schedule is the editorial plugin's widgets
       (batch E4). Each is shown only to a team member who may open what it shows (`useDashboardModules`); core's take no
       settings. **Edited lately** (`core:edited-lately`, in the default layout,
       medium or wide): the ten entries changed last, everyone's, each with who changed it and when, linked to its
       editor; only those of the collections the viewer may read (`collections.<slug>.read`), never one in the trash,
       and only their title, which field rules never hide (`editedLately`, `GET /api/dashboard/edited-lately`, a
       team member's only; the entries' `recentEntries`).
    2. **A layout is a list of modules**, each with its size and settings: at most 24, in order, on a 12-column grid.
       Sizes: `small` (4 columns), `medium` (6) and `wide` (12); on narrow screens every module takes the full width. A
       module's settings are checked against its fields when the layout is saved: none on a core module; an installed
       plugin's widget's against its fields; a module of a plugin that is not installed, or of a widget it no longer
       has, is kept as it is.
    3. **Whose layout.** An instance default, which admins set (`settings.update`), and each team member's own on top of
       it, with Reset to the default. Without either, the built-in default: the greeting, then every module in the
       default layout in the order core and the plugins load, each at its default size. A layout is a person's: tokens,
       plugins, services and the system get FORBIDDEN, and no team member reads another's.
    4. **Stored in Postgres** (`dashboard_layouts`, migration `0032_dashboard_layouts`: one row per team member, cascade
       on delete, and at most one without an owner, the default; the modules as JSON), read and written through
       `GET`, `PUT` and `DELETE /api/dashboard/layout` (`?scope=own|default` on delete), audited as `dashboard.update`
       and `dashboard.reset`. A layout names modules by id only: one whose plugin is off, removed, or that the viewer
       may not see (`requires`) is left out when it renders, and kept, so it shows again when it can; a size the module
       no longer allows renders at its default size.
    5. **The plugin part.** `admin.widgets` entries have `description`, `sizes`, `size` as the default size (`small`,
       `medium` or `wide`; `small` when left out; `large` became `wide`, directly in `contract.json` before 0.1.0),
       `inDefault` (default true) and `settings` (fields). A module component gets its settings as the prop `settings`.
       Without `sizes`, a module allows all three.
    6. **The editor** (Customize on the dashboard, `DashboardEditor`): add a module from the list (name, description),
       remove one, move it (dragging, or Move up and Move down by keyboard), choose its size among those it allows, and
       fill in its settings, starting from the fields' defaults; then Save, Save as default for everyone (admins), or
       Reset to the default.
23. **Each plugin owns its own data and screens; no plugin owns a part of another.** A plugin connects to others in
   four ways only, chosen in this order:
   1. **Contributions**: data one plugin hands another, which the receiver checks and uses
      (point 21). Neither requires the other. For what
      shows inside another plugin: starters in the website editor, panels on another plugin's screens.
   2. **Events**: a fact one plugin states and others hear ([0014](0014-one-event-bus-and-realtime.md)). Neither requires the
      other. For what happens after: an order paid, a form sent, a booking confirmed.
   3. **Calls**: a typed function one plugin offers and another calls (point 25). Only with `requires`, so only where
      one plugin can't do its job without the other: commerce taking a payment.
   4. **Core's shared primitives**: what every plugin needs the same way, kept once in core (notify, spam checks,
      email templates), and the business layer's facts several product plugins must agree on (the contact of 0002 point 24,
      money, locations, time rules, holds, tax, numbering, codes, fiscal records; [0002](0002-what-belongs-in-core.md)).
      A plugin that needs opening rules or holds uses those parts, never another product plugin: rentals,
      restaurants and events do not require appointments.

   A giver may use the receiver's SDK to write what it contributes, as an optional peer; it never imports the
   receiver's server code or tables, at build time or at run time. That is what keeps plugins apart: no plugin imports
   another's server code or reads its tables, and they connect only in the four ways above.
24. **Events first.** Integration between commerce, appointments and forms goes through events wherever nobody waits
   for an answer. The forms plugin emits `forms.submission.received` (shade-workspace:
   plans/forms-next-2026-11-17.md); the payments plugin emits `payments.payment.<status>`; commerce and appointments
   hear what they act on. (Built for forms, 18 November 2026, batch E3a; decided with Dimitri, a change of this point's first wording:) a
   plugin that wants form submissions hears `forms.submission.received` in its manifest's `on` and filters on `form.key`
   itself ([0014](0014-one-event-bus-and-realtime.md) point 6); an admin connecting a form to a plugin, a resend and a per-form
   webhook consent are not rebuilt and wait until after 0.1.0. (Payments: built with E2, 18 November 2026: the payments plugin emits `payments.payment.<status>`.)
25. **Calls between plugins (D8).** A plugin offers functions in a manifest part (`provides`), each with a Zod input
   and answer, the same shape as a route's typed answer. A plugin that `requires` it calls them by name with checked
   input and gets a checked answer. The call runs for whoever caused it (`forPlugin`), and the offering plugin checks
   permissions as in its own routes. Untrusted plugins neither offer nor call (point 20). First users: commerce
   calls payments to start a payment, appointments for a deposit. Built with E2 (18 November 2026): the manifest part
   `provides` (`definePluginCalls(contract, handlers)`) and `callPlugin(ctx, plugin, contract, name, input)`, both
   sides checking input and answer; the offering plugin publishes its contract (the schemas) from a browser-safe entry
   of its package (`@shadestack/plugin-payments/shared`), which the caller imports as a peer dependency, never its
   server code. The handler runs with the caller's context made the offering plugin's (`forPlugin`), in the caller's
   transaction when it is given one, and is told the caller's name, by which it keeps each caller to its own records.
   Experimental until a second, different pair uses it.
26. **Contributed starters may ask for one item.** A contributed starter may declare one pick: an item of one of its
   giver's data sources, chosen when an admin adds it ("which form?", "which product?", "which service?"). The editor
   shows the source's items, fills the chosen id into the starter's defaults and allows the starter once per item, as
   its own Form starter did. Website's Form starter became this, given by the forms plugin; `form: true` is gone.
   A plugin that offers a pick offers the data source too, so the same items bind in any frontend. (Built 18 November
   2026, batch E3a: the starter declares `pick` as `{ source, parameter, prop, label }`; the editor puts the chosen
   item as the starter's source property default `{ source, parameters: { [parameter]: id } }` and allows the starter
   once per item, named `<starter>-<item title slug>`; the forms plugin's Form starter with its data source
   `forms.forms` is the first user.)
27. **Panels across plugins are contributions too.** A plugin whose screens others may add to declares what it accepts
   (`accepts: { orderPanels }` on commerce, for example), as the website editor accepts starters; the giver's panel is
   an admin module, shown only while both are on and only to whom the receiver's screen shows. Core's own screens get
   their slots as 0002 point 8 plans (D2, D3; the entry editor's and list's are built, batch E4). (the rest to be built, each with its first user)
28. **Every official plugin offers MCP tools for its own data**, under its own permissions, so the AI that builds a
   page can also read and set up what the page shows. (built for commerce, SH4, and payments, E2; to be built for the
   others, per plugin)
29. **Headless helpers ship with their plugin.** Commerce and appointments each ship the cart, slot and booking state
   and actions as a framework-free client package of their own, `@shadestack/<plugin>-client` in the plugin's
   repository, published from it at the plugin's version
   ([0016](0016-frontends-and-the-rendering-core.md) point 3). The website editor's starters keep the same state in
   the browser (`shade.kept.*`), so a site may mix them with pages of its own (T2). Website editing is one frontend,
   not the way in. (commerce's cart built, 26 November 2026; its order status and appointments' booking to be built)
30. **Order.** The shared primitives come first: C1 is built and C9 is in phase C's first wave; C3, C7 and C8 follow
   in phase C, and D7 comes with E3. Then the contact (0002 point 24, beside C12) and D8 (point 25, with E2),
   then the payments plugin (E2) and the forms plugin (E3) with points 24 and 26, then panels (point 27), MCP tools
   (point 28) and the headless helpers (point 29).
31. **What core keeps**, for any collection and any plugin:
    - the json field, whose check the plugin keeping the site brings ([0015](0015-pages-are-typed-data.md)
      point 8); data sources ([0008](0008-content.md));
    - the paths registry: where entries with an address live, for any collection, and where each was last public
      (`public_paths`, per language);
    - preview tokens and preview links (the canvas protocol is the editor's, `@shadestack/tree/canvas`,
      [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md));
    - the Site URL, which emails, CORS and user accounts need ([0016](0016-frontends-and-the-rendering-core.md));
    - user accounts, consent, privacy, retention and media;
    - the site data's own keys (`PublishedSiteData`: the settings, the plugins that are on, consent, outside sources,
      user accounts), in the SDK. **Core keeps no site structure** (Dimitri, 7 November 2026): the navigation and the
      footer (`NavigationContent`, `FooterContent`, `NavigationItem`, and the page links they need) are this plugin's
      (`shared/layout.ts`), given as keys of the site data (`read.site`), and the page shapes are
      `@shadestack/render`'s (website:0001 point 10).
    - **no editor engine** (7 November 2026, step 7 of moving the engine out of core): core and the plugin SDK import
      none of `@shadestack/tree`, `styles`, `expressions`, `render`, `interactions` or `a11y`, and core's package
      depends on none of them; `pnpm lint` refuses such an import in `shade/` (`NO_ENGINE`, `eslint.config.mjs`).
      What a route answers is plain data of core's own (`AnswerType`), which the plugin reads as its expressions'
      types.
32. **What core gives a plugin for this**, each through the SDK and in its contract
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)):
    - **the content API's `read` manifest part**: a plugin's read models under `/api/v1/content/<plugin>/…`, a prefix
      core adds from the plugin's name, served like core's (a read or build token, the same limits, CORS and caching),
      and keys of the site data. A plugin named like one of core's read segments (`site`, `media`, `data`,
      `collections`, `plugin-sites`, `openapi.json`) serves no read models, and core's site keys are never a plugin's.
      Two plugins never meet on a route, since each has its own prefix; site keys are first come, first served.
      - A read model runs as the **plugin's reader** (`pluginReader`): the plugin's own actor, reading only. It reads
        what its `uses` list and what is published on the site, never writes, never another plugin's drafts, whoever's
        token called it.
      - It runs in a read-only transaction, which is its `ctx.db`, so not even SQL of its own made by mistake writes.
        Core runs a statement (`select 1`) right after `SET TRANSACTION READ ONLY`, before the read model's first, so
        that one can't turn writes back on.
      - The API sends a read model's own answer with its status only when that is a 2xx or a 4xx, with an allowed type,
        and with its own headers.
      - Core hard-codes no plugin's path: an untrusted plugin reads a read model by its path
        (`shade.content.read('/website/pages')`).
    - **the `paths` manifest part**: a plugin's address sources and item paths, counted while it is on. After a publish
      core compares where entries with an address are with where they were (`public_paths`), remembers it and writes
      **`paths.addresses.moved`**, which a plugin hears in `on`. It reads only what the publish may have moved where
      the sources can say (`AddressSource.moved`: an item's own addresses, in every language); pages stay a full read
      (cheap, and one page's slug can change which page holds a fallback slug), a live template's publish reads every
      item, and a path another entry's row holds sends it to a full read, which decides who keeps it.
    - **preview tokens per plugin** (`createPreviewToken`, `readPreviewToken`): signed with the API's secret, naming the
      plugin that made them. A token is read back only by that plugin, in code SHADE called as it.
    - **core's own previews of collection entries and releases** (C14, built in T1, 16 November 2026): a team member
      makes a link to a frontend's *Preview address* (Settings, Other frontends) for an entry's version or an open
      release; the token, signed with a key of its own, names the target, the frontend, the language and its maker, and
      lives 10 minutes, or 1 hour to 7 days as a **share link**, kept (never its token), listed and revocable. The
      content API's `GET /api/v1/content/preview` shows it in the published shapes, checking every time, as the maker,
      that they may still read it. Making and revoking are audited; the token travels in the query, which no log keeps.
      A plugin's own records get a link at the same address with `previewLinkFor` (experimental). The website plugin's
      pages keep their own preview for now.
    - **a rebuild target** (capability `rebuild`): a plugin's `rebuild` target runs once per burst of rebuild requests,
      after the other frontends' build hooks, as the plugin. What a target asks for itself is dropped, so rebuilds can't
      loop. `requestRebuild` asks for one after a change of the plugin's own and needs `rebuild.request` in the `uses`
      of the plugin's own actor (old 0059 made it grantable to plugins: [0011](0011-trusted-and-untrusted-plugins.md)).
    - **the checks of json fields** (`fieldChecks`, 7 November 2026): a plugin decides the value of a json field that
      names one of its checks, at every save and publish ([0008](0008-content.md) point
      6a), with the entry's other values, and may describe what changed in it between two versions (`changes`) for
      the version history, reviews and AI changes. The website plugin's trees are json fields it checks with components,
      embeds, roles, interactions and media types of its own ([0015](0015-pages-are-typed-data.md) points 8
      and 9); an item template's collection needs one (a top-level json field checked by one of the plugin's own
      checks).
    - smaller manifest parts: `saveChecks` (checks on saving a collection's entries, in the save's transaction, called
      as the plugin's code like `publishChecks`); `publishPrechecks` (a publish check's slow work, before the publish's
      transaction, on the version being published; its result reaches the check as `entry.prechecked`, and core refuses
      with CONFLICT when the entry was saved meanwhile); `mediaUsers`; `adminFrames`; `accepts` (what other plugins may
      give it, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); the event **`plugins.plugin.switched`** (heard in `on`
      after a plugin is switched, with where the admin sent its item pages while it is off; the hook `onPluginSwitch`
      until batch K2); and a collection's `linkable` and
      `templates` options.
    - **slow work in a worker thread with a budget**: thread tasks (`threadTasks`, `runThreadTask`,
      [0013](0013-capabilities-shade-gives-plugins.md) point 21, 7 November 2026), which the plugin runs its accessibility
      check with (`@shadestack/a11y`, published with SHADE, a dependency of the plugin's, no longer of core's).
    - **the versions waiting to be published** (`versionsAwaitingPublish`).
33. **Core never names the plugin.** The three dependencies on the website's parts went first: the AI's page tools are
    the plugin's through the `mcp` manifest part; delivery gets the layout through the `read` manifest part; redirects
    follow the plugin switch through `plugins.plugin.switched`. The architecture test refuses any part of core named `pages`,
    `layout`, `theme`, `redirects` or `deploys`, and any import of one. `scripts/plugin-names.mjs` knows `website`;
    because it is an everyday word (Open Graph's `og:type`, "the website" in a sentence), it is flagged only as the
    plugin names itself: its namespaces (`website-…`, `website_…`, `website.…`) and its folder (`plugins/website`).
34. **The SDK says what went** ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). The testing entry's names
    that went with the website (`createRedirect`, `getPublicPage`, `listPublicPages`, `listPublicRedirects`) were
    removed before 0.1.0, with a release note in `plugin-sdk/contract.json`: a plugin's tests read the website's read
    models with `readPluginModel(ctx, '/website/pages')` (`/website/pages/by-slug`, `/website/redirects`) and add a
    redirect through the website plugin's own service or route. Core's page hooks (`onPageSave`, `onPublish`, …) went
    with the pages part (a release note says so): a plugin hears `entries.entry.saved`, `.published`,
    `.unpublished` and `.deleted` in `on` for the pages' collection (the entry hooks until batch K2), an untrusted
    plugin in their ids view.

## Rejected alternatives
- **Core's tables in the SDK** (as first built): every core table, users and API tokens included, for three real uses.
- **`getPluginSettings(ctx, name)` by name**: one plugin's code could read another's secrets.
- **`requires` as a list, or ranges across major versions** (`*`, `>=1.0.0`, `1.x || 2.x`): a major version that changes
  or stops sharing what a plugin uses would run under it unreviewed. A plugin that works with two majors of another is
  released once for each.
- **The SDK carrying a copy of core's files**: about 360 files, drifting from core's own.
- **Listing nothing on the consent for admin places**, since a trusted plugin's access covers them: listing is safer, an
  admin sees that a widget runs on every team member's dashboard.
- **A sub-layer for plugin CSS** (`@layer utilities.plugins`, the first fix): by the cascade's layer rules a class
  directly in the admin's `utilities` layer beats every rule of its sub-layers, so a plugin's `md:block` lost to the
  admin's `hidden`; and unscoped `<style>` blocks still applied everywhere.
- **Panels beside another plugin's collections without `requires`**: a panel would read data its plugin was never given.
- **A workspace range or a bare range without an owned scope** for a new plugin's SDK dependency: anyone could publish
  under the name on the public registry (dependency confusion). With the scope owned on npm
  ([0005](0005-releases-docs-and-the-native-flake.md)), the template writes the published range.
- **A core part per kind of contributed data, or a plugin-to-plugin API through `requires`** (point 21).
- **One dashboard layout for everyone, set by admins only** (point 22): simpler, but a team member who handles the shop's
  orders and one who writes posts need different dashboards.
- **Free grid placement, rows and columns per module** (point 22): more to build and to keep accessible; an ordered
  list with sizes covers what dashboards need and reads in a sensible order for screen readers and on phones.

- **A plugin owning a part of another** (commerce's starters living in website editing, website code in commerce):
  each pair would tie two release lines together, and a client without website editing would carry its code.
- **An integration plugin per pair** (commerce-for-website, forms-for-commerce): the number of plugins grows with
  every pair, and each breaks when either side changes.
- **Calls without `requires`**: a call that may find nobody answering makes every caller handle a missing plugin;
  events and contributions already serve the cases where neither needs the other.
- **A contacts plugin the others require**: every official plugin would require it, it would be core in all but
  name, and privacy's erasure, which core guarantees ([0002](0002-what-belongs-in-core.md) point 1), would depend on a
  plugin being on.
- **Matching people by email alone** (today): typos split one person into two, an address someone else typed joins
  two, and nothing can be confirmed or linked to an account.
- **Contacts holding every plugin's fields** (a CRM in core): a product feature in core (0002 point 3), and one
  table every plugin writes to.
- **A core part per kind of contribution** (`starters` or `panels` in core): it puts the receivers' words into core
  (point 21).

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A plugin reading another plugin's settings and secrets through a context it copied or built (`{ ...ctx, plugin }`, `{ db, vault }`) | `getPluginSettings` answers only on a context core made for that plugin (`pluginOfContext`) | `plugins.test.ts`: "keeps secrets encrypted and never sends them back" |
| A plugin picking which plugin `actAsPlugin` acts as | Core's record of the contexts it made | `shade/plugin-sdk/test/server.content.test.ts`: "never lets a plugin's code pick the plugin actAsPlugin acts as" |
| A plugin reading or changing another plugin's collections without that plugin sharing them | Only shared collections of a required plugin, only the actions its signed `uses` list; refused at load and install, left out at start | `loader.test.ts`: "grants a required plugin's shared collections, never one it does not share, nor any of a plugin not required", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares, …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, …" |
| An update quietly using another plugin's shared collection, or a provider quietly sharing more | Both are in the declaration; the consent marks them new and installing needs consent | `packages.test.ts`: "installs a plugin that builds on another …" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on, its version and the shared collections it uses | e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins …" |
| A plugin running against a version of the one it builds on it was not made for | The range and shared collections are checked at install (both ways) and at every start | `loader.test.ts`: "refuses a plugin whose required plugin is missing or of another version, …"; `compat.test.ts`: "puts a pre-release before its release …" |
| A plugin half-working while its required plugin is off, or the provider removed under it | It counts as off; switching off, uninstalling and removing are refused while an enabled plugin needs it; admins only | `loader.test.ts`: "counts a plugin as off while a plugin it requires is off"; `plugins.test.ts`: "switches plugins on and off in the order their requirements allow", "counts a plugin as off while a plugin it requires is off, and never uninstalls or removes …", "leaves plugin management to admins" |
| One package with an unmet requirement keeping the instance from starting | Left out at start with the plugins that build on it | `loader.test.ts`: "leaves out, for the API's start, a plugin whose requirements are not met, …"; e2e `plugins-packages.spec.ts` (needs-probe) |
| A plugin named `constructor` counted as required by every plugin, or crashing an install | `requires` is read by its own entries only | `loader.test.ts`: "reads requires by its own entries only: …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0012)" (its `constructor` case) |
| Plugins requiring each other, to loop the load order or the switch | A cycle is refused at load; the switch's walk stops at a plugin it has seen | `loader.test.ts`: "refuses … plugins that require each other" |
| A malformed `requires` or `shares`, or sharing what isn't its own | `validatePlugin`; the collections manifest part; unknown `shares` keys refused | `loader.test.ts`: "refuses requires that is a list, names no plugin, has a range not within one major version or names itself", "refuses to share what is not its own collection or user role, or anything but collections and user roles" |
| A plugin taking any future major version of the one it builds on | Ranges stay within one major version | `compat.test.ts`: "isRangeWithinMajor …"; `packages.test.ts`: "installs a plugin that builds on another …" |
| An untrusted plugin using `requires` or `shares` | Not a part it may have | `loader.test.ts`: "leaves requires and shares to plugins with full access …" |
| A requirement edited into a package after signing | `requires` is covered by the signature; the manifest's must equal the signed one | `package.test.ts`: "writes the plugins it builds on into the package, covered by its signature"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest requires other plugins than its signed list says" |
| A SHADE update silently dropping an SDK name, type, manifest part, host name or entry point | The contract; removals only after a released deprecation and a minor version (from 1.0, in a major) | `shade/plugin-sdk/test/contract.test.ts`: "refuses a name it doesn't list, one listed of another kind, and one removed or renamed without a deprecation", "keeps a deprecated name for at least one minor version …", "from SHADE 1.0, removes a name only in a major version", "counts an entry point that is gone as every name of it gone", "refuses a deprecation dated before the name was added, and a removal whose deprecation never shipped"; `sdk.test.ts`: "is kept: …", "offers exactly the entry points the contract lists …", "exports at runtime exactly the values the contract lists …" |
| A plugin author not noticing a deprecation | Warnings naming the plugin at load and at build | `apps/api/test/plugins/plugin-packages.test.ts`: "warns about each, naming the plugin …"; `package.test.ts`: "warns, naming the plugin, about each deprecated name it uses …"; `contract.test.ts`: "says which are deprecated, with a warning …" |
| A changelog that says something else than what changed | Written from the contract and checked | `sdk.test.ts`: "has a changelog that says what the contract says"; `contract.test.ts`: "lists per version, newest first, …" |
| A site's adapter running on a SHADE version, or a framework major, it was never tested with | An adapter's SHADE packages are peers with one range, which the release script refuses when it leaves out the SHADE it was tested on; its framework peers are explicit ranges, a major joining once the framework matrix passes on it | `test/scripts/release-packages.test.ts`: "refuses an adapter that depends on SHADE's packages, gives them different ranges, leaves out SHADE's version, or has no changelog section for its version"; `compat.test.ts`: "is not the framework adapters' version: …"; `test/scripts/framework-matrix.test.ts` |
| Publishing what the packages don't use (tests, `.env`, fixtures) or something broken | Staged with only the files the entry points reach; the tarball checked | `release-packages.test.ts`: "takes exactly the files its entry points reach …", "stages the SDK as its folder: core through core's package at SHADE's exact version, no core file in it", "refuses an SDK tarball that holds core's files, …", "stages SHADE's own SDK without core's files …", "refuses a package that is not public, a version other than SHADE's, a dependency that is not published, …" |
| Publishing by mistake, over plain http, or a token in a repository | `private` packages; only the script publishes, only with `--publish`, only to an https registry it is given | `release-packages.test.ts`: "publishes only to an https registry it is given", "is a dry run unless told to publish, whatever registry the environment names" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | `init` writes the SDK from npm under the owned `@shadestack` scope, in SHADE's range, with no `.npmrc` ([0005](0005-releases-docs-and-the-native-flake.md)) | `shade/plugin-sdk/test/tools/template.test.ts`: "depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0005)" |
| Using a package registry to get code onto an instance | An instance never installs from a registry: only trusted (signed or approved) packages ([0011](0011-trusted-and-untrusted-plugins.md)) | `packages.test.ts`: "installs only what a trusted key signed, …" |
| An admin part SHADE doesn't check slipping through | Strict schema at every level; a bad load registers nothing | `admin-parts.test.ts`: "refuses a key it does not know, at every level …", "lists every problem at once, and a load with one bad part registers nothing" |
| A widget or panel shown to every team member | `requires` required, and known | `admin-parts.test.ts`: "refuses a widget or panel without requires …", "refuses requires that are another plugin's, undeclared, or unknown to SHADE" |
| A panel beside a collection its plugin was never given | Only core's collections and the plugin's own | `admin-parts.test.ts`: "puts panels only beside core's collections and the plugin's own" |
| A plugin's configuration shown to or changed by a team member with the editor role or a custom role | Sections to `plugins.manage` holders only; every section route checks it | `admin-parts.test.ts`: "refuses a settings section with requires …", "hands every signed-in editor the widgets and panels, and settings sections to admins only"; `shade/plugin-sdk/test/server.test.ts`: "lets admins through, and refuses everyone else …"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A panel changing an entry with more than the team member's rights | Saving goes through the API as the team member | e2e `slots.spec.ts`: "puts its panel beside the form editor: it reads the entry, and changes it only through the API" |
| A part's file reaching outside the plugin's folder at build | `.vue` inside the folder only | `admin-parts.test.ts`: "refuses ids that are not kebab-case or come twice, sizes it does not know, and files outside the plugin's folder" |
| One failing plugin breaking the dashboard, the editor or a settings page | Own error boundary and `Suspense` per part | e2e `slots.spec.ts`: "shows an admin the plugin's cards, and a widget that throws leaves the dashboard working, its error in the log", "puts its panel beside the form editor: …", "gives an admin its settings section on the plugin's settings page" |
| A team member's text quoted in admins' alert emails as a plugin's error | Reports marked `reported: 'browser'`, counted, never quoted | `alerts.test.ts`: "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors" |
| A report hiding a plugin's server error or reopening it | The fingerprint includes the part | `shade/test/features/errors/server/errors.test.ts`: "keeps a report apart from the plugin's server-side groups …" |
| Reports made up for a plugin that is off | `pluginHasAdminPart` knows enabled plugins' parts only | `admin-parts.test.ts`: "knows the loaded plugins' widgets, panels and settings sections, and nothing else" |
| Flooding the error log or the inboxes with made-up reports | Signed-in team members only, 30 per account in ten minutes, 16 KB, an overflow group past 50 an hour | `errors.test.ts`: "takes reports from signed-in editors only …", "counts made-up errors past the hourly limit in one overflow group …"; `apps/api/test/http/controllers/errors.plugin-parts.test.ts`: "refuses anyone not signed in …", "takes at most 16 KB, and 30 reports per account in ten minutes" |
| Another site sending reports with a team member's cookie | The session routes' origin check | `errors.plugin-parts.test.ts`: "refuses a report another site's page sends, before anything is read" |
| A report carrying personal data | Only the error, part and path without query | `errors.test.ts`: "records a failing widget as the plugin's error …" |
| A package's stylesheet restyling the admin | Every rule under the plugin's root; markup inside `PluginScope` | `scope-css.test.ts`: "puts every style rule under the plugin's root, …"; `package.test.ts`: "compiles dashboard widgets, entry panels and settings sections like pages …"; e2e `slots.spec.ts`: "applies a package's stylesheet to the plugin's own markup only, …" |
| A stylesheet reaching past the scoping (`@scope (body)`, `@import`, `@keyframes spin`) | The build refuses them; Tailwind's own output exempt | `scope-css.test.ts`: "refuses @scope and @import, …", "refuses a global name without the plugin's prefix …", "takes Tailwind's own keyframes and registered properties …"; `package.test.ts`: "builds Tailwind's own keyframes, and refuses a global name of the plugin's own without its prefix" |
| A link, page or badge resolving outside the plugin's paths, or texts read from outside its folder | `adminPathProblem`; `locales` inside the folder | `admin-parts.test.ts`: "keeps pages and sidebar entries under the plugin's own paths", "reads the plugin's admin texts from a folder inside its own" |
| An untrusted plugin putting code into the admin | The admin manifest part accepts no untrusted plugins | `admin-parts.test.ts`: "leaves admin parts to plugins with full access …" |
| An update quietly adding admin parts | Listed for information, signed, checked at start | `admin-parts.test.ts`: "asks no new consent …"; `packages.test.ts`: "lists where an update shows in the admin for information …", "lists where it shows in the admin, and finds the places its signed list leaves out"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says" |
| A host component a plugin's screens rely on missing from the admin | The admin is checked against `ADMIN_HOST_COMPONENTS` | `apps/admin/test/app/plugin-host.test.ts`: "has every component it promises plugins' forms, among them every field kind's editor" |
| A contribution carrying code, filling memory, or reaching a plugin that is off | Plain JSON only, 256 KB at most, checked at load; counted only while both plugins are on | `shade/test/kernel/plugins/contributions.test.ts`: "checks a manifest's contributions on their own …"; `shade/test/features/plugin-manager/server/contributions.test.ts`: "hands the receiver what trusted and untrusted plugins that are on give it, …" |
| A receiver changing its schema and stopping SHADE from starting, or taking what doesn't fit | Parsed by the receiver's schema when read; what doesn't fit is left out with why | `shade/test/kernel/plugins/contributions.test.ts`: "leaves out what doesn't fit the receiver's schema, saying why, and keeps the rest" |
| A team member reading or changing another's dashboard layout (point 22) | A layout is read and written by the signed-in member's own id only | `shade/test/features/dashboard/server/dashboard.test.ts`: "never shows another member's layout" |
| A token, plugin, service or the system writing a layout (point 22) | Team members in person only (`assertInPerson`), FORBIDDEN otherwise | `dashboard.test.ts`: "is for team members in person only" |
| A team member setting everyone's dashboard (point 22) | The default needs `settings.update`, to save and to reset; audited | `dashboard.test.ts`: "needs settings.update for the default, which editors without a layout of their own then see", "resets the default, audited" |
| A layout storing settings a module does not take, or growing without end (point 22) | Each module's settings checked against its own fields, none on a core module; at most 24 modules, ids `<plugin>:<module>` | `dashboard.test.ts`: "checks an installed plugin widget's settings against its fields, and keeps those of plugins that are not installed", "refuses settings on a core module", "refuses more than 24 modules and bad module ids" |
| A layout showing a team member a module they may not see (point 22) | Modules are named by id; only those the admin gets for this member render (`requires`, the API's parts per role) | `admin-parts.test.ts`: "hands every signed-in editor the widgets and panels, and settings sections to admins only"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A plugin's module breaking the dashboard (point 22) | Each in `PluginPart`'s boundary, like every admin part (point 15) | e2e `slots.spec.ts`: "shows an admin the plugin's cards, and a widget that throws leaves the dashboard working, its error in the log" |

| Threat | Answer | Test |
| --- | --- | --- |
| A visitor learns whether an address is known (enumeration) | `findOrAddContact` answers the same either way and public routes never return a contact | To be built |
| Someone types another person's address and sees their orders or bookings | Data of a contact shows to a visitor only through a confirmed address or the linked account; an unconfirmed contact links to no account | To be built |
| A plugin reads what another plugin keeps about a contact | The contact holds no plugin data; each plugin reads only its own tables; the People screen checks each plugin's read action | To be built |
| Erasure misses a copy | Every `contactReference` column must be in an erasing `personalData` source or the plugin does not load, as for `userReference` (0009 point 15) | To be built |
| A plugin calls another beyond what its user may do | Calls run for whoever caused them and the offering plugin checks as in its routes; untrusted plugins can't call | `shade/test/kernel/plugins/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it", "refuses a plugin that does not require the other, code that is no plugin's, an unknown call and an offering plugin that is off", "checks provides on its own: names, schemas and handlers; never in an untrusted plugin"; shade-plugin-payments `test/server/service.test.ts`: "keeps a plugin to its own payments: …" |
| A contributed panel or starter shows data its viewer may not see | The receiver checks each contribution with its schema and shows panels only where its own screen shows; the giver's module reads through its own routes and actions | To be built |

## Consequences
- Adding a name to the SDK means adding it to `contract.json` with `since` and running `pnpm sdk:changelog`; renaming
  one before 0.1.0 is released means changing it there directly, with a release note (point 6);
  `sdk.test.ts` reads every entry point with TypeScript (about five seconds) and says which.
- The SDK's tarball holds its own files and depends on `@shadestack/core` at SHADE's exact version; a plugin with a
  site part installs `@shadestack/astro` itself.
- A package that requires a missing plugin, uses a collection no longer shared, or shows in more admin places than it
  lists is left out at start, not fatal; the Plugins screen says why. Deprecation warnings go to the API's log and the
  build, not to the Plugins screen.
- Packages built before scoping keep an unscoped stylesheet until built again.
- A site on Next.js, Nuxt or SvelteKit installs the adapter and the kit's packages at versions of their own: the
  adapter's peer range says which kit versions go with it, and its changelog says what changed. A kit release whose
  version an adapter's range leaves out waits for that adapter's release (point 7).
- The fixtures `shelf`, `reader`, `needs-probe` (`e2e/fixtures/make-requires-packages.ts`) and `slot-probe` test this.
- The SDK exports the admin parts' types from the plugin manager's shared part: `PluginAdmin`, `PluginWidget`,
  `PluginPanel`, `PluginSettingsSection`, `PluginSidebarGroup`, `PluginWidgetSize`, `PluginPanelProps` and
  `PluginSettingsProps`. A manifest with an unknown `admin` key does not load (before old 0056 it was ignored).
- A plugin made against npm and then put in the SHADE workspace needs the workspace's own SDK there: an `overrides`
  entry, `'@shadestack/plugin-sdk': 'workspace:*'`, which the workspace sets when such a plugin joins (not set today).
- The plugins guide and "Build a client plugin" list the checks that stay the author's own: input, rate limits beyond
  the declared ones, what routes return and to whom, the data kept.
- A plugin's widget is a dashboard module without changes; one that wants settings or a description adds them. The
  plugins add their modules in their own repositories (point 22).
- The layout API is per team member and never exposes another member's layout (point 22).

- New in core: the `contacts` table and its SDK names (`contactReference`, `findOrAddContact`), privacy by contact,
  the People screen, the `provides` part and the call (D8).
- New in the website plugin: a starter's pick (built, batch E3a); its Form starter moved to the forms plugin.
- Commerce, appointments and the forms plugin refer to a contact instead of keeping a bare email; they emit and hear
  events and offer MCP tools; commerce and appointments ship headless helpers.
- The glossary gets **contact** (NL contact): a person known by an email address, with or without an account.
- The batch plan gets C12b and adds points 26, 27 and 28 to the batches that build their first users.

## What this is not
A sandbox. A trusted plugin runs in the API's process and can do anything it can: it could import core's files or read
memory ([0011](0011-trusted-and-untrusted-plugins.md)). The SDK's surface and its contract keep honest code from
reaching too far by accident and keep it working across versions; they do not stop code that sets out to do more. A
trusted plugin's admin code runs in the team member's browser with their session; the error boundary keeps a failing
part from breaking a screen, not a hostile one from doing what the team member may do.

## Revisit when
- SHADE reaches 1.0: the major-version rule of point 7 binds every removal; the release notes say so.
- 0.1.0 gets a release date: from then on renames go through deprecations (point 6).
- The first release is published ([0005](0005-releases-docs-and-the-native-flake.md)): compare with the last tag's contract, and
  move the official plugins to the published SDK.
- The SDK stops being made of core's files: drop `INTERNAL_EXPORT` and keep the core dependency for entry points only.
- A panel is wanted beside a required plugin's shared collection: allow it (point 12), as old 0056 foresaw.
- An adapter must support two kit majors at once, or `@shadestack/astro` a new Astro major without a kit release:
  widen the adapters' range rule, or give Astro its own line too (point 7).
- A plugin needs a type deprecation the API can see, or the Plugins screen should show deprecation warnings.
- Someone needs more than 24 dashboard modules, or rows of different heights side by side (point 22).

- A pair of plugins needs an answer from each other without one requiring the other: events and contributions were
  not enough.
- A client asks for contact fields shared by every plugin (a company, a postal address): that is a CRM, a plugin of
  its own.
- A contact needs to be found by something other than an email address or a confirmed phone number.
