# 0020 — Releases, docs, licence and names

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026, licence changed 28
October 2026). Consolidates how SHADE is released, documented, licensed and named: old records 0023 (licence and
ownership), old 0073 (public at the first stable release), old 0024 (the rename to SHADE), old 0074 (the names
shadehq.dev, @shadestack, shadehq-dev), old 0045 (the docs repository), old 0046 (release infrastructure, replaced),
old 0057 (point 5: the release script, the registry, `init --registry`), old 0069 (point 3: the advisory check before
each release), old 0017 (build once, version and channel tags) and old 0042 (section 2: publishing the packages
later).

## Context
Every client runs the same SHADE image ([0002](0002-an-instance-anywhere-docker-runs.md)); plugins are installed
packages built against a published SDK ([0007](0007-trusted-and-untrusted-plugins.md),
[0009](0009-the-sdk-contract-and-where-plugins-appear.md)); frontends use SHADE's packages per framework
([0017](0017-frontends-and-the-rendering-core.md)). So SHADE needs a place to publish packages and images, a pipeline to
build them, a licence that lets clients and their developers run and change it, and names.

The repositories were private; GitHub Actions' free minutes for private repositories ran out in October 2026. Old 0046
proposed RG Digital's own server for releases: Verdaccio for packages, Docker's `registry` for images and a self-hosted
runner, all as Coolify services. Old 0073 then chose public repositories, with which npm, GitHub's container registry
and GitHub's runners are free, so releases need no server of RG Digital's.

RG Digital earns from building systems on SHADE and running instances for clients, not from licences. SHADE is free to
self-host, with nothing behind a paywall.

What changed against the old records:
- Old 0046 is replaced (it was never accepted): no RG Digital registry, image registry or runner server.
- Old 0057 point 5 published to "RG Digital's registry" with `access: 'restricted'`: packages go to the public npm
  registry under the `@shadestack` scope, which RG Digital owns, with `access: 'public'`. The script's registry option
  stays, with npm's public registry as its default.
- Old 0023 (everything FSL) and old 0073 (core under the BSL with an AGPL-3.0 future, the SDK and the framework
  packages under the FSL) are replaced: all of SHADE's code is Apache-2.0 (point 3). Old 0073's "public now" was
  changed the same day to "public at the first stable release".
- Old 0024's package scope (`@shadecms`, core `@shadecms/shade`) and GitHub organisation (`shadecms`) were replaced by
  old 0074. Old 0024's consequence about Coolify variables is history: SHADE is host-neutral.
- Old 0045's docs address `shade-docs.rg-digital.dev` is now `docs.shadehq.dev` (old 0074).
- Old 0023 point 6 named "their server and Coolify app where they host it themselves": now their server, however it runs
  Docker.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): `SHADE_API_URL`
  and `SHADE_ADMIN_URL` (was `PUBLIC_URL`); **team** (was editors) and **users** (was visitors with an account), so the
  `shade_user.*` cookies are the users'; trusted and untrusted plugins, **server packages** and **sandbox packages**;
  **deploy** means only shipping a new SHADE image.

## Decision
1. **Releases** (replacing old 0046):
   - **Packages to npm under `@shadestack`** (owned): the plugin SDK, `@shadestack/core` and the framework packages with
     what they use (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, `render`, `tree`, `expressions`,
     `styles`, `interactions`, `a11y`): every package whose `package.json` has `publishConfig`. They carry SHADE's
     version and move with it, but for the framework adapters (`next`, `nuxt`, `sveltekit`), which have version lines
     of their own and are released alone (amended 7 November 2026, [0009](0009-the-sdk-contract-and-where-plugins-appear.md)
     point 7).
   - **`pnpm release:packages`** (`scripts/release-packages.mjs`, old 0057 point 5) stages each package as its folder
     with exactly the files its entry points reach, its dependencies at their versions (`workspace:` becomes that
     package's version), packs it with pnpm and checks the tarball: SHADE's version (an adapter's own, with a range of
     SHADE versions that holds SHADE's and a changelog section for it), no `workspace:` left, every
     relative import inside the package, every other import declared, the licence (point 3). The SDK depends on
     `@shadestack/core` at SHADE's exact version and imports core through it (`@shadestack/core/internal/<path>`, which
     core has only as published), never carrying core's files. Every package is `publishConfig.access: 'public'` (the
     script refuses another): frontends and plugins install them from npm, and each one's `@shadestack` dependencies
     must be installable too. The registry is npm's public one unless `--registry` names another (https only); the
     token comes from the release runner's npm configuration, never the repository. It is a dry run unless given
     `--publish`, which publishes SHADE's packages; `--publish --adapter <name>` publishes only that adapter. The
     packages stay `private` in the workspace, so a stray `pnpm publish` refuses them.
   - **Built, not source** (amended 10 November 2026): the packages are TypeScript in the repository, but each goes to
     npm as JavaScript with its declaration files, built by the release script where the package is staged (one
     TypeScript program per package, its own compiler options, relative imports ending in `.js`), its `exports` giving
     `{ types, default }` and no TypeScript source left. Node won't strip types from files under `node_modules`
     (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), so a plugin's script, the `shade-plugin` command or a site run
     on plain Node could not use source; inside the workspace, where SHADE itself runs its TypeScript on Node's own
     type stripping, the packages stay source. Every release run unpacks the packed packages into a scratch project,
     imports every entry and runs every bin on plain Node, and stops on any that does not load (components, CSS and
     framework modules are left to the bundler).
   - **`shade-plugin init`** writes a plugin that depends on the workspace's SDK (`workspace:^`), where plugins are
     developed; outside the workspace a plugin depends on the published SDK from npm, with no `.npmrc`.
   - **To be built for npm:** the release job on GitHub's runners with npm's token, and `init` depending on the
     published SDK from npm once it is there.
   - **Images to GitHub Container Registry**, built once per release by CI, tagged by version (`1.4.0`) and channel
     (`stable`) (old 0017); instances pull them. Waves, pinning and backups before migrations are in
     [0002](0002-an-instance-anywhere-docker-runs.md). Pushing to GHCR is to be built.
   - **CI and builds on GitHub's runners**, free for public repositories. Pull requests: lint, the security checks of
     [0019](0019-errors-alerts-and-security-testing.md), and the typecheck and tests of only the packages they change
     and those that depend on them (`pnpm test:affected`: each package's own `test` script under pnpm's filter
     `...[origin/main]`, no other tool; a change at the root runs everything); merges to `main` and every night: the
     full typecheck and suite and Playwright, by area side by side; every night: the framework matrix
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 7); a release tag (`v1.4.0`): build the image
     once, push it, publish the packages (amended 7 November 2026). Until the repositories
     are public, CI is off: the full suite and Playwright run locally before merging, and the release steps are run by
     hand.
   - **Release gates:** before each release, Better Auth's advisories are checked against the pinned version
     (`pnpm advisories:better-auth`, reading the repository's list and the GitHub Advisory Database; an advisory that
     names no package counts as covering `better-auth`), recorded in the release notes with the date, the version and
     why each advisory does or doesn't touch SHADE; one that touches SHADE's parts holds the release
     ([0006](0006-accounts-roles-and-permissions.md)). The other gates are in
     [0019](0019-errors-alerts-and-security-testing.md).
   - **The advisory list ships with each release**: the list of known vulnerable packages that the admin approval's
     vulnerability check reads ([0007](0007-trusted-and-untrusted-plugins.md)) is part of the release, so approving a
     server package on an instance makes no outside call.
   - A client who leaves gets the image version they run and their plugin packages with source
     ([0001](0001-what-shade-is.md)); they never depend on our accounts.
   - **SHADE's site image** (`shade-site`, the runner) is built and released from its own repository, as SHADE's image
     is from `shade` (old 0047).
   - **CI in every repository:** `shade-site`, the official plugins, the workspace and the docs check out the SHADE
     workspace with their own commit in it and run the workspace's checks plus their own tests; while the submodules are
     private this needs the repository secret `SHADE_WORKSPACE_TOKEN` (a token that may read the `shadehq-dev`
     repositories). The workspace's `pnpm-lock.yaml` locks the site and the plugins, whose CI installs with
     `--frozen-lockfile` from it; lockfiles of their own come when they depend on published packages (old 0046).
2. **Docs in their own repository, `shade-docs`** (old 0045), published at `docs.shadehq.dev`:
   - the docs site (Docus) at its root and every published page, for core and the official plugins, in `content/`
     (`1.start`, `2.run`, `3.guide`, `4.developers`, `5.security`, `6.contributing`, `7.project`, `index.md`); the
     roadmap and the known issues with them (ticking a roadmap step off is part of that step's docs PR);
   - **the decision records stay in `shade`** (`docs/decisions/`): they explain the code next to them and are read
     before changing it; the dated plans are in the private `shade-workspace` (`plans/`);
   - **docs and code change together through paired PRs**: a change to what users can do opens a PR in `shade-docs`
     with the one in `shade` (or a plugin's repository), each linking the other, merged together; a change to a
     feature's code or tests updates the feature's `README.md` beside the code, in the same PR;
   - one checkout for both: `shade-docs` is the `docs` submodule of `shade-workspace`;
   - code points to a page by repository and path (`shade-docs: content/4.developers/2.collections.md`);
   - a client's own plugins document themselves in the client's repository;
   - a licence page (`content/2.run/4.licence.md`) explains the licence in plain words; it is a summary, not the
     licence;
   - `shade` itself has no published docs: its README points to the site and to `shade-docs`;
   - the docs are a static site (`pnpm generate` into `.output/public`), published on Cloudflare as a Worker's static
     assets (`wrangler.jsonc` in `shade-docs`); `markdown.ts` drops links to pages that aren't published (any link that
     leaves `content/`);
   - what a leaving client gets ([0001](0001-what-shade-is.md), point 7) includes the docs: an export of the site, or
     access to `shade-docs` (public from the first stable release).
3. **Licence** (old 0023, old 0073; Dimitri, 28 October 2026). Not legal advice.
   - **SHADE's code is under the Apache License 2.0** (`Apache-2.0`): core and the apps, the SDK and the framework
     packages, the official plugins (`shade-plugin-*`), `shade-docs`, `shade-site` and `shade-services`
     ([0002](0002-an-instance-anywhere-docker-runs.md) point 14). Each version is Apache-2.0 from the day it is published; there is no
     change date and no change licence. `shade-workspace` has no licence: it only gathers the other repositories to
     work on them together.
   - **Why:** anyone should be able to check what they may do with the code without asking. A change sent back as a
     pull request helps everyone who runs SHADE; a licence that limits use pushes people towards forks instead. Any use
     is allowed, a hosted offering competing with RG Digital's included, under another name.
   - **What protects SHADE:** the `NOTICE` file, which a fork must keep under the Apache License (its section 4(d));
     the trademark policy (`TRADEMARKS.md`), so a fork uses another name and no brand files; and the admin's About
     screen, which shows the `NOTICE` text read from the built image (`apps/api/src/about.ts`), so it stays visible in
     a running fork.
   - `package.json` `license` is `Apache-2.0` everywhere. Each repository has the Apache License as `LICENSE` and
     SHADE's `NOTICE`. `pnpm release:packages` refuses a package with another `license` or a licence file of its own,
     and checks that every packed tarball carries `LICENSE` and `NOTICE`. `apps/admin/LICENSE` (the MIT notice of the
     Nuxt UI dashboard template) stays, and `NOTICE` names it.
   - **Contributions:** outside pull requests are welcome, signed off under the Developer Certificate of Origin
     (`git commit -s`, `CONTRIBUTING.md`); no contributor agreement, since there is no later licence choice for one to
     keep.
   - **Repositories public at the first stable release:** `shade`, `shade-docs`, `shade-site`, `shade-plugin-website`
     and `shade-services`, so anyone can run SHADE with a website and client services from public code, as the docs
     describe. Each has `LICENSE`, `NOTICE`, `SECURITY.md`, `CONTRIBUTING.md` and a README, and its whole history is
     scanned for secrets, before it goes public (`shade` on 19 October 2026 with gitleaks: no real secrets; four test
     fixtures allow-listed in `.gitleaks.toml`); GitHub's private vulnerability reporting and Dependabot alerts are
     switched on that day. RG Digital's internal pages are kept in a private repository of their own.
   - **Private:** `shade-plugin-appointments`, `shade-plugin-commerce` and `shade-plugin-analytics`, which reach an
     instance as signed packages released with SHADE; `shade-workspace`, which only gathers the repositories for SHADE's
     maintainers; `shade-brand`. Making a repository public changes nothing in its licence.
   - **What a client owns:** their content, media, users and database; the plugins and sites made for them (their own
     code under their own licence; the plugin template adds none); their server where they host it themselves. RG
     Digital holds the copyright of SHADE's code (under the licence above) and the official plugins. Whether an official
     plugin is included with hosting or sold is a business choice per plugin, not a licence question. The client
     contract, general terms and a data processing agreement are RG Digital's business documents, kept outside SHADE's
     repositories.
   - **The name and the brand:** the name SHADE, the logo and every brand file (`shade-brand`, and the brand files in
     the code repositories) are RG Digital's, all rights reserved, used only as `TRADEMARKS.md` says. The Apache
     License grants no trademark rights (its section 6). A fork may not call itself SHADE.
   - **No budget or legal entity yet:** RG Digital holds the copyright; no paid legal review or pentest
     ([0019](0019-errors-alerts-and-security-testing.md)).
4. **Names** (old 0024, old 0074):
   - **SHADE**, renamed from its first name in October 2026 as a clean break: no fallbacks for old names. The full name is
     Self-Hosted Adaptive Data Engine. How SHADE is described (no category word) is in [0001](0001-what-shade-is.md).
   - **The words for SHADE's parts were revised on 21 October 2026** (team and users, trusted and untrusted plugins,
     capabilities, manifest parts, schedules and processes, the content API, rebuild and build, the layers). The
     glossary in shade-docs (`content/1.start/3.glossary.md`) lists each with its Dutch admin word and what it
     replaces; the naming pull requests that renamed the code are listed in [0004](0004-the-code-and-the-api.md) point
     18. The same clean break holds: nothing is live, so there are no aliases or fallbacks for the old names.
   - **Domain** `shadehq.dev`: the site at `www.shadehq.dev`, the docs at `docs.shadehq.dev`, SHADE's own instance at
     `admin.shadehq.dev`. Examples reach an instance at an `admin.` host (`admin.example.com`).
   - **npm scope** `@shadestack`; the core package is `@shadestack/core` (entry points `@shadestack/core/services` and
     `@shadestack/core/permissions`, so no import reads `core/core`); the others keep their names under it
     (`@shadestack/plugin-sdk`, `@shadestack/tree`, `@shadestack/astro`, …).
   - **GitHub organisation** `shadehq-dev`: every link, submodule URL, CI checkout and the security reporting address
     point there; published packages' `repository`, `bugs` and `homepage` name their repository and
     `https://docs.shadehq.dev`.
   - **The frontend option** `adminOrigin` (the admin's origin a preview accepts messages from and may be framed by),
     with `data-admin-origin` on the site.
   - **Code and runtime names:** `Shade*` in code (`ShadeError`, `ShadePlugin`, `createShadeClient`, `useShade`);
     environment variables `SHADE_*` (`SHADE_API_ROLE`, `SHADE_API_URL`, `SHADE_ADMIN_URL`, `SHADE_API_TOKEN`,
     `SHADE_USER_URL`, `SHADE_MEDIA_BASE_URL`, `SHADE_TEST_*`) and the site's build secret `shade_api_token`; cookies
     `shade.*` (the team), `shade_user.*` (users), `shade_admin_locale`; browser storage `shade-consent` and the
     islands' kept state `shade.kept.<name>` ([0014](0014-pages-are-a-typed-node-tree.md)), the `shade:consent` event;
     CSS classes `.shade-*`, `data-shade-*` attributes, the meta tags `shade-user-api` and `shade-preview`, the preview
     bridge's `source: 'shade'`; key derivation: the vault's HKDF salt `shade` with purposes `shade:secrets` and
     `shade:plugin-settings`, and the users' auth key `shade:user-auth:`; default hosts `shade-api` and
     `shade-preview`; API tokens prefixed `shd_` (older `vsl_` tokens are refused).
   - **Not renamed:** environment variables keep the `SHADE_` prefix (none was named `cms`), Docker images (`shade`,
     `shade-site`, `shade-preview`, `shade-site-runner`), database names (`shade`, `shade_e2e_*`, `shade_test_*`),
     plugins' package names (`shade-plugin-*`), and history: the old archive in git and the dated plans keep the names
     they were written with.
   - Names follow the wording rule: no category word for SHADE, and no name that repeats a word.

## Rejected alternatives
- **Releases from RG Digital's own server** (old 0046: Verdaccio, Docker's `registry` and a self-hosted runner as
  Coolify services): three more services to back up and monitor, releases waiting when the server is down, and a runner
  that must never take public pull requests. Public repositories make npm, GHCR and GitHub's runners free.
- **GitHub Packages, private** (old 0046): every install needs a GitHub token, also for a client's developer after
  leaving.
- **A licence that limits use and opens later** (old 0023 and old 0073: the BSL for core with AGPL-3.0 after two years,
  after Directus's model, and the FSL for the SDK and the framework packages; also considered there: a revenue
  threshold, the Elastic License 2.0, PolyForm Shield). It kept a competing hosted offering for RG Digital, but every
  user had to work out whether their use was allowed, contributions needed an agreement so RG Digital could keep
  choosing the licence, and limits push people towards forks. RG Digital doesn't earn from licences (Dimitri, 28
  October 2026).
- **Names with `cms` in them** (old 0074): they no longer said what SHADE is; `@shadecms`, `shadecms`, `cmsOrigin` and
  `cms.` hosts are gone.
- **`@shadestack/shade` as the core package** (old 0074): says the name twice.
- **Docs inside `shade`** (old 0045): they would describe code that is no longer there once plugins live in their own
  repositories, and `shade` may not name a plugin.
- **Aliases or fallbacks for old names** (old 0024, old 0074): nothing was published or live; a clean break.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code) or something broken | Each package staged with only the files its entry points reach; the tarball checked | `test/scripts/release-packages.test.ts`: "takes exactly the files its entry points reach, with the files they read beside them", "refuses a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package", "stages SHADE's own SDK without core's files, depending on @shadestack/core at SHADE's version exactly" |
| The SDK shipping a copy of core's files, or depending on another core version | The SDK imports core through `@shadestack/core` at SHADE's exact version; the tarball is checked | `release-packages.test.ts`: "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give" |
| Publishing by mistake, to a registry over plain http, or with a token in a repository | Only the script publishes, only with `--publish`, only over https (npm's registry unless another is given); tokens from the runner's npm configuration | `release-packages.test.ts`: "publishes only to an https registry, npm’s public one unless another is given", "is a dry run unless told to publish" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | RG Digital owns the `@shadestack` scope on npm; `init` depends on the workspace's SDK | `shade/plugin-sdk/test/tools/template.test.ts`: "depends on the workspace’s SDK and needs no .npmrc (decision 0020)"; owning the scope is an npm account setting, not a test |
| A package that only runs through a bundler (TypeScript source, which Node refuses under `node_modules`), or whose types name a package it doesn't depend on | Each package built to JavaScript and declarations; every entry imported and every bin run on plain Node from the packed tarballs; a declaration error stops the release | `release-packages.test.ts`: "publishes built JavaScript with its declarations, never TypeScript source (decision 0020)", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" (the dry run builds and loads every package) |
| A package carrying the wrong licence, or without its LICENSE and NOTICE | Every `license` field Apache-2.0, the root's LICENSE the Apache License and its NOTICE SHADE's, no package with a licence file of its own; checked again in the packed tarballs | `release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" |
| A fork hiding where it comes from | The About screen shows the `NOTICE` read from the build, which a fork must keep | `apps/api/src/about.test.ts`: "reads the build's NOTICE and third-party list beside the server, whichever folder below it runs" |
| A secret in a public repository's history | The whole history scanned before going public; gitleaks on every change | gitleaks (`pnpm security:scan secrets`); `test/scripts/ci-security.test.ts`: "keeps no token in the checkout it mounts into gitleaks' container" |
| A release with an unreviewed Better Auth advisory | The advisory check before each release; the pinned version must be the reviewed one | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each"; `scripts/architecture/better-auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against" |
| Using the package registry to get code onto an instance | An instance never installs from npm: it runs only trusted plugins (signed by a key it trusts, or approved) | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed…" ([0007](0007-trusted-and-untrusted-plugins.md)) |
| A tampered image pulled by an instance | Images built once by CI from a tag and pulled by version | To be built: the GHCR release job (and signing images, if wanted) |
| A security fix visible in public code before clients have it | Fixes reach clients in waves quickly ([0002](0002-an-instance-anywhere-docker-runs.md)) | Process, not code |
| Client names, addresses or internal servers in public docs or records | Internal pages live in a private repository of their own | Review of each docs PR; not a test |

## Consequences
- Every checkout runs `pnpm install` after a rename of workspace links; branches started before a rename get the same
  mechanical change before they merge.
- A plugin package built before the `@shadestack` rename imports `@shadecms/plugin-sdk` and must be rebuilt and signed
  again; signing keys don't change.
- An instance or database from before the rename to SHADE would lose sign-ins, admin language choices and plugin
  secrets (the vault keys changed); none existed.
- Every change to what users can do is two PRs (code and docs), reviewed together.
- SHADE's docs, roadmap and decision records are public at the first stable release: no client names, addresses or
  internal servers in them.
- A hosted offering of SHADE is allowed to anyone, under another name and without the brand.
- `scripts/architecture/better-auth.test.ts` reads the record that names Better Auth's parts and reviewed version; that
  is now [0006](0006-accounts-roles-and-permissions.md).

## Revisit when
- SHADE gets its own legal entity: the copyright holder and the `NOTICE` change.
- A private repository (an official plugin, the workspace) should go public.
- SHADE reaches 1.0: the SDK's major-version rule binds every removal.
- Paired PRs are often merged apart, leaving the docs behind the code; or plugins' developer pages should move into
  their own repositories.
- The domain or scope must change again (a trademark conflict): the same mechanical rename while nothing is published;
  after that, with deprecated aliases.

## History
- 22 October 2026: the visitor API became the user API (`SHADE_USER_URL`, the cookie `shade_user.*`, the meta tag
  `shade-user-api`, the key label `shade:user-auth:`).
- 28 October 2026: the licence became Apache-2.0 for all of SHADE's code, replacing the BSL and FSL split; the brand
  stays RG Digital's; contributions under the DCO.
- 6 November 2026: `shade-site`, `shade-plugin-website` and `shade-host` go public at the first stable release too.
- 6 November 2026: every package `access: 'public'` on npm, the release script's registry npm's public one by
  default (`SHADE_REGISTRY_URL` gone), and `shade-plugin init` without `--registry` and its `.npmrc`.
- 7 November 2026: the framework adapters have version lines of their own and are released alone (`--adapter`,
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 7); pull requests run only the packages they change
  and their dependents, main and the nightly run everything, the browser tests by area.
- 8 November 2026: `shade-host` is renamed `shade-services` ([0002](0002-an-instance-anywhere-docker-runs.md) point 14, Name).
- 10 November 2026: packages go to npm built (JavaScript and declarations), not as TypeScript source, and every release
  run loads them on plain Node (point 1, Dimitri).
