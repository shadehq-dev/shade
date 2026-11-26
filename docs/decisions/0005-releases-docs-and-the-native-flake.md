# 0005 — Releases, docs and the native flake

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except the release job on GitHub Actions (publishing to npm with provenance and pushing the image to GitHub's container registry, and signing images if wanted; point 1), which comes after the repositories are public and CI runs; nothing is published by hand. Native on NixOS (points 3 to 10) is built (`flake.nix`, `nix/`) and experimental in 0.1; its VM test (point 8) passes, run by hand under QEMU's software emulation until CI runs it; the image stays the reference way to run SHADE. Changes: [history](history/0005.md).

## Context
Every client runs the same SHADE image ([0004](0004-an-instance.md)); plugins are installed
packages built against a published SDK ([0011](0011-trusted-and-untrusted-plugins.md),
[0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); frontends use SHADE's packages per framework
([0016](0016-frontends-and-the-rendering-core.md)). So SHADE needs a place to publish packages and images, a pipeline to
build them, a licence that lets clients and their developers run and change it, and names.

The repositories were private; GitHub Actions' free minutes for private repositories ran out in October 2026. Old 0046
proposed RG Digital's own server for releases: Verdaccio for packages, Docker's `registry` for images and a self-hosted
runner, all as Coolify services. Old 0073 then chose public repositories, with which npm, GitHub's container registry
and GitHub's runners are free, so releases need no server of RG Digital's.

SHADE is free: Apache-2.0, no licence fee or key, and no paywalled features, ever. Anyone may host and run it,
commercially too ([0001](0001-what-shade-is.md)).

What changed against the old records:
- Old 0046 is replaced (it was never accepted): no RG Digital registry, image registry or runner server.
- Old 0001 point 16 published to "RG Digital's registry" with `access: 'restricted'`: packages go to the public npm
  registry under the `@shadestack` scope, which RG Digital owns, with `access: 'public'`. The script's registry option
  stays, with npm's public registry as its default.
- Old 0023 (everything FSL) and old 0073 (core under the BSL with an AGPL-3.0 future, the SDK and the framework
  packages under the FSL) are replaced: all of SHADE's code is Apache-2.0 (0001 point 26). Old 0073's "public now" was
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

The frontend kit (0016 point 12). The `shade` repository holds two kinds of code. The first is what the image is built from:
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

An instance is SHADE's one image, Postgres and Redis (0004 point 1). NixOS runs that image
today: `deploy/compose.yml` under Docker, or the same three containers declared with `virtualisation.oci-containers`.
Neither is native: the instance is a black box to the system's configuration, its files live in a Docker volume, and
an operator who runs everything else from one NixOS configuration has to run SHADE apart.

Reasons to do more than that:
- **The Dutch government is moving to NixOS on its workplaces.** DAWO (Digitaal Autonome Werkomgeving Overheid) is a
  government work environment built on NixOS, mandated by the ICBR in July 2026, carried out by SSC-ICT, DICTU and
  DUO-ICT with the Ministry of the Interior (BZK), with pilots at eight municipalities through VNG and a first stable
  release planned for 2027 (It's FOSS and Tweakers, September 2026). DAWO is a desktop programme, not a hosting
  standard: municipal hosting follows Haven (Kubernetes), which the image already covers. But the government's IT
  teams are building Nix knowledge, and their code is on `code.overheid.nl` and Codeberg.
- **Nix fits how SHADE is run.** One instance is one exact set of versions (0004 point 5), every client runs the same
  release, and handover needs anyone to rebuild exactly what runs. A Nix build is a function of its inputs, and a
  NixOS system is one declared configuration with generations to switch between.
- Nix started at Utrecht University (Eelco Dolstra, 2006), which suits SHADE's Dutch and European market (0017).

What the image assumes today (read in the code on 15 November 2026): one writable folder, `/app/data` (uploads,
plugin packages, backups); port 4000; `node server.mjs` as `USER node`; the Postgres client of the server's major
version (18) for backups and restore (`bootstrap/backups.ts`, `console/restore.ts`); `sharp` and `workerd` as native
npm packages beside the bundle, `workerd` started by `require('workerd')` and `spawn` (`sandbox/host.ts`), on glibc
(the reason the image is Debian, not Alpine). Everything else comes from the environment (`apps/api/src/config.ts`).

## Decision
1. **Releases** (replacing old 0046):
   - **Packages to npm under `@shadestack`** (owned): from `shade`, the plugin SDK, `@shadestack/core` and
     `@shadestack/svg`, every package whose `package.json` has `publishConfig`; they carry SHADE's version and move
     with it. The frontend kit (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, `cloudflare`, `render`,
     `tree`, `expressions`, `styles`, `interactions`, `a11y`) is published from its own repository, `shade-frontend`,
     on a version line of its own (0016 point 12); the framework adapters (`next`, `nuxt`, `sveltekit`) have lines of
     their own inside it and are released alone ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 7).
   - **`pnpm release:packages`** (`scripts/release-packages.mjs`, old 0057 point 5) stages each package as its folder
     with exactly the files its entry points reach, its dependencies at their versions (`workspace:` becomes that
     package's version), packs it with pnpm and checks the tarball: the repository's version (SHADE's in `shade`, the kit's in
     `shade-frontend`, where an adapter has its own, with a range of kit versions that holds the kit's and a changelog
     section for it), no `workspace:` left, every relative import
     inside the package, every other import declared, the licence (0001 point 26). The SDK depends on `@shadestack/core` at
     SHADE's exact version and imports core through it (`@shadestack/core/internal/<path>`, which core has only as
     published), never carrying core's files. Every package is `publishConfig.access: 'public'` (the script refuses
     another): frontends and plugins install them from npm, and each one's `@shadestack` dependencies must be
     installable too. The registry is npm's public one unless `--registry` names another (https only); the token comes
     from the release runner's npm configuration, never the repository. It is a dry run unless given `--publish`, which
     publishes the repository's packages; in `shade-frontend`, `--publish --adapter <name>` publishes only that
     adapter. Each of the two repositories has its own copy of the script (0016 point 12.8). The packages stay `private`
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
     [0004](0004-an-instance.md).
   - **CI and builds on GitHub's runners**, free for public repositories, in every repository's `.github/workflows`
     (`pnpm ci:check` in the workspace fails on any workflow that breaks these rules): `ci.yml` runs on pull requests
     (drafts skipped) and pushes to `main` and only runs lint, the typecheck, the security checks of
     [0018](0018-errors-alerts-and-security-testing.md) and the tests of only the packages a change touches and those
     that depend on them (`pnpm test:affected`: each package's own `test` script under pnpm's filter `...[origin/main]`,
     no other tool; a change at the root runs everything); `full.yml` runs weekly, by hand and before a release: the
     browser tests by area side by side, the image scan and Better Auth's advisories (the framework matrix,
     [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 7, and the starters are `shade-frontend`'s, point
     5.6); `release.yml` runs on a version tag (`v1.4.0`): the full run, then the packages and the image. Every
     workflow has `paths` filters, a `concurrency` group that cancels a superseded run (a release never cancels), a
     `timeout-minutes` on every job, Ubuntu runners (the desktop app's installers aside) and a pnpm store cache;
     Dependabot is weekly and grouped. Until the repositories are public, CI is off (each job checks
     `!github.event.repository.private`): the full suite and Playwright run locally before merging.
   - **Release gates:** before each release, Better Auth's advisories are checked against the pinned version
     (`pnpm advisories:better-auth`, reading the repository's list and the GitHub Advisory Database; an advisory that
     names no package counts as covering `better-auth`), recorded in the release notes with the date, the version and
     why each advisory does or doesn't touch SHADE; one that touches SHADE's parts holds the release
     ([0010](0010-permissions.md)). The other gates are in
     [0018](0018-errors-alerts-and-security-testing.md).
   - **The advisory list ships with each release**: the list of known vulnerable packages that the admin approval's
     vulnerability check reads ([0011](0011-trusted-and-untrusted-plugins.md)) is part of the release, so approving a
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
3. **A second way to run one SHADE release.** An instance is one SHADE release plus Postgres plus Redis: from the image
   wherever the image runs, or natively on NixOS from the flake. Both run the same code at the same version: the same
   API bundle, admin files, migrations and console commands, the same container roles (here: systemd services), the
   same environment variables. One instance per client, never a shared database or process, as in 0004 point 1.
4. **The flake lives in `shade`.** A `flake.nix` at the repository's root, released with every version
   (`github:shadehq-dev/shade/v0.1.0`), gives:
   - `packages.<system>.shade` for `x86_64-linux` and `aarch64-linux`;
   - `nixosModules.shade`, the module of point 6;
   - `checks.<system>.nixos`, the VM test of point 8.

   Not in nixpkgs for now (point 11).
5. **The package is built from the same workspace as the image.**
   - The pnpm dependencies are one fixed-output download pinned by its hash (`pnpm.fetchDeps`); the build itself has
     no network. The hash changes with `pnpm-lock.yaml`, and the release script refuses a stale one.
   - Node is nixpkgs' Node of the image's major version (26).
   - `workerd` is the npm binary of exactly the version SHADE pins, patched to the Nix store's glibc
     (`autoPatchelfHook`), so the sandbox for untrusted plugins (0011) runs the same version as in the image. `sharp`
     is handled the same way.
   - The Postgres client is nixpkgs' `postgresql_18` (the server's major version, as the image's build argument).
   - The output holds `server.mjs`, `console/`, `admin/` and the two native packages, as `/app` does in the image
     (without `console/install`, which sets up Docker Compose); `SHADE_WORKERD_PATH` names the patched `workerd`.
   - The admin's typefaces, Geist and Geist Mono, which the image's build downloads, come from nixpkgs' `geist-font`.
6. **The module: `services.shade.instances.<name>`.** Several instances may share one NixOS host, as several share a
   server today (0004 point 15), each with:
   - `roles`: `admin`, `public` and `worker` as systemd services (`shade-<name>-admin`…), or `[ "all" ]` for the small
     profile (0004 point 3); `admin` alone migrates, as `MIGRATE_ON_START` does;
   - its own system user, its own state folder `/var/lib/shade/<name>` in place of `/app/data`, its own Postgres
     database (`services.postgresql`) and its own Redis server (`services.redis.servers.<name>`, Valkey as package);
   - `apiUrl`, `adminUrl` and `settings` (any further environment variable, as in `config.ts`);
   - `environmentFile` for secrets (`APP_SECRET`, which seals the vault and signs Better Auth's sessions, and the
     backup and provider secrets), and the Redis password in a file of its own (`redis.passwordFile`, which the Redis
     server reads too); the database needs none, reached over the local socket as the instance's own system user. Both
     read at start, never written into the Nix store, which every user of the host can read;
   - an optional proxy (`proxy = "caddy"`) with the template's routing (`/api/v1/account` to `public`, the rest to
     `admin`, as `deploy/compose.yml` says); without it the operator routes the ports themselves;
   - systemd hardening on every service: `ProtectSystem=strict` with only the state folder writable, `PrivateTmp`,
     `NoNewPrivileges`, no capabilities, memory limits from the small-server budget (0004 point 10); never
     `MemoryDenyWriteExecute`, which V8 (Node and `workerd`) cannot run under;
   - readiness and graceful shutdown as in 0004 point 13: `/health` answers the same, `SIGTERM` drains the same.
7. **Upgrades and rolling back.** A NixOS generation rolls the code back, never the data. SHADE already allows one step:
   releases only add tables and columns and remove them a release later, so the previous release runs on the new
   database (0004 point 6). Before the module's `admin` service migrates, the backup through the upgrade port is taken
   ([batch B1](0002-what-belongs-in-core.md)), so a rollback further than one release is a restore. The upgrade plan
   of batch B2 tells the operator, before switching, which migrations will run.
8. **Experimental in 0.1**, as the parts marked by batch Q4: documented and tested, but it may change in a minor
   version. Its test is a NixOS VM test: boot one instance with all three roles, wait for `/health`, create an admin
   and a token with the console, write and publish an entry, read it through the content API on `public`, and run an
   untrusted fixture plugin in the sandbox. The release script builds the package and runs the test where Nix is
   available (Linux or WSL2) and says when it skipped it; it is not a release gate while experimental.
9. **Nothing in core knows about Nix.** The module sets environment variables, paths and units; no code, setting or
   check in core names NixOS, as no code names Coolify (0004 point 2). The docs get one page next to "Own server".
10. **Plugins are unchanged.** Signed server packages and sandbox packages install on a native instance as on the
   image; plugin files and kv stay where they are today (the state folder and Postgres).
11. **Later, not now:** a package in nixpkgs (once the flake has been used in production), and building the image itself
   with Nix (`dockerTools`) so both come from one build (see Revisit when).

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
- **Keep the frontend kit in `shade`** (0016 point 12). It is simplest for the maintainers, and changes that span both kinds
  stay in one pull request. But every renderer or adapter contributor pays for the API's setup, and the image build
  pays for packages it does not use. Once the packages are on npm, the reason to keep them together is gone.
- **Split the plugin SDK out** (0016 point 12). Plugin authors would find it more easily. But it re-exports core's services,
  shares core's version and is tested against core's contract. Nearly every change to core's plugin surface would
  become two pull requests. Publishing it on npm, with `shade-plugin init`, gives authors what they need.
- **Split the admin app out** (0016 point 12). The admin is a thin shell. Its screens live in each feature's `admin/` folder,
  next to the feature's server code ([0003](0003-the-code-and-the-api.md) point 20). A separate admin repository would
  undo that.
- **Give each kit package its own repository** (0016 point 12). `render`, `tree`, `expressions` and `styles` change together.
  Many small repositories would turn most changes into several pull requests.
- **Move `svg` into the kit as well** (0016 point 12). It would put the kit's code in the image through core. Keeping it in
  `shade` keeps the rule simple: what the image needs lives in `shade`.
- **Publish by hand first, then split the kit, then go public** (point 1 and [0016](0016-frontends-and-the-rendering-core.md) point 12; the order until 24 November 2026).
  The kit's repository could then have installed from npm from its first day. But a hand publish carries no provenance
  and needs a maintainer's npm token outside CI, and CI is only free once the repositories are public; so the kit moved
  first and installs from the workspace until core is on npm.

- **Only the image on NixOS** (compose or `oci-containers`): works today, but the instance stays outside the system's
  configuration, its files in a Docker volume and its secrets in a compose file; it is not what a Nix team expects.
- **A repository of its own (`shade-nix`)**: a second release line that would drift from SHADE's versions and its
  lockfile.
- **nixpkgs' `workerd`**: its version follows nixpkgs, not SHADE's pin, so the sandbox would differ from the image's.
- **No sandbox on native instances**: two feature sets for one release, and untrusted plugins would need the image.
- **Fully supported from 0.1**: a release would wait on a second install path before anyone runs it; experimental
  first, as for the other new parts.
- **Building the image with Nix now**: it would replace the reference image's build at the same time as adding the
  native path; one change at a time.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code) or something broken | Each package staged with only the files its entry points reach; the tarball checked | `test/scripts/release-packages.test.ts`: "takes exactly the files its entry points reach, with the files they read beside them", "refuses a package that is not public, a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package", "stages SHADE's own SDK without core's files, depending on @shadestack/core at SHADE's version exactly" |
| The SDK shipping a copy of core's files, or depending on another core version | The SDK imports core through `@shadestack/core` at SHADE's exact version; the tarball is checked | `test/scripts/release-packages.test.ts`: "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give" |
| Publishing by mistake, to a registry over plain http, or with a token in a repository | Only the script publishes, only with `--publish`, only over https (npm's registry unless another is given); tokens from the runner's npm configuration | `test/scripts/release-packages.test.ts`: "publishes only to an https registry, npm’s public one unless another is given", "is a dry run unless told to publish" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | RG Digital owns the `@shadestack` scope on npm; `init` depends on the SDK from npm in SHADE's range, with no `.npmrc` pointing elsewhere | `shade/plugin-sdk/test/tools/template.test.ts`: "depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0016)"; owning the scope is an npm account setting, not a test |
| A package that only runs through a bundler (TypeScript source, which Node refuses under `node_modules`), or whose types name a package it doesn't depend on | Each package built to JavaScript and declarations; every entry imported and every bin run on plain Node from the packed tarballs; a declaration error stops the release | `test/scripts/release-packages.test.ts`: "publishes built JavaScript with its declarations, never TypeScript source (decision 0016)", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" (the dry run builds and loads every package) |
| A package carrying the wrong licence, or without its LICENSE and NOTICE | Every `license` field Apache-2.0, the root's LICENSE the Apache License and its NOTICE SHADE's, no package with a licence file of its own; checked again in the packed tarballs | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file", "holds for SHADE's own packages", "refuses a tarball without LICENSE and NOTICE, with another licence, or with TypeScript source"; SHADE's own tarballs by `pnpm release:packages --dry-run` |
| A fork hiding where it comes from | The About screen shows the `NOTICE` read from the build, which a fork must keep | `apps/api/test/http/controllers/about.test.ts`: "reads the build's NOTICE and third-party list beside the server, whichever folder below it runs" |
| A secret in a public repository's history | The whole history scanned before going public; gitleaks on every change | gitleaks (`pnpm security:scan secrets`); `test/scripts/ci-security.test.ts`: "keeps no token in the checkout it mounts into gitleaks' container" |
| A release with an unreviewed Better Auth advisory | The advisory check before each release; the pinned version must be the reviewed one | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each"; `shade/test/features/team/server/auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against" |
| Using the package registry to get code onto an instance | An instance never installs from npm: it runs only trusted plugins (signed by a key it trusts, or approved) | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares" ([0011](0011-trusted-and-untrusted-plugins.md)) |
| A tampered image pulled by an instance | Images built once by CI from a tag and pulled by version | To be built: the GHCR release job (and signing images, if wanted) |
| A security fix visible in public code before clients have it | Fixes reach clients in waves quickly ([0004](0004-an-instance.md)) | Process, not code |
| Client names, addresses or internal servers in public docs or records | Internal pages live in a private repository of their own | Review of each docs PR; not a test |
| A compromised kit release reaches every instance through the image (0016 point 12) | The image never installs a package of the kit (0016 point 12.2) | `test/checks/image-packages.test.ts` (0016 point 12.6) |
| A compromised kit release reaches instances through the website plugin's next package, which bundles six kit packages and runs trusted in the API's process (0016 point 12) | The plugin pins exact kit versions in its lockfile and moves them only in a reviewed pull request; the dependency audit covers the plugin; its package records every bundled package as `name@version`, so a signed release says what it carries | The bundled-package list in the server package is built (`shade/plugin-sdk/tools/package.ts`, `bundled`); to be built: the exact pins and the plugin's audit |
| History moved to the new repository carries a secret into the open (0016 point 12) | History is scanned before the move and before going public | `pnpm security:scan secrets` (gitleaks) run on the copy before its first push (24 November 2026), and again before going public |
| A kit release breaks against an older or newer SHADE (0016 point 12) | The kit names a SHADE range and reads only `/api/v1/*` | Browser tests in the workspace, against the SHADE pinned there (0016 point 12.6): built for the site; the range's older releases are covered by `/api/v1/*` staying stable, not by a test |
| An unpublished SHADE change is used by the kit before it is released (0016 point 12) | The kit depends on published `@shadestack/core` only; the workspace link is for development | To be built: the kit's CI installs from npm, not the workspace |

| Threat | Defence | Proven by |
| --- | --- | --- |
| Secrets end up in the world-readable Nix store | Secrets only through `environmentFile` and `redis.passwordFile`, named by a path outside the store; `settings` refuses a secret's name | `nix/module-check.nix` (`checks.<system>.module`): "refuses APP_SECRET in settings", "refuses a secret file in the Nix store" and the other cases; the VM test: no secret in the units |
| The patched `workerd` behaves unlike the image's | The same pinned version; the VM test runs an untrusted plugin | `nix/test.nix` (`checks.<system>.nixos`): "an untrusted plugin runs in the sandbox"; the package's install check starts it; `apps/api/test/sandbox/host.test.ts`: "starts workerd from the path it is given…" |
| A service gets more rights than it needs | One system user per instance, systemd hardening, only the state folder writable | `nix/test.nix`: "each service runs as the instance's user, hardened, and no secret is in its unit" |
| A stale dependency hash ships old packages | The fixed-output download is pinned by its hash, so a changed `pnpm-lock.yaml` fails the build until the hash is updated; the release script builds it where Nix is | `pnpm release:gates`, gate `nix` (`nix flake check`; advisory while experimental): `test/scripts/release-gates.test.ts`, "runs nix flake check where Nix is, and says it skipped it where Nix is not" |
| A rollback runs old code on a migrated database | Removals come a release later (0004 point 6); a backup before every migration (B1) | `pnpm migrations:check` today; (to be built) a rollback step in the VM test |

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
  that is [0010](0010-permissions.md).
- (0016 point 12) Renderer, adapter and editor-engine contributors clone a smaller repository and run its tests without
  Docker. The image build no longer installs the eleven kit packages or their dependencies (framework peers, Prism,
  Lucide).
- (0016 point 12) Until `@shadestack/core` is on npm, `shade-frontend` has no lockfile and no CI of its own: it is installed and
  checked only inside the workspace.
- (0016 point 12) Changes that span the API and a renderer (for example a new read model and its rendering) take two pull
  requests. The workspace and the paired-PR rule keep that workable, as with the plugins.
- (0016 point 12) SHADE's version and the kit's version drift apart. The changelogs carry the ranges. The pull request that
  moves the kit amends [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) (which packages share SHADE's
  version) and [0016](0016-frontends-and-the-rendering-core.md) (where the frontend packages live).
- (0016 point 12) The client still pulls in all of core as a dependency until 0016 point 12.5's later step.
- (0016 point 12) One more repository to release, audit and keep public.

- An operator on NixOS declares SHADE like any other service, with its database, Redis, proxy and secrets.
- A release also builds the flake; a change to `pnpm-lock.yaml` also updates the dependency hash.
- Checking the native path needs Linux: WSL2 with Nix on a Windows machine, while CI is off (roadmap: CI back on).
- One more docs page, marked experimental, and a line on the roadmap.

## Revisit when
- SHADE gets its own legal entity: the copyright holder and the `NOTICE` change.
- The workspace or the brand repository should go public.
- SHADE reaches 1.0: the SDK's major-version rule binds every removal.
- Paired PRs are often merged apart, leaving the docs behind the code; or plugins' developer pages should move into
  their own repositories.
- The domain or scope must change again (a trademark conflict): the same mechanical rename while nothing is published;
  after that, with deprecated aliases.
- (0016 point 12) Changes that span `shade` and `shade-frontend` become the common case, not the exception.
- (0016 point 12) The client's dependency on all of core causes trouble for frontends (install size, server code in a
  browser bundle), which would bring 0016 point 12.5's later step forward.
- (0016 point 12) A second image needs part of the kit.

- A client runs a native instance in production: make it fully supported and a release gate.
- The flake has been stable for a few releases: submit the package and the module to nixpkgs.
- Two builds (the Dockerfile and the flake) cost more than one: build the image from the flake with `dockerTools`.
