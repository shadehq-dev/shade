# 0020 — Releases, docs, licence, names and the frontend kit's repository

**Status: Accepted** (21 October 2026). Built, except the release job on GitHub Actions (publishing to npm with
provenance and pushing the image to GitHub's container registry, and signing images if wanted; point 1), which comes
after the repositories are public and CI runs; nothing is published by hand. Consolidates how SHADE is released, documented, licensed and named: old records 0023 (licence and ownership), old
0073 (public at the first stable release), old 0024 (the rename to SHADE), old 0074 (the names shadehq.dev, @shadestack,
shadehq-dev), old 0045 (the docs repository), old 0046 (release infrastructure, replaced), old 0057 (point 5: the
release script, the registry, `init --registry`), old 0069 (point 3: the advisory check before each release), old 0017
(build once, version and channel tags) and old 0042 (section 2: publishing the packages later). On 13 November 2026 it
took in 0039 (point 5), which was a record of its own.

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

SHADE is free: Apache-2.0, no licence fee or key, and no paywalled features, ever. Anyone may host and run it,
commercially too ([0057](0057-an-open-project-for-the-business.md)).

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

The frontend kit (point 5). The `shade` repository holds two kinds of code. The first is what the image is built from:
`apps/api`, `apps/admin`, core (`shade/shade`), the plugin SDK and `@shadestack/svg`. The Dockerfile builds only the
admin and the API, which depend only on core and the plugin SDK; core depends only on the plugin SDK and `svg`. The
second is what frontends and the website plugin are built from: eleven packages in `packages/` (`client`, `render`,
`tree`, `expressions`, `styles`, `interactions`, `a11y`, `astro`, `next`, `nuxt` and `sveltekit`). None of them is in
the image. Since the editor engine moved out of core on 7 November 2026, core imports none of them, and a lint rule
keeps it that way. Their users are the website plugin, SHADE's own site and client frontends.

Both kinds share one repository, one workspace and one install. A contributor who wants to fix a renderer, an adapter,
the expression checker or the accessibility checker clones the whole of SHADE and meets Postgres, Redis and Docker in
the getting-started steps, though most of these packages' tests are plain unit tests. The nightly framework matrix runs
from the same repository as the API's tests. The image build copies the whole repository and installs every package,
though it needs five. Some coupling stays: `@shadestack/client` re-exports core's read client (`@shadestack/core/sdk`)
and imports shapes from `@shadestack/core/schema` (`PublishedSiteData`, `SearchResult` and others), and
`@shadestack/astro` imports core too; most of these packages share SHADE's version (`SHADE_VERSION`, a test keeps the
versions equal), only the three adapters having lines of their own; the browser tests of the site and of the renderers
run against SHADE's test instance (`@shadestack/e2e`). Until SHADE's packages are on npm, a repository outside `shade`
can only build from the workspace, as the site and the plugins do today, so a split before the first release would add
a submodule and save contributors little.

## Decision
1. **Releases** (replacing old 0046):
   - **Packages to npm under `@shadestack`** (owned): from `shade`, the plugin SDK, `@shadestack/core` and
     `@shadestack/svg`, every package whose `package.json` has `publishConfig`; they carry SHADE's version and move
     with it. The frontend kit (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, `cloudflare`, `render`,
     `tree`, `expressions`, `styles`, `interactions`, `a11y`) is published from its own repository, `shade-frontend`,
     on a version line of its own (point 5); the framework adapters (`next`, `nuxt`, `sveltekit`) have lines of
     their own inside it and are released alone ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 7).
   - **`pnpm release:packages`** (`scripts/release-packages.mjs`, old 0057 point 5) stages each package as its folder
     with exactly the files its entry points reach, its dependencies at their versions (`workspace:` becomes that
     package's version), packs it with pnpm and checks the tarball: the repository's version (SHADE's in `shade`, the kit's in
     `shade-frontend`, where an adapter has its own, with a range of kit versions that holds the kit's and a changelog
     section for it), no `workspace:` left, every relative import
     inside the package, every other import declared, the licence (point 3). The SDK depends on `@shadestack/core` at
     SHADE's exact version and imports core through it (`@shadestack/core/internal/<path>`, which core has only as
     published), never carrying core's files. Every package is `publishConfig.access: 'public'` (the script refuses
     another): frontends and plugins install them from npm, and each one's `@shadestack` dependencies must be
     installable too. The registry is npm's public one unless `--registry` names another (https only); the token comes
     from the release runner's npm configuration, never the repository. It is a dry run unless given `--publish`, which
     publishes the repository's packages; in `shade-frontend`, `--publish --adapter <name>` publishes only that
     adapter. Each of the two repositories has its own copy of the script (point 5.8). The packages stay `private`
     in the workspace (all at 0.1.0, none published yet), so a stray `pnpm publish` refuses them.
   - **Built, not source**: the packages are TypeScript in the repository, but each goes to npm as JavaScript with its
     declaration files, built by the release script where the package is staged (one TypeScript program per package,
     its own compiler options, relative imports ending in `.js`), its `exports` giving `{ types, default }` and no
     TypeScript source left. Node won't strip types from files under `node_modules`
     (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), so a plugin's script, the `shade-plugin` command or a site run on
     plain Node could not use source; inside the workspace, where SHADE itself runs its TypeScript on Node's own type
     stripping, the packages stay source. Every release run unpacks the packed packages into a scratch project, imports
     every entry and runs every bin on plain Node, and stops on any that does not load (components, CSS and framework
     modules are left to the bundler).
   - **`shade-plugin init`** writes a plugin that depends on `@shadestack/plugin-sdk` from npm in SHADE's range
     (`^0.1.0`), with no `.npmrc`; a plugin developed inside the SHADE workspace switches it to the workspace's own
     (`workspace:^`).
   - **The release job** (`.github/workflows/release.yml`, written, switched on when the repositories are public): on a
     version tag it runs the full suites, then `pnpm release:packages --publish` on GitHub's runners with npm
     provenance (`id-token: write`, `NPM_CONFIG_PROVENANCE`) and the npm token as the repository secret `NPM_TOKEN`.
     Nothing is published by hand. The order is: the repositories go public, then CI runs on them, then the first
     publish comes from Actions.
   - **Images to GitHub Container Registry**, built once per release by the same workflow (scanned and started before
     the push), tagged by version (`1.4.0`) and channel (`stable`, or `next` for a prerelease) (old 0017); instances
     pull them. Signing the images, if wanted, comes later. Waves, pinning and backups before migrations are in
     [0002](0002-an-instance-anywhere-docker-runs.md).
   - **CI and builds on GitHub's runners**, free for public repositories, in every repository's `.github/workflows`
     (`pnpm ci:check` in the workspace fails on any workflow that breaks these rules): `ci.yml` runs on pull requests
     (drafts skipped) and pushes to `main` and only runs lint, the typecheck, the security checks of
     [0019](0019-errors-alerts-and-security-testing.md) and the tests of only the packages a change touches and those
     that depend on them (`pnpm test:affected`: each package's own `test` script under pnpm's filter `...[origin/main]`,
     no other tool; a change at the root runs everything); `full.yml` runs weekly, by hand and before a release: the
     browser tests by area side by side, the image scan and Better Auth's advisories (the framework matrix,
     [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 7, and the starters are `shade-frontend`'s, point
     5.6); `release.yml` runs on a version tag (`v1.4.0`): the full run, then the packages and the image. Every
     workflow has `paths` filters, a `concurrency` group that cancels a superseded run (a release never cancels), a
     `timeout-minutes` on every job, Ubuntu runners (the desktop app's installers aside) and a pnpm store cache;
     Dependabot is weekly and grouped. Until the repositories are public, CI is off (each job checks
     `!github.event.repository.private`): the full suite and Playwright run locally before merging.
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
     ([0001](0001-what-shade-is.md) point 7); they never depend on our accounts.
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
   - what a leaving client gets ([0001](0001-what-shade-is.md) point 7) includes the docs: an export of the site, or
     access to `shade-docs` (public from the first stable release).
3. **Licence** (old 0023, old 0073; Dimitri, 28 October 2026). Not legal advice.
   - **SHADE's code is under the Apache License 2.0** (`Apache-2.0`): core and the apps, the SDK and the framework
     packages, the official plugins (`shade-plugin-*`), `shade-docs`, `shade-site` and `shade-programs`
     ([0002](0002-an-instance-anywhere-docker-runs.md) point 14). Each version is Apache-2.0 from the day it is
     published; there is no change date and no change licence. `shade-workspace` has no licence: it only gathers the
     other repositories to work on them together.
   - **Why:** anyone should be able to check what they may do with the code without asking. A change sent back as a
     pull request helps everyone who runs SHADE; a licence that limits use pushes people towards forks instead. Any use
     is allowed, hosting SHADE for others included.
   - **What keeps the attribution:** the `NOTICE` file, which a fork must keep under the Apache License (its section
     4(d)); `BRAND.md`, a short note with one request (point 3's name paragraph); and the admin's About screen, which shows the `NOTICE` text read from the built image (`apps/api/src/http/controllers/about.ts`), so it
     stays visible in a running fork.
   - `package.json` `license` is `Apache-2.0` everywhere. Each repository has the Apache License as `LICENSE` and
     SHADE's `NOTICE`. `pnpm release:packages` refuses a package with another `license` or a licence file of its own,
     and checks that every packed tarball carries `LICENSE` and `NOTICE`. `apps/admin/LICENSE` (the MIT notice of the
     Nuxt UI dashboard template) stays, and `NOTICE` names it.
   - **Contributions:** outside pull requests are welcome, signed off under the Developer Certificate of Origin
     (`git commit -s`, `CONTRIBUTING.md`); no contributor agreement, since there is no later licence choice for one to
     keep.
   - **Repositories public at the first stable release:** `shade`, `shade-docs`, `shade-site`, `shade-programs`, every
     official plugin (`shade-plugin-*`: website, appointments, commerce, analytics, error forwarding and nl; payments,
     forms, editorial and import are public from the start), `shade-desk`, and `shade-frontend` once point 5 has moved
     the kit there, so anyone can run SHADE with a
     website and client services from public code, as the docs describe (roadmap, "Public repositories and CI"). Each
     has `LICENSE`, `NOTICE`, `SECURITY.md`, `CONTRIBUTING.md` and a README, and its whole history is scanned for
     secrets, before it goes public (`shade` on 19 October 2026 with gitleaks: no real secrets; four test fixtures
     allow-listed in `.gitleaks.toml`); GitHub's private vulnerability reporting and Dependabot alerts are switched on
     that day. RG Digital's internal pages are kept in a private repository of their own.
   - **Private:** `shade-workspace`, which only gathers the repositories for SHADE's maintainers; `shade-brand`.
     Making a repository public changes nothing in its licence.
   - **What a business owns:** its content, media, accounts and database; the plugins and sites made for it (their own
     code under their own licence; the plugin template adds none); its server where it hosts itself. RG Digital holds
     the copyright of SHADE's code and the official plugins, under the licence above. Every official plugin is free
     and public; no feature is paywalled ([0057](0057-an-open-project-for-the-business.md) point 4). A provider's own
     contracts and terms are its business documents, kept outside SHADE's repositories.
   - **The name and the logo:** RG Digital made the name SHADE, the logo and the brand files (`shade-brand`, and the
     brand files in the code repositories). No trademark is registered or planned. `BRAND.md` asks, as a request
     and not a rule, that no one rebrands SHADE and sells it as their own product
     ([0057](0057-an-open-project-for-the-business.md) points 5 and 6).
   - **No legal entity of SHADE's own yet:** RG Digital holds the copyright; an external penetration test comes before
     the first release ([0019](0019-errors-alerts-and-security-testing.md) point 10).
4. **Names** (old 0024, old 0074):
   - **SHADE**, renamed from its first name in October 2026 as a clean break: no fallbacks for old names. The full name
     is Self-Hosted Adaptive Data Engine, spelled out on the "Our approach" page and nowhere under a headline
     ([0057](0057-an-open-project-for-the-business.md) point 2.5). How SHADE is described (no category word) is in
     [0001](0001-what-shade-is.md).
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
5. **The frontend kit in its own repository** (built 24 November 2026). The kit moved before the first publish: the
   release order is public repositories, then CI, then npm with provenance from Actions (point 1), so the move could
   not wait for a publish. Until `@shadestack/core` is on npm, `shade-frontend` installs and checks inside the SHADE
   workspace only, with no lockfile of its own. The pull request that moved the kit also amended
   [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (which packages share SHADE's version) and
   [0017](0017-frontends-and-the-rendering-core.md) (where the frontend packages live).
   1. **A new repository, `shadehq-dev/shade-frontend`** (workspace folder `frontend/`), holds the frontend kit:
      `client`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`, `astro`, `next`, `nuxt` and
      `sveltekit`, with `cloudflare` (the adapter for Cloudflare's runtime) and the starters. The folders keep their
      names under `packages/` and `starters/`. Its history starts from a copy of those folders at `shade`'s commit
      `934bb880`, which its first commit names; the earlier history stays in `shade`. The copy was scanned for secrets
      before the first push (`pnpm security:scan secrets`).
   2. **What the image is built from stays in `shade`:** `apps/api`, `apps/admin`, core, the plugin SDK,
      `@shadestack/svg` and `@shadestack/e2e`. `svg` stays because core checks every uploaded SVG with it, so the image
      would otherwise depend on another repository. The image never installs a package of the kit. Kit code still runs
      in instances through the website plugin: plugin server packages are bundled (`shade-plugin build`), so the
      plugin's signed package carries `tree`, `expressions`, `styles`, `interactions`, `render` and `a11y` into the
      API's process. That path is the website plugin's to guard (see *Threat model*).
   3. **The kit gets one version line of its own**, shared by its packages. The three adapters keep their own
      lines inside it, as today. SHADE's version stops covering the kit. `SHADE_VERSION` then covers core, the plugin
      SDK and `svg`, and the equal-versions test covers only those (`shade/test/kernel/plugins/compat.test.ts`). The
      kit's line starts at 0.1.0, in `shade-frontend`'s root `package.json`.
   4. **The kit names the SHADE versions it works with.** `@shadestack/client` (and `astro`) depends on the
      published `@shadestack/core` within one range (`^0.1.0` to start; `workspace:^0.1.0` in the workspace, packed as
      `^0.1.0`). It reads only the versioned APIs (`/api/v1/*`,
      [0004](0004-the-code-and-the-api.md)), so a kit release works with every SHADE release in its range. The kit's
      changelog (`CHANGELOG.md`) states the range on every release, as the website plugin's does
      ([0013](0013-website-editing-is-an-official-plugin.md)).
   5. **Moving the read client is not part of this step.** `createShadeClient` stays in `@shadestack/core/sdk` and the
      client keeps re-exporting it. A later step may move it into the client, together with a small types-only entry
      of core, once the dependency on all of core is found to cost something.
   6. **Tests.**
      - Unit tests of the kit run with no database, Redis or Docker: `pnpm install && pnpm test` in the new
        repository.
      - The renderer conformance suite (`renderer-contract.json`) stays in `render` and runs there.
      - Browser tests that need an instance run in the SHADE workspace, where `@shadestack/e2e` starts SHADE's test
        instance from the source pinned there, as the site's browser tests do today. `@shadestack/e2e` stays private
        and in `shade`: publishing it would make a test harness a public API to keep stable. The kit's own repository
        runs its unit tests and the conformance suite.
      - The renderer's browser tests that need no instance (render-dom, render-deferred, render-frameworks,
        render-preview, interactions) moved with the kit and run on its own Playwright (`e2e/` in `shade-frontend`);
        the one that needs an instance (slots) stays in `shade`.
      - The nightly framework matrix moved to the kit's repository (`scripts/framework-matrix.mjs`); its workflow comes
        with the kit's CI, once core is on npm.
      - A test in `shade` refuses any `@shadestack/*` dependency of `apps/api`, `apps/admin`, core or the plugin SDK
        other than core, the plugin SDK and `svg` (`test/checks/image-packages.test.ts`). This is the rule that keeps
        the image free of the kit. The plugin SDK's site entry stopped giving the Astro `Image` for it.
   7. **The workspace keeps working as one.** `shade-workspace` adds `frontend/` as a submodule and lists its packages
      in `pnpm-workspace.yaml`. The site and the plugins keep using the kit's source through the workspace, and one
      `pnpm dev` still runs everything. A change that touches both repositories lands as a pull request in each,
      merged together, then the pointers move. This is the same rule the plugins follow today.
   8. **Releases.** `pnpm release:packages` is split. `shade` publishes core, the plugin SDK and `svg`, and builds the
      image. `shade-frontend` publishes the kit. A kit release needs no SHADE release, and a SHADE release needs no kit
      release unless its API changed in a way the kit uses.
   9. **When.** Before the first publish and before going public (24 November 2026), as above. `shade-frontend` then goes public with the
      others under Apache-2.0 (point 3).
   10. **Docs.** The developer pages for frontends name the new repository. The contributing page gets a "which
       repository" table: API, admin, core, SDK → `shade`; renderers, adapters, editor engine → `shade-frontend`;
       plugins → their own repositories; the site → `shade-site`.
   11. **Public surface.** Every entry of a kit package is a named list, never `export *`; what only tests use sits in
       the package's `/testing` entry, and the full sets its own tests need stay internal. A name is exported only when
       something outside the package imports it through that entry (an adapter, the site, a plugin through the
       website SDK, the other kit packages) or the docs name it.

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
- **Keep the frontend kit in `shade`** (point 5). It is simplest for the maintainers, and changes that span both kinds
  stay in one pull request. But every renderer or adapter contributor pays for the API's setup, and the image build
  pays for packages it does not use. Once the packages are on npm, the reason to keep them together is gone.
- **Split the plugin SDK out** (point 5). Plugin authors would find it more easily. But it re-exports core's services,
  shares core's version and is tested against core's contract. Nearly every change to core's plugin surface would
  become two pull requests. Publishing it on npm, with `shade-plugin init`, gives authors what they need.
- **Split the admin app out** (point 5). The admin is a thin shell. Its screens live in each feature's `admin/` folder,
  next to the feature's server code ([0004](0004-the-code-and-the-api.md) point 20). A separate admin repository would
  undo that.
- **Give each kit package its own repository** (point 5). `render`, `tree`, `expressions` and `styles` change together.
  Many small repositories would turn most changes into several pull requests.
- **Move `svg` into the kit as well** (point 5). It would put the kit's code in the image through core. Keeping it in
  `shade` keeps the rule simple: what the image needs lives in `shade`.
- **Publish by hand first, then split the kit, then go public** (points 1 and 5; the order until 24 November 2026).
  The kit's repository could then have installed from npm from its first day. But a hand publish carries no provenance
  and needs a maintainer's npm token outside CI, and CI is only free once the repositories are public; so the kit moved
  first and installs from the workspace until core is on npm.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code) or something broken | Each package staged with only the files its entry points reach; the tarball checked | `test/scripts/release-packages.test.ts`: "takes exactly the files its entry points reach, with the files they read beside them", "refuses a package that is not public, a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package", "stages SHADE's own SDK without core's files, depending on @shadestack/core at SHADE's version exactly" |
| The SDK shipping a copy of core's files, or depending on another core version | The SDK imports core through `@shadestack/core` at SHADE's exact version; the tarball is checked | `test/scripts/release-packages.test.ts`: "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give" |
| Publishing by mistake, to a registry over plain http, or with a token in a repository | Only the script publishes, only with `--publish`, only over https (npm's registry unless another is given); tokens from the runner's npm configuration | `test/scripts/release-packages.test.ts`: "publishes only to an https registry, npm’s public one unless another is given", "is a dry run unless told to publish" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | RG Digital owns the `@shadestack` scope on npm; `init` depends on the SDK from npm in SHADE's range, with no `.npmrc` pointing elsewhere | `shade/plugin-sdk/test/tools/template.test.ts`: "depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0020)"; owning the scope is an npm account setting, not a test |
| A package that only runs through a bundler (TypeScript source, which Node refuses under `node_modules`), or whose types name a package it doesn't depend on | Each package built to JavaScript and declarations; every entry imported and every bin run on plain Node from the packed tarballs; a declaration error stops the release | `test/scripts/release-packages.test.ts`: "publishes built JavaScript with its declarations, never TypeScript source (decision 0020)", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" (the dry run builds and loads every package) |
| A package carrying the wrong licence, or without its LICENSE and NOTICE | Every `license` field Apache-2.0, the root's LICENSE the Apache License and its NOTICE SHADE's, no package with a licence file of its own; checked again in the packed tarballs | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file", "holds for SHADE's own packages", "refuses a tarball without LICENSE and NOTICE, with another licence, or with TypeScript source"; SHADE's own tarballs by `pnpm release:packages --dry-run` |
| A fork hiding where it comes from | The About screen shows the `NOTICE` read from the build, which a fork must keep | `apps/api/test/http/controllers/about.test.ts`: "reads the build's NOTICE and third-party list beside the server, whichever folder below it runs" |
| A secret in a public repository's history | The whole history scanned before going public; gitleaks on every change | gitleaks (`pnpm security:scan secrets`); `test/scripts/ci-security.test.ts`: "keeps no token in the checkout it mounts into gitleaks' container" |
| A release with an unreviewed Better Auth advisory | The advisory check before each release; the pinned version must be the reviewed one | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each"; `shade/test/features/team/server/auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against" |
| Using the package registry to get code onto an instance | An instance never installs from npm: it runs only trusted plugins (signed by a key it trusts, or approved) | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares" ([0007](0007-trusted-and-untrusted-plugins.md)) |
| A tampered image pulled by an instance | Images built once by CI from a tag and pulled by version | To be built: the GHCR release job (and signing images, if wanted) |
| A security fix visible in public code before clients have it | Fixes reach clients in waves quickly ([0002](0002-an-instance-anywhere-docker-runs.md)) | Process, not code |
| Client names, addresses or internal servers in public docs or records | Internal pages live in a private repository of their own | Review of each docs PR; not a test |
| A compromised kit release reaches every instance through the image (point 5) | The image never installs a package of the kit (point 5.2) | `test/checks/image-packages.test.ts` (point 5.6) |
| A compromised kit release reaches instances through the website plugin's next package, which bundles six kit packages and runs trusted in the API's process (point 5) | The plugin pins exact kit versions in its lockfile and moves them only in a reviewed pull request; the dependency audit covers the plugin; its package records every bundled package as `name@version`, so a signed release says what it carries | The bundled-package list in the server package is built (`shade/plugin-sdk/tools/package.ts`, `bundled`); to be built: the exact pins and the plugin's audit |
| History moved to the new repository carries a secret into the open (point 5) | History is scanned before the move and before going public | `pnpm security:scan secrets` (gitleaks) run on the copy before its first push (24 November 2026), and again before going public |
| A kit release breaks against an older or newer SHADE (point 5) | The kit names a SHADE range and reads only `/api/v1/*` | Browser tests in the workspace, against the SHADE pinned there (point 5.6): built for the site; the range's older releases are covered by `/api/v1/*` staying stable, not by a test |
| An unpublished SHADE change is used by the kit before it is released (point 5) | The kit depends on published `@shadestack/core` only; the workspace link is for development | To be built: the kit's CI installs from npm, not the workspace |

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
- `shade/test/features/team/server/auth.test.ts` reads the record that names Better Auth's parts and reviewed version;
  that is [0006](0006-accounts-roles-and-permissions.md).
- (point 5) Renderer, adapter and editor-engine contributors clone a smaller repository and run its tests without
  Docker. The image build no longer installs the eleven kit packages or their dependencies (framework peers, Prism,
  Lucide).
- (point 5) Until `@shadestack/core` is on npm, `shade-frontend` has no lockfile and no CI of its own: it is installed and
  checked only inside the workspace.
- (point 5) Changes that span the API and a renderer (for example a new read model and its rendering) take two pull
  requests. The workspace and the paired-PR rule keep that workable, as with the plugins.
- (point 5) SHADE's version and the kit's version drift apart. The changelogs carry the ranges. The pull request that
  moves the kit amends [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (which packages share SHADE's
  version) and [0017](0017-frontends-and-the-rendering-core.md) (where the frontend packages live).
- (point 5) The client still pulls in all of core as a dependency until point 5.5's later step.
- (point 5) One more repository to release, audit and keep public.

## Revisit when
- SHADE gets its own legal entity: the copyright holder and the `NOTICE` change.
- The workspace or the brand repository should go public.
- SHADE reaches 1.0: the SDK's major-version rule binds every removal.
- Paired PRs are often merged apart, leaving the docs behind the code; or plugins' developer pages should move into
  their own repositories.
- The domain or scope must change again (a trademark conflict): the same mechanical rename while nothing is published;
  after that, with deprecated aliases.
- (point 5) Changes that span `shade` and `shade-frontend` become the common case, not the exception.
- (point 5) The client's dependency on all of core causes trouble for frontends (install size, server code in a
  browser bundle), which would bring point 5.5's later step forward.
- (point 5) A second image needs part of the kit.

## History
- 20 October 2026: written from the old records listed under Status.
- 21 October 2026: names revised (point 4).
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
- 8 November 2026: `shade-host` is renamed `shade-services` ([0002](0002-an-instance-anywhere-docker-runs.md) point
  14).
- 10 November 2026: packages go to npm built (JavaScript and declarations), not as TypeScript source, and every release
  run loads them on plain Node (point 1).
- 11 November 2026: the frontend kit in its own repository accepted, to be built after the first publish (point 5; was
  0039).
- 13 November 2026: 0039 folded in (point 5); statuses and paths checked against the code: `shade-plugin init` depends
  on the SDK from npm, the About screen's and Better Auth's tests moved.
- 16 November 2026: `shade-services` is renamed `shade-programs` ([0002](0002-an-instance-anywhere-docker-runs.md) point
  14).
- 19 November 2026: positioning ([0057](0057-an-open-project-for-the-business.md)): point 3: every official plugin public and free (none private as signed packages), hosting SHADE for others allowed, the name and logo made by RG Digital with no trademark claim and one request in `TRADEMARKS.md`; the Context drops RG Digital's earnings; `shade-desk` joins the public list.
- 24 November 2026: the release job and the image push written (`release.yml`), CI split into `ci.yml`, `full.yml` and
  `release.yml` with rules `pnpm ci:check` holds every repository to (point 1); switched on when the repositories are
  public.
- 24 November 2026: the image build (`apps/api/Dockerfile`) copies and installs only the five packages it needs (the API, the admin, core with the plugin SDK, `packages/svg`); `test/scripts/dockerfile.test.ts` fails if it copies more (Context).
- 24 November 2026: the frontend kit moved to `shade-frontend` (point 5), with `cloudflare` and the starters, before
  the first publish. The release order is now: the repositories go public, then CI, then npm with provenance from
  GitHub Actions, with no publishing by hand (point 1); it replaces "publish, then split, then public". The kit's
  version line starts at 0.1.0, `SHADE_VERSION` covers core, the plugin SDK and `svg`, and the plugin SDK's site entry
  no longer gives `Image`.
- 24 November 2026: positioning update ([0057](0057-an-open-project-for-the-business.md) points 2.5 and 6): `TRADEMARKS.md` is renamed `BRAND.md` (point 3); the full name is spelled out on the "Our approach" page only (point 4).
- 25 November 2026: point 5.11 written: the kit's entries are named lists with `/testing` entries (inventory refactor, step 4, batches F1 to F7).
