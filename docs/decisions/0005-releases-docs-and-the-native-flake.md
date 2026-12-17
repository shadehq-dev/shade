# 0005 — Releases, docs and the native flake

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except the release job on GitHub Actions (publishing to npm with provenance and pushing the image to GitHub's container registry, and signing images if wanted; point 1), which comes after the repositories are public and CI runs; nothing is published by hand. Native on NixOS (points 3 to 10) is built and experimental in 0.1; its VM test (point 8) passes, run by hand under QEMU's software emulation until CI runs it; the image stays the reference way to run SHADE. How it is built: `README.md` ("Releasing" and "Running natively on NixOS"), `shade/modules/packages/packages/README.md` (the release script, `shade-plugin init`, `SHADE_WORKERD_PATH`) and `shade/modules/team/team/README.md` (Better Auth's advisories). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): point 1; the body changes with the batch that builds each. Changes: [history](history/0005.md).

## Context
Every client runs the same SHADE image ([0004](0004-an-instance.md)); plugins are installed packages built against a
published SDK ([0011](0011-trusted-and-untrusted-plugins.md), [0012](0012-the-plugin-sdk-and-how-plugins-connect.md));
frontends use SHADE's packages per framework ([0016](0016-frontends-and-the-rendering-core.md)). So SHADE needs a place
to publish packages and images, a pipeline to build them, a licence that lets clients and their developers run and
change it, and names. The repositories were private, and GitHub Actions' free minutes for private repositories ran out
in October 2026. Old 0046 proposed RG Digital's own server for releases; old 0073 chose public repositories instead,
with which npm, GitHub's container registry and GitHub's runners are free. SHADE is free: Apache-2.0, no licence fee or
key, and no paywalled features, ever; anyone may host and run it, commercially too ([0001](0001-what-shade-is.md)).

What changed against the old records: old 0046 is replaced (never accepted): no RG Digital registry, image registry or
runner server. Old 0057 point 5's "RG Digital's registry" with `access: 'restricted'` became the public npm registry
under the `@shadestack` scope, which RG Digital owns, with `access: 'public'`; the script's registry option stays, npm's
public registry its default. Old 0023 (everything FSL) and old 0073 (BSL core with an AGPL-3.0 future, FSL SDK) are
replaced: all of SHADE's code is Apache-2.0 (0001 point 26); old 0073's "public now" became "public at the first
stable release" the same day. Old 0024's scope `@shadecms` (core `@shadecms/shade`) and organisation `shadecms` were
replaced by old 0074; its consequence about Coolify variables is history, as SHADE is host-neutral. Old 0045's docs
address is now `docs.shadehq.dev` (old 0074). Old 0023 point 6's "their server and Coolify app" is now their server,
however it runs Docker. **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`):
`SHADE_API_URL` and `SHADE_ADMIN_URL` (was `PUBLIC_URL`); **team** (was editors) and **accounts** (was visitors with an
account), so the `shade_account.*` cookies are the accounts'; trusted and untrusted plugins, **server packages** and
**sandbox packages**; **deploy** means only shipping a new SHADE image.

The frontend kit (0016 point 12). `shade` held two kinds of code: what the image is built from (the API, the admin,
core, the plugin SDK and `@shadestack/svg`) and what frontends and the website plugin are built from (eleven kit
packages, none in the image, none imported by core since 7 November 2026, a lint rule keeping it so). Sharing one
repository made every renderer or adapter contributor meet Postgres, Redis and Docker, and the image build install
every package though it needs five. Some coupling stays: the client re-exports core's read client and imports its
shapes, `astro` imports core, and the site's and renderers' browser tests run against SHADE's test instance. Until
SHADE's packages are on npm, a repository outside `shade` can only build from the workspace.

NixOS can run the image today (Docker compose, or `virtualisation.oci-containers`), but neither is native: the
instance is a black box to the system's configuration, its files live in a Docker volume, and an operator who runs
everything else from one NixOS configuration has to run SHADE apart. Reasons to do more:
- **The Dutch government is moving to NixOS on its workplaces.** DAWO (Digitaal Autonome Werkomgeving Overheid), a
  government work environment on NixOS, mandated by the ICBR in July 2026, carried out by SSC-ICT, DICTU and DUO-ICT
  with the Ministry of the Interior (BZK), with pilots at eight municipalities through VNG and a first stable release
  planned for 2027 (It's FOSS and Tweakers, September 2026). It is a desktop programme, not a hosting standard:
  municipal hosting follows Haven (Kubernetes), which the image already covers. But the government's IT teams are
  building Nix knowledge, and their code is on `code.overheid.nl` and Codeberg.
- **Nix fits how SHADE is run.** One instance is one exact set of versions (0004 point 5), every client runs the same
  release, and handover needs anyone to rebuild exactly what runs. A Nix build is a function of its inputs, and a
  NixOS system is one declared configuration with generations to switch between.
- Nix started at Utrecht University (Eelco Dolstra, 2006), which suits SHADE's Dutch and European market (0017).

What the image assumes (read in the code on 15 November 2026) is in `README.md`, "Running natively on NixOS".

## What it decides
1. **Releases** (replacing old 0046):
   - **Packages to npm under `@shadestack`** (owned), all public: from `shade`, core, the plugin SDK and `svg`, carrying
     SHADE's version and moving with it; the frontend kit from its own repository, `shade-frontend`, on a version line
     of its own (0016 point 12), the framework adapters on lines of their own inside it, released alone
     ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 7). Frontends and plugins install them from npm, so
     each one's `@shadestack` dependencies must be installable too; the script refuses a package that is not public. `shade-frontend` is one more repository to release, audit and keep public (0016 point 12).
   - **One release script per repository** (0016 point 12.8) stages each package with exactly the files its entry points reach and
     checks the tarball (the version, no `workspace:` left, imports inside the package or declared, the licence, 0001
     point 26). The SDK depends on core at SHADE's exact version and never carries core's files. It is a dry run
     unless told to publish, over https only (npm's public registry by default); the token comes from the runner,
     never the repository. The packages stay `private` in the workspace, so a stray `pnpm publish` refuses them.
   - **Built, not source**: each package goes to npm as JavaScript with its declaration files, no TypeScript left,
     because Node won't strip types under `node_modules`, so a plugin's script, `shade-plugin` or a site on plain Node
     could not use source. Inside the workspace they stay source. Every release run loads every entry and runs every
     bin from the packed tarballs on plain Node, and stops on any that does not load.
   - **`shade-plugin init`** writes a plugin that depends on the SDK from npm in SHADE's range, with no `.npmrc`; a
     plugin developed inside the workspace switches it to the workspace's own.
   - **The release job** (written, switched on when the repositories are public): on a version tag, the full suites,
     then the packages published from GitHub's runners with npm provenance. Nothing is published by hand. The order:
     the repositories go public, then CI runs on them, then the first publish comes from Actions.
   - **The flake is released with every version** (point 4): the release builds the native package and runs its VM
     test (point 8) where Nix is available (Linux or WSL2) and says when it skipped it; not a release gate while the
     native install is experimental.
   - **Images to GitHub Container Registry**, built once per release by the same workflow (scanned and started before
     the push), tagged by version and channel (`stable`, or `next` for a prerelease) (old 0017); instances pull them.
     Signing the images, if wanted, comes later. Waves, pinning and backups before migrations are in
     [0004](0004-an-instance.md).
   - **CI and builds on GitHub's runners**, free for public repositories, kept cheap: pull requests and `main` run
     lint, the typecheck, the security checks of [0018](0018-errors-alerts-and-security-testing.md) and only the
     tests of the packages a change touches and their dependents (a change at the root runs everything); a weekly,
     by-hand and pre-release run takes the browser tests, the image scan and Better Auth's advisories (the framework
     matrix, [0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 7, and the starters are `shade-frontend`'s,
     0016 point 12); a version tag runs the full run, then the packages and the image. Every workflow is filtered by
     paths, cancels a superseded run (a release never cancels) and has a time limit on every job; a check refuses a
     workflow that breaks these rules. Until the repositories are public, CI is off: the full suite and Playwright run locally
     before merging.
   - **Release gates:** before each release, Better Auth's advisories are checked against the pinned version and
     recorded in the release notes with the date, the version and why each does or doesn't touch SHADE; one that
     touches SHADE's parts holds the release ([0010](0010-permissions.md)). The other gates are in
     [0018](0018-errors-alerts-and-security-testing.md).
   - **The advisory list ships with each release**: the list of known vulnerable packages the admin approval's check
     reads ([0011](0011-trusted-and-untrusted-plugins.md)) is part of the release, so approving a server package makes
     no outside call.
   - A client who leaves gets the image version they run and their plugin packages with source
     ([0001](0001-what-shade-is.md) point 7); they never depend on our accounts.
   - **SHADE's site image** (`shade-site`, the runner) is built and released from its own repository, as SHADE's image
     is from `shade` (old 0047).
   - **CI in every repository:** the site, the official plugins, the workspace and the docs check out the SHADE
     workspace with their own commit in it and run its checks plus their own tests (while the submodules are private,
     with a repository secret that may read them). The workspace's lockfile locks the site and the plugins; lockfiles
     of their own come when they depend on published packages (old 0046).
2. **Docs in their own repository, `shade-docs`** (old 0045), published at `docs.shadehq.dev`:
   - the docs site (Docus) and every published page, for core and the official plugins, in `content/` (`1.start` to
     `7.project`, `index.md`); the roadmap and the known issues with them (ticking a roadmap step off is part of that step's docs PR);
   - **the decision records stay in `shade`** (`docs/decisions/`): they explain the code next to them and are read
     before changing it; the dated plans are in the private `shade-workspace`;
   - **docs and code change together through paired PRs**: a change to what users can do opens a PR in `shade-docs`
     with the one in `shade` (or a plugin's repository), each linking the other, merged together; a change to a
     feature's code or tests updates the feature's `README.md` beside the code, in the same PR;
   - one checkout for both: `shade-docs` is the `docs` submodule of `shade-workspace`;
   - code points to a page by repository and path (`shade-docs: content/4.developers/2.collections.md`);
   - a client's own plugins document themselves in the client's repository;
   - a licence page (`content/2.run/4.licence.md`) explains the licence in plain words; a summary, not the licence;
   - `shade` itself has no published docs: its README points to the site and to `shade-docs`;
   - the docs are a static site (`pnpm generate`) on Cloudflare as a Worker's static assets (`wrangler.jsonc`);
     `markdown.ts` drops links to pages that aren't published;
   - what a leaving client gets ([0001](0001-what-shade-is.md) point 7) includes the docs: an export of the site, or
     access to `shade-docs` (public from the first stable release).
3. **A second way to run one SHADE release**: see [0004](0004-an-instance.md) points 1 and 5.
4. **The flake lives in `shade`**, at the repository's root, released with every version
   (`github:shadehq-dev/shade/v0.1.0`): the package for `x86_64-linux` and `aarch64-linux`, the module of point 6 and
   the VM test of point 8. Not in nixpkgs for now (point 11).
5. **The package is built from the same workspace as the image.** The dependencies are one fixed-output download
   pinned by its hash, the build itself has no network, and the release refuses a stale hash. Node, the Postgres client
   (18) and `workerd` match the image's versions: `workerd` (and `sharp`) is the npm binary of exactly SHADE's pin,
   patched to the Nix store's glibc, so the sandbox for untrusted plugins (0011) runs the same version as in the image.
   The output holds what `/app` holds in the image, without the Docker Compose installer.
6. **The module: `services.shade.instances.<name>`.** Several instances may share one NixOS host, as several share a
   server (0004 point 15), each with its container roles as systemd services or one `all` service for the small profile
   (0004 point 3; `admin` alone migrates); its own system user, state folder, Postgres database and Redis server; its
   addresses and settings; secrets only from files read at start, never written into the Nix store, which every user of
   the host can read, and the database reached over the local socket as the instance's own user, with no password (the
   owner and the backup role of [0007](0007-postgres-and-redis.md) point 9 with passwords from files, each only where it
   is used); an
   optional proxy with the template's routing, without which the operator routes the ports themselves; systemd
   hardening on every service, no capabilities, only the state folder writable, memory limits from the small-server budget (0004 point 10), never `MemoryDenyWriteExecute`,
   which V8 cannot run under; readiness and graceful shutdown as in 0004 point 13.
7. **Upgrades and rolling back.** A NixOS generation rolls the code back, never the data. SHADE already allows one step:
   releases only add tables and columns and remove them a release later, so the previous release runs on the new
   database (0004 point 6). Before the module's `admin` service migrates, the backup through the upgrade port is taken
   ([0002](0002-what-belongs-in-core.md)), so a rollback further than one release is a restore. The upgrade plan tells
   the operator, before switching, which migrations will run.
8. **Experimental in 0.1**, as the other parts marked experimental: documented and tested, but it may change in a minor
   version. Its test is a NixOS VM test: boot one instance with all three roles, wait for `/health`, create an admin
   and a token with the console, write and publish an entry, read it through the content API on `public`, and run an
   untrusted fixture plugin in the sandbox. How a release runs it: see point 1.
9. **Nothing in core knows about Nix.** The module sets environment variables, paths and units; no code, setting or
   check in core names NixOS, as no code names Coolify (0004 point 2). The docs get one page next to "Own server".
10. **Plugins are unchanged.** Signed server packages and sandbox packages install on a native instance as on the
   image; plugin files and kv stay where they are today (the state folder and Postgres).
11. **Later, not now:** a package in nixpkgs (once the flake has been used in production), and building the image itself
   with Nix (`dockerTools`) so both come from one build (see Revisit when).

Consequences that still hold: a plugin package built before the `@shadestack` rename must be rebuilt and signed again
(signing keys don't change); every change to what users can do is two PRs, reviewed together; the docs, roadmap and
records are public at the first stable release, so no client names, addresses or internal servers in them; a hosted
offering of SHADE is allowed to anyone, under another name and without the brand. For the kit (0016 point 12): until
core is on npm, `shade-frontend` has no lockfile and no CI of its own; changes that span the API and a renderer take
two pull requests; SHADE's and the kit's versions drift apart and the changelogs carry the ranges; the client pulls in
all of core until 0016 point 12.5's later step. For NixOS: a change to the lockfile also updates the dependency hash,
and checking the native path needs Linux (WSL2 with Nix on Windows) while CI is off.

## Rejected alternatives
- **Releases from RG Digital's own server** (old 0046: Verdaccio, Docker's `registry` and a self-hosted runner): three
  more services to back up and monitor, releases waiting when it is down, and a runner that must never take public pull
  requests. Public repositories make npm, GHCR and GitHub's runners free.
- **GitHub Packages, private** (old 0046): every install needs a GitHub token, also for a client's developer after
  leaving.
- **A licence that limits use and opens later** (old 0023 and old 0073: the BSL for core with AGPL-3.0 after two years,
  the FSL for the SDK and the framework packages; also considered: a revenue threshold, the Elastic License 2.0,
  PolyForm Shield). It kept a competing hosted offering for RG Digital, but every user had to work out whether their use was allowed, contributions needed an agreement, and
  limits push people towards forks. RG Digital doesn't earn from licences (Dimitri, 28 October 2026).
- **Names with `cms` in them** (old 0074): they no longer said what SHADE is; `@shadecms`, `shadecms`, `cmsOrigin` and
  `cms.` hosts are gone.
- **`@shadestack/shade` as the core package** (old 0074): says the name twice.
- **Docs inside `shade`** (old 0045): they would describe code that is no longer there once plugins live in their own
  repositories, and `shade` may not name a plugin.
- **Aliases or fallbacks for old names** (old 0024, old 0074): nothing was published or live; a clean break.
- **Keep the frontend kit in `shade`** (0016 point 12): simplest for the maintainers, but every renderer or adapter
  contributor pays for the API's setup and the image build for packages it does not use. Once the packages are on
  npm, the reason to keep them together is gone.
- **Split the plugin SDK out** (0016 point 12): it re-exports core's services, shares core's version and is tested
  against core's contract, so nearly every change would be two pull requests; npm and `shade-plugin init` suffice.
- **Split the admin app out** (0016 point 12): its screens live in each feature's `admin/` folder, next to the server
  code ([0003](0003-the-code-and-the-api.md) point 20); a separate repository would undo that.
- **Give each kit package its own repository** (0016 point 12): `render`, `tree`, `expressions` and `styles` change
  together; most changes would become several pull requests.
- **Move `svg` into the kit as well** (0016 point 12): it would put the kit's code in the image through core. What the
  image needs lives in `shade`.
- **Publish by hand first, then split the kit, then go public** (point 1 and [0016](0016-frontends-and-the-rendering-core.md) point 12; the order until 24 November 2026):
  a hand publish carries no provenance and needs a maintainer's npm token outside CI, and CI is only free once public;
  so the kit moved first and installs from the workspace until core is on npm.
- **Only the image on NixOS** (compose or `oci-containers`): the instance stays outside the system's configuration, its
  files in a Docker volume and its secrets in a compose file; not what a Nix team expects.
- **A repository of its own (`shade-nix`)**: a second release line that would drift from SHADE's versions and lockfile.
- **nixpkgs' `workerd`**: its version follows nixpkgs, not SHADE's pin, so the sandbox would differ from the image's.
- **No sandbox on native instances**: two feature sets for one release, and untrusted plugins would need the image.
- **Fully supported from 0.1**: a release would wait on a second install path before anyone runs it.
- **Building the image with Nix now**: it would replace the reference build while adding the native path; one change
  at a time.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code) or something broken | Each package staged with only the files its entry points reach; the tarball checked | `test/scripts/release-packages.test.ts`: "takes exactly the files its entry points reach, with the files they read beside them", "refuses a package that is not public, a version other than SHADE’s, a dependency that is not published, and a staged import that leaves the package", "stages SHADE's own SDK without core's files, depending on @shadestack/core at SHADE's version exactly" |
| The SDK shipping a copy of core's files, or depending on another core version | The SDK imports core through `@shadestack/core` at SHADE's exact version; the tarball is checked | `test/scripts/release-packages.test.ts`: "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give" |
| Publishing by mistake, to a registry over plain http, or with a token in a repository | Only the script publishes, only with `--publish`, only over https (npm's registry unless another is given); tokens from the runner's npm configuration | `test/scripts/release-packages.test.ts`: "publishes only to an https registry, npm’s public one unless another is given", "is a dry run unless told to publish" |
| A new plugin installing someone else's `@shadestack/module-sdk` (dependency confusion) | RG Digital owns the `@shadestack` scope on npm; `init` depends on the SDK from npm in SHADE's range, with no `.npmrc` pointing elsewhere | `shade/module-sdk/test/tools/template.test.ts`: "depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0016)"; owning the scope is an npm account setting, not a test |
| A package that only runs through a bundler (TypeScript source, which Node refuses under `node_modules`), or whose types name a package it doesn't depend on | Each package built to JavaScript and declarations; every entry imported and every bin run on plain Node from the packed tarballs; a declaration error stops the release | `test/scripts/release-packages.test.ts`: "publishes built JavaScript with its declarations, never TypeScript source (decision 0016)", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" (the dry run builds and loads every package) |
| A package carrying the wrong licence, or without its LICENSE and NOTICE | Every `license` field Apache-2.0, the root's LICENSE the Apache License and its NOTICE SHADE's, no package with a licence file of its own; checked again in the packed tarballs | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file", "holds for SHADE's own packages", "refuses a tarball without LICENSE and NOTICE, with another licence, or with TypeScript source"; SHADE's own tarballs by `pnpm release:packages --dry-run` |
| A fork hiding where it comes from | The About screen shows the `NOTICE` read from the build, which a fork must keep | `apps/api/test/http/controllers/about.test.ts`: "reads the build's NOTICE and third-party list beside the server, whichever folder below it runs" |
| A secret in a public repository's history | The whole history scanned before going public; gitleaks on every change | gitleaks (`pnpm security:scan secrets`); `test/scripts/ci-security.test.ts`: "keeps no token in the checkout it mounts into gitleaks' container" |
| A release with an unreviewed Better Auth advisory | The advisory check before each release; the pinned version must be the reviewed one | `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each"; `shade/test/modules/team/team/server/auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against" |
| Using the package registry to get code onto an instance | An instance never installs from npm: it runs only trusted plugins (signed by a key it trusts, or approved) | `shade/test/modules/packages/packages/server/packages.test.ts`: "installs only what a trusted key signed, for this SHADE, sharing only what SHADE shares" ([0011](0011-trusted-and-untrusted-plugins.md)) |
| A tampered image pulled by an instance | Images built once by CI from a tag and pulled by version | To be built: the GHCR release job (and signing images, if wanted) |
| A security fix visible in public code before clients have it | Fixes reach clients in waves quickly ([0004](0004-an-instance.md)) | Process, not code |
| Client names, addresses or internal servers in public docs or records | Internal pages live in a private repository of their own | Review of each docs PR; not a test |
| A compromised kit release reaches every instance through the image (0016 point 12) | The image never installs a package of the kit (0016 point 12.2) | `test/checks/image-packages.test.ts` (0016 point 12.6) |
| A compromised kit release reaches instances through the website plugin's next package, which bundles six kit packages and runs trusted in the API's process (0016 point 12) | The plugin pins exact kit versions in its lockfile and moves them only in a reviewed pull request; the dependency audit covers the plugin; its package records every bundled package as `name@version`, so a signed release says what it carries | The bundled-package list in the server package is built (`shade/module-sdk/tools/package.ts`, `bundled`); to be built: the exact pins and the plugin's audit |
| History moved to the new repository carries a secret into the open (0016 point 12) | History is scanned before the move and before going public | `pnpm security:scan secrets` (gitleaks) run on the copy before its first push (24 November 2026), and again before going public |
| A kit release breaks against an older or newer SHADE (0016 point 12) | The kit names a SHADE range and reads only `/api/v1/*` | Browser tests in the workspace, against the SHADE pinned there (0016 point 12.6): built for the site; the range's older releases are covered by `/api/v1/*` staying stable, not by a test |
| An unpublished SHADE change is used by the kit before it is released (0016 point 12) | The kit depends on published `@shadestack/core` only; the workspace link is for development | To be built: the kit's CI installs from npm, not the workspace |
| Secrets end up in the world-readable Nix store | Secrets only through `environmentFile`, `redis.passwordFile` and the database roles' password files, named by a path outside the store; `settings` refuses a secret's name | `nix/module-check.nix` (`checks.<system>.module`): "refuses APP_SECRET in settings", "refuses a secret file in the Nix store" and the other cases; the VM test: no secret in the units |
| The patched `workerd` behaves unlike the image's | The same pinned version; the VM test runs an untrusted plugin | `nix/test.nix` (`checks.<system>.nixos`): "an untrusted plugin runs in the sandbox"; the package's install check starts it; `apps/api/test/sandbox/host.test.ts`: "starts workerd from the path it is given…" |
| A service gets more rights than it needs | One system user per instance, systemd hardening, only the state folder writable | `nix/test.nix`: "each service runs as the instance's user, hardened, and no secret is in its unit" |
| A stale dependency hash ships old packages | The fixed-output download is pinned by its hash, so a changed `pnpm-lock.yaml` fails the build until the hash is updated; the release script builds it where Nix is | `pnpm release:gates`, gate `nix` (`nix flake check`; advisory while experimental): `test/scripts/release-gates.test.ts`, "runs nix flake check where Nix is, and says it skipped it where Nix is not" |
| A rollback runs old code on a migrated database | Removals come a release later (0004 point 6); a backup before every migration | `pnpm migrations:check` today; (to be built) a rollback step in the VM test |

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
