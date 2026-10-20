# 0057 — The SDK's promise to plugin authors

**Status: Proposed** (October 2026). Step 5 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0031](0031-plugin-sdk-and-one-shape.md), [0042](0042-no-own-site-and-framework-packages.md),
[0044](0044-installed-plugins.md), [0050](0050-plugin-sdk-surface.md), [0053](0053-plugin-routes-for-signed-in-visitors.md)
and [0055](0055-plugins-act-as-themselves.md), and fills in part of [0046](0046-release-infrastructure.md), which stays
Proposed. Becomes Accepted when the step lands; until then the records it amends say nothing of it (as with 0070),
and on acceptance each gets its Status line and *Amended by* note, as *Earlier decisions and what changes* lists them.

## Context
The plugin SDK (`@shadestack/plugin-sdk`) is what every plugin is built on: the official ones, each client's own, and
soon the website plugin (platform plan step 7), its largest user, released on its own. Until this step it was a
promise in words only:
- `sdk.test.ts` listed the names of the SDK's entry points that exist at runtime, so a refactor could not drop one by
  accident; types, the manifest's parts and the admin host's imports and components (decision 0056) were in no list,
  and nothing said which SHADE version added a name, or how one may go.
- `shade/platform/version.ts` said that before 1.0 every minor version may break the SDK, and nothing more.
- The SDK and the framework packages were `private`, without versions (`@shadestack/client` and the others had none), and
  linked from the workspace: `shade-plugin init` wrote `"@shadestack/plugin-sdk": "workspace:^"`, which only works
  inside the SHADE workspace. The SDK is made of core's own files, reached by relative path, so it could not be
  published as its folder is (0046: "the plugin SDK still reaches into SHADE's own files by relative path").
- A plugin could name other plugins in `requires`, as a list: the switch kept them on first. It could not say which
  versions it works with, the loader did not order or check them, and nothing stopped uninstalling or removing a
  plugin that another one needed. A plugin could not reach another plugin's collections at all: decision 0055 left
  that to this step ("Decided with Dimitri": only collections the required plugin marks as shared, the consent naming
  both plugins).

## Decision
1. **The SDK's names are the contract** (`shade/plugin-sdk/contract.json`, with its rules in `contract.ts`, exported
   as `@shadestack/plugin-sdk/contract`). It lists, per entry, every name a plugin may rely on, with `since`, the SHADE
   version that added it, and its kind:
   - each entry point's exports, values and types alike (`@shadestack/plugin-sdk/shared`, `/server`, `/site`,
     `/testing`, `/test-database`, `/contract`), as TypeScript sees them (`tools/exports.ts`);
   - the manifest's parts (`manifest`): the kernel's and every feature's slot;
   - the admin host's names a plugin's admin screens use without importing them (decision 0056): `admin host
     imports` (`ADMIN_HOST_IMPORTS`), `admin host Vue imports` (`ADMIN_VUE_IMPORTS`) and `admin host components`
     (`ADMIN_HOST_COMPONENTS`).

   `sdk.test.ts` holds the SDK to it with `contractProblems`: a name the SDK has that the contract does not list fails,
   so does one of another kind, and so does a listed name that is gone (removed or renamed) without a deprecation; an
   entry point that is gone altogether counts as all its names gone. The entry points are read from the SDK's
   `package.json` `exports` (what plugins can import), and the test holds them to the contract's entries both ways.
   The first contract is SHADE 0.1.0's: every name there is today, `since: "0.1.0"`.
2. **How a name goes: deprecated first, kept at least one minor version.** A name to remove or rename gets
   `deprecated: { in, use?, note? }` in the contract and a `@deprecated` tag on its declaration (the test checks both
   agree, so editors and type checks flag it). It keeps working for at least one minor version: it may be listed as
   `removed` no earlier than the next minor (`earliestRemoval`), and the test refuses an earlier removal, a removal
   without a deprecation before it, a deprecation dated before the name was added, and a removal whose deprecating
   version was never released (no `date` in `releases`): plugin authors must have had a release with the warning.
   Comparing with the contract of the last release tag, which would also catch a deprecation backdated to a released
   version, waits for the first release. A plugin that uses a deprecated name is warned about, by name:
   - **when the API loads it** (`apps/api/src/plugin-packages.ts`, `pluginDeprecationWarnings`): the manifest parts it
     sets, and for a package the SDK's names its `plugin.mjs` imports (`sdkImportsOf`), logged as
     `[plugins] The <plugin> plugin uses <name> from <entry>, deprecated since SHADE <version>; use <other> instead…`;
   - **when `shade-plugin build` packages it**, the same, and also the admin host's names its admin screens mention,
     which the compiled screens no longer show (`deprecatedHostNamesIn`).

   The API cannot see a type a plugin uses (types are gone from `plugin.mjs`), nor a namespace import's names; the
   `@deprecated` tag covers those when the plugin is type-checked.
3. **SHADE's version is the SDK's.** The SDK, `@shadestack/core` and the framework packages carry SHADE's version and
   move with it (`compat.test.ts` and the release script check it).
   - **From 1.0**, removing or changing a name is a major version: the test allows a removal only in a version
     `x.0.0`, and only a whole minor version after its deprecation. A plugin's `shade` range (`^1.4.0`) is then the
     promise that it keeps working on every 1.x from 1.4.
   - **Before 1.0 (now, 0.1.0)**, a minor version may still break plugins, and `^0.1.0` means 0.1.x only, as npm reads
     it. What applies already: every name is in the contract; nothing goes without a deprecation kept for a minor
     version; every change is in the changelog. What does not yet: a removal or a change of shape (such as point 6's
     `requires`) may come in a minor version, not only in a major one.
4. **A changelog per release** (`shade/plugin-sdk/CHANGELOG.md`): what each SHADE version added to the contract,
   deprecated and removed, with the release's notes (`releases` in the contract, for what names can't say, such as a
   manifest part's new shape). It is written from the contract (`pnpm sdk:changelog`, `changelogOf`), and
   `sdk.test.ts` fails while the file differs, so it cannot drift. It starts with 0.1.0, not released yet: every name
   there is, and point 6's change of `requires`.
5. **Real versions, ready to publish to RG Digital's registry** (0046, point 1), and nothing published yet:
   - the SDK, `@shadestack/core` and the framework packages with what they use (`@shadestack/client`, `astro`, `next`,
     `nuxt`, `sveltekit`, `render`, `tree`, `expressions`, `styles`) have SHADE's version, 0.1.0, and
     `publishConfig: { access: 'restricted' }`. They stay `private` in the workspace, so a stray `pnpm publish`
     refuses them; only the release script publishes, with the registry it is given;
   - `pnpm release:packages` (`scripts/release-packages.mjs`) stages each package as its folder with exactly the files
     its entry points reach (following their imports, and files they read beside themselves), its dependencies at the
     versions their own `package.json` gives (`workspace:` → that package's version), packs it with pnpm and checks the
     tarball: SHADE's version, no `workspace:` left, every relative import inside the package, every other import
     declared.
   - **The SDK depends on `@shadestack/core` and imports core through it** (Dimitri, 19 October 2026: "have the sdk
     depend on the package"), instead of carrying a copy of the core files it reaches (about 360 before). Staging
     rewrites each relative import of a file of another published package into an import of that package: by its
     `exports` where they give the file (`../exports/plugins` → `@shadestack/core/plugins`, `../platform/db/testing` →
     `@shadestack/core/db/testing`), else by `@shadestack/core/internal/<path>` (`INTERNAL_EXPORT`, `./internal/*` →
     `./*.ts`), which `@shadestack/core` has only as published, staged with the files the SDK imports so. That package
     is a dependency at SHADE's exact version (`0.1.0`, never a range: core and the SDK are one release). The same
     holds for the two Astro components of `/site`, imported through `@shadestack/astro` (`@shadestack/astro/site/…`,
     `/components/…`). The repository scripts the test database uses (`scripts/test-database.mjs`, its setup) belong to
     no package and are copied in, at `scripts/`. The tarball (about 20 files) is checked to hold no file of another
     published package, to depend on each package it imports through at SHADE's exact version, and to import only
     files those packages give as published (`packedProblems`). `internal/` is not a name a plugin may rely on: the
     SDK's entry points are the contract (point 1). The registry comes from configuration
     (`--registry`, else `SHADE_REGISTRY_URL`; https only), the token from the release runner's npm configuration,
     never from the repository. It is a dry run, packing and checking everything and publishing nothing, unless it
     is given `--publish` (`releaseOptions`): a registry in the environment is never enough;
   - **publishing waits for 0046's server** (Verdaccio on RG Digital's Coolify server), which is not up yet. 0046 stays
     Proposed until it is;
   - `shade-plugin init` with `--registry` (or `SHADE_REGISTRY_URL`) writes a dependency on the published SDK of this
     SHADE version (`"^0.1.0"`) and an `.npmrc` that takes `@shadestack` from that registry, its token read from
     `SHADE_REGISTRY_TOKEN` and never written down. Without a registry it keeps the workspace's SDK
     (`"workspace:^"`): a bare range without the `.npmrc` would make pnpm look the SDK up on the public npm registry,
     where anyone could publish under the name. A plugin made with a registry and put in the SHADE workspace needs the
     workspace's own SDK there (an `overrides` entry, `'@shadestack/plugin-sdk': 'workspace:*'`): that is the
     workspace's to set, with this step's merge.
6. **A plugin can depend on another plugin.** The manifest's `requires` names each plugin with the versions it works
   with: `requires: { website: '^1.0.0' }` (a list, the old form, is refused with a message saying so).
   - **A range within one major version** (Dimitri, 19 October 2026: "with in major, ensures that no rerelease is
     needed for patch fixes"): an exact version (`1.2.0`), a caret range (`^1.2.0`, from 1.2.0 below 2.0.0; for 0.x
     npm's meaning, `^0.2.3` below 0.3.0) or a tilde range (`~1.2.0`, below 1.3.0) (`isRangeWithinMajor`,
     `platform/plugins/compat.ts`). So a patch or minor release of the required plugin needs no new release of the
     plugins that build on it, and a major version, which may break them, is never taken without one. `*`, `x`, an
     open end (`>=1.0.0`, `>1.0.0`) and ranges across major versions (`>=1.0.0 <3.0.0`, `1.x || 2.x`) are refused,
     naming both plugins and the rule (`requiresRangeProblem`): by `validatePlugin` (so at load and by
     `shade-plugin build`) and when a package is installed (its signed `requires`). The `shade` range is unchanged:
     it keeps the npm forms `isVersionRange` reads (alternatives and comparisons included), and `satisfiesVersion`
     reads both; SHADE's own promise per major version is point 3's.

   In the loader (`platform/plugins/requires.ts`, `loader.ts`):
   - a plugin whose required plugin is missing, or of a version outside its range, is refused with an error naming
     both (`Plugin "reader" requires "shelf" ^1.0.0, but "shelf" is 2.0.0`); plugins that require each other in a cycle
     are refused (`Plugins "hen" → "egg" → "hen" require each other in a cycle`);
   - the required plugins load first: every slot registers their parts before the plugins that build on them;
   - **at the API's start, a plugin whose requirements are not met is left out**, with the plugins that build on it
     (`withRequirementsMet`), and the API starts without them; the Plugins screen says why (`leftOut` reason
     `requires`), the log and the error log too. So is a plugin granted a collection of another plugin that it does
     not require or that no longer shares it (an update of that plugin that shares less, `sharedUseProblems`). The
     loader itself still refuses such a set: one package must not keep an instance from starting;
   - **a plugin counts as off while a plugin it requires is off** (`isPluginOn`, the admin's switch list too), whatever
     its own row says;
   - **switching off, uninstalling or removing a plugin that a plugin that is on requires is refused**, naming the
     plugins that need it (CONFLICT; `plugins.manage`, admins only, as every plugin action); switching one on still
     needs its required plugins on first;
   - **at start, a package whose manifest requires other plugins (or ranges) than its signed `requires` is left out**
     (reason `requires`): the consent and the install checks read the signed list;
   - versions and ranges are read as npm reads them, a pre-release coming before its release (`1.2.0-beta.1` is not
     `^1.2.0`);
   - **uninstalling** a plugin names the plugins that build on it while they are off (`builtOnBy`): what they use of
     its data goes with it;
   - **installing** (decision 0044) checks the package's signed `requires` (written by `shade-plugin build`) against
     what is installed: a range not within one major version, a required plugin that is not installed, or of another
     version, is refused naming both (VALIDATION), and so is an update that a plugin installed builds on with a range the update is outside of, or
     that no longer shares a collection such a plugin uses.
   Uploaded plugins (0034, 0040) may not have `requires` or `shares` (platform plan, rule 3).
7. **Shared collections of a required plugin** (Dimitri's ruling in 0055):
   - a plugin marks collections of its own as shared: `shares: { collections: ['shelf-items'] }` (anything that is not
     its own collection is refused);
   - a plugin's `uses` may then list actions of those collections, **when it requires that plugin**; another plugin's
     collection that is not shared, or of a plugin it does not require, stays refused at load (the collections slot,
     `sharedUseProblems`), left out at the API's start, and refused at install (whose collection it is: the plugin
     that declares or shares it, else by the namespace rule over every installed plugin);
   - **the consent names both**: the provider's lists what it shares (a new ability kind, `sharedCollections`, signed
     like the others); the consumer's lists the plugins it builds on with their versions and which of their shared
     collections it uses, and each such grant says whose collection it is ("Read Shelf items, drafts included (shared
     by the shelf plugin)");
   - **an update that starts using another plugin's shared collection asks again**, as any new grant does (0055); so
     does an update of the provider that shares more;
   - what a grant on a shared collection allows is what it allows on core's collections: core's own content services,
     with their permission checks, validation and audit as `plugin:<name>`. The never-grantable list (0055) still holds.
8. **An extension point for shared visitor groups** (decision 0070, built with platform step 9): `shares` is the
   manifest's place for what a plugin offers the plugins that require it. Visitor groups are `shares.visitorGroups`
   beside `shares.collections`, reaching a required plugin's groups the way `uses` reaches its shared collections, on
   the consent (`sharedVisitorGroups`) and asked again when it grows. Any other key of `shares` is refused.

## Earlier decisions and what changes
- **0044**, point 5: "Each plugin declares the SHADE versions it works with (`shade: "^1.4"`)" becomes the rule of point
  3 above: SHADE's version is the SDK's, a removal is a major version from 1.0, and before 1.0 a minor may break. Plugins
  require plugins the same way, with `requires: { name: range }` (point 6). Point 10's "once the SDK settles, each
  plugin depends on a published SDK version" is ready: `shade-plugin init --registry` writes the published version and the release
  script can publish it; the official plugins move to it in their own repositories once the registry is up.
- **0042**, section 2: "publishing them to a registry is a later step" is ready to be done, to RG Digital's registry
  (point 5), with `@shadestack/core`, which they depend on. Public npm stays later (0046 *Revisit when*, 0023 point 5).
- **0046**: point 1's registry is what the release script publishes to; point 4's "publish the SDK to Verdaccio" on a
  release tag is `pnpm release:packages`. It stays **Proposed**: the platform plan had it accepted with this step, but
  the server isn't there yet, so nothing is published. It becomes Accepted, for the package registry at least, when
  Verdaccio runs and the first release is published; the image registry and the build runner follow under *Before
  launch*.
- **0031**, consequences: the names `sdk.test.ts` listed are now `contract.json`, with types, the manifest's parts and
  the admin host's names, each with its version: the public promise.
- **0050**: the SDK's surface is the contract's list; point 1's list gains the `@shadestack/plugin-sdk/contract` entry.
  Its section "What this is not" stays word for word.
- **0053**, point 5: the signed abilities gain `sharedCollections`.
- **0055**, "Decided with Dimitri", *Collections*: built as decided (point 7); "until then another plugin's collection
  stays refused at load" now reads "unless it is a shared collection of a plugin it requires".
- **0023**, point 5: unchanged; the licence stays FSL, and the packages go to a private registry.

## Consequences
- `sdk.test.ts` reads every entry point with TypeScript (about five seconds). Adding a name to the SDK means adding it
  to `contract.json` with `since` and running `pnpm sdk:changelog`; the test says which.
- The SDK's tarball holds its own files (and the test database's scripts), and depends on `@shadestack/core` and
  `@shadestack/astro` at SHADE's exact version: core's files and their dependencies (Better Auth, the AWS SDK, sharp, …)
  come once, with `@shadestack/core`, which the test harness drives. A plugin installs `@shadestack/astro` with the SDK
  even without a site part. `@shadestack/core` as published gains `./internal/*` for the SDK.
- The dry run found `@shadestack/nuxt` importing `@nuxt/kit`, which it only had as a devDependency: it is now also a
  peer (`>=4 <5`), like `nuxt`; the lockfile is unchanged.
- `requires` as a list no longer loads. None of the official plugins used it.
- A `requires` range across major versions (`*`, `>=1.0.0`, `1.x || 2.x`) no longer loads, builds or installs: a plugin
  that works with two major versions of another is released once for each. None of the official plugins uses `requires`.
- A package that requires a missing plugin no longer stops the API from starting; it is left out, like a package whose
  signature no longer checks out. The Plugins screen's reasons gain `requires`.
- New fixtures for the browser tests: `shelf`, `reader` and `needs-probe` (`e2e/fixtures/make-requires-packages.ts`),
  signed with a key of their own (`REQUIRES_TEST_KEY`).
- Deprecation warnings are written to the API's log and by `shade-plugin build`; the Plugins screen does not show them
  yet.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A plugin reading or changing another plugin's collections without that plugin offering them or the admin agreeing | Only collections a plugin it requires shares, and only the actions its signed `uses` list; refused at load and at install otherwise (also a collection of an installed plugin it does not require), left out at start | `loader.test.ts`: "grants a required plugin's shared collections, never one it does not share, nor any of a plugin not required", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares, or of a plugin it does not require, …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses" (the stranger) |
| An update quietly starting to use another plugin's shared collection, or a provider quietly sharing more | Both are signed abilities (`uses`, `sharedCollections`): the consent marks them new and installing needs consent to them | `packages.test.ts`: "installs a plugin that builds on another …" (the update asks again, and the provider sharing more asks again) |
| A consent that hides whose data a plugin reaches | The consumer's consent names the plugin it builds on, its version and the shared collections it uses; each grant says whose collection it is; the provider's lists what it shares | e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins and the shared collections it uses …" |
| A plugin running against a version of the plugin it builds on that it was not made for (an old one, a pre-release of the one it needs, or an update that stopped sharing a collection it uses) | The range and the shared collections it uses are checked at install (both ways: the new plugin, and an update of the one it builds on) and at every start, where it is left out | `loader.test.ts`: "refuses a plugin whose required plugin is missing or of another version, naming both …", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares …"; `packages.test.ts`: "installs a plugin that builds on another …" (shelf 2.0.0, and shelf 1.3.0 that shares nothing); `compat.test.ts`: "puts a pre-release before its release …" |
| A plugin running half-working while the plugin it builds on is off, or the provider switched off, uninstalled or removed under a plugin that is on | It counts as off while a required plugin is off; switching off, uninstalling and removing are refused while a plugin that is on needs it, naming that plugin; admins only | `loader.test.ts`: "counts a plugin as off while a plugin it requires is off"; `plugins.test.ts`: "switches plugins on and off in the order their requirements allow", "counts a plugin as off while a plugin it requires is off, and never uninstalls or removes what a plugin that is on needs", "leaves plugin management to admins" |
| One package with an unmet requirement, or a grant on a collection no longer shared, keeping the whole instance from starting | At start it is left out with the plugins that build on it; the rest start; the Plugins screen says why | `loader.test.ts`: "leaves out, for the API's start, a plugin whose requirements are not met, and the plugins that build on it", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares …"; e2e `plugins-packages.spec.ts` (needs-probe) |
| A plugin named like a property every object has (`constructor`) counted as required by every plugin, or crashing an install | `requires` is read by its own entries only | `loader.test.ts`: "reads requires by its own entries only: a plugin named constructor …"; `packages.test.ts`: "installs a plugin that builds on another …" (constructor) |
| Plugins requiring each other, to make the load order or the switch loop | A cycle is refused at load; the switch's walk stops at a plugin it has seen | `loader.test.ts`: "refuses … plugins that require each other" |
| A malformed `requires` or `shares` slipping through, or sharing what isn't its own (core's posts) | `validatePlugin` checks the shape, names and ranges; the collections slot refuses a shared collection that is not the plugin's own; any key of `shares` but `collections` is refused | `loader.test.ts`: "refuses requires that is a list, names no plugin, has a range not within one major version or names itself", "refuses to share what is not its own collection, or anything but collections …" |
| A plugin taking any future version of the plugin it builds on (`*`, `>=1.0.0`, `>=1.0.0 <3.0.0`), so a major version that changes or stops sharing what it uses runs under it unreviewed | `requires` ranges stay within one major version: an exact version, `^` or `~`; anything else is refused by `validatePlugin` (load, `shade-plugin build`) and at install, naming both plugins and the rule | `compat.test.ts`: "isRangeWithinMajor …" (each accepted and refused form); `loader.test.ts`: "refuses requires that is a list, names no plugin, has a range not within one major version or names itself"; `packages.test.ts`: "installs a plugin that builds on another …" (`*`, `>=1.0.0`, `>=1.0.0 <3.0.0`, `^1.0.0 \|\| ^2.0.0`) |
| A sandboxed (uploaded) plugin using `requires` or `shares` to reach a trusted plugin's data | Neither is a part an uploaded plugin may have | `loader.test.ts`: "leaves requires and shares to plugins with full access …" |
| A requirement edited into a package after signing, or left out of the signed list | `requires` is in the package and covered by its signature; at start the manifest's must equal the signed one | `package.test.ts`: "writes the plugins it builds on into the package, covered by its signature"; `plugin-packages.test.ts` (API): "refuses a package whose manifest requires other plugins than its signed list says" |
| A SHADE update silently breaking installed plugins by dropping or renaming an SDK name, type, manifest part, admin host name or a whole entry point | Every name is in the contract; the test refuses a name gone without a deprecation, or removed before a minor version passed (from 1.0: outside a major) or before its deprecation was released; the entry points are `package.json`'s exports | `contract.test.ts`: "refuses a name it doesn't list, one listed of another kind, and one removed or renamed without a deprecation", "keeps a deprecated name for at least one minor version …", "from SHADE 1.0, removes a name only in a major version", "counts an entry point that is gone as every name of it gone", "refuses a deprecation dated before the name was added, and a removal whose deprecation never shipped"; `sdk.test.ts`: "is kept: …", "offers exactly the entry points the contract lists …", "exports at runtime exactly the values the contract lists …" |
| A plugin author not noticing a deprecation until the name is gone | Warnings naming the plugin when the API loads it and when it is built | `plugin-packages.test.ts` (API): "warns about each, naming the plugin …"; `package.test.ts`: "warns, naming the plugin, about each deprecated name it uses …"; `contract.test.ts`: "says which are deprecated, with a warning …" |
| A changelog that says something other than what changed | It is written from the contract and checked against it | `sdk.test.ts`: "has a changelog that says what the contract says"; `contract.test.ts`: "lists per version, newest first, …" |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code of the repository) or something broken | Each package is staged with only the files its entry points reach; the tarball is checked: SHADE's version, no `workspace:`, every import resolves inside it or is declared | `release-packages.test.ts`: "takes exactly the files its entry points reach …", "stages the SDK as its folder: core through core's package at SHADE's exact version, no core file in it", "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give", "stages SHADE's own SDK without core's files …", "refuses a version other than SHADE's, a dependency that is not published, and a staged import that leaves the package"; `pnpm release:packages --dry-run` |
| Publishing to public npm by mistake, or to a registry over plain http, or a registry token in a repository | The packages stay `private`; only the script publishes, only when told to (`--publish`) and only to an https registry it is given; `init`'s `.npmrc` reads the token from the environment | `release-packages.test.ts`: "publishes only to an https registry it is given", "is a dry run unless told to publish, whatever registry the environment names"; `template.test.ts`: "depends on the published SDK of this SHADE version from the registry it is given, else on the workspace's, …" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` from the public npm registry (dependency confusion) | `init` writes a range only with the `.npmrc` that takes `@shadestack` from RG Digital's registry; without one, the workspace's SDK | `template.test.ts`: "depends on the published SDK of this SHADE version from the registry it is given, else on the workspace's, never on the public npm registry" |
| Using the registry to get code onto an instance | An instance never installs from the registry: it runs only packages signed by a key it trusts (0044, point 4); the registry needs sign-in, and only the release runner publishes (0046) | `packages.test.ts`: "installs only what a trusted key signed, …" |

## What this is not
A sandbox, still (0050, "What this is not"). The contract is a promise about names, so that honest plugins keep
working across SHADE's versions; it doesn't stop a trusted plugin from importing core's files or reading memory. The
checks that are the plugin author's own (its input, its rate limits beyond the declared ones, what its routes return
and to whom, the data it keeps) stay theirs; the guide "Build a client plugin" lists them. A required plugin's shared
collections are reached through core's services, with their checks; a trusted plugin that reaches past them is no
less trusted than before.

## Revisit when
- Verdaccio is up (0046): publish the first release, move the official plugins to the published SDK, and accept 0046's
  package registry with this record.
- SHADE reaches 1.0: from then the major-version rule of point 3 binds every removal; the release notes say so.
- The SDK stops being made of core's files (its own package with its own code): drop `INTERNAL_EXPORT` and its
  dependency on `@shadestack/core`, or keep the dependency for the entry points only.
- Plugins without a site part mind installing `@shadestack/astro` with the SDK: make it an optional peer dependency.
- Decision 0070 is built: add `shares.visitorGroups` (point 8).
- A plugin needs a type deprecation the API can see, or the Plugins screen should show deprecation warnings.
