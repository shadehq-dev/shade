# 0020 — Releases, docs, licence and names

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates how SHADE is released, documented,
licensed and named: old records 0023 (licence and ownership), old 0073 (public, with an AGPL future), old 0024 (the
rename to SHADE), old 0074 (the names shadehq.dev, @shadestack, shadehq-dev), old 0045 (the docs repository), old 0046
(release infrastructure, replaced), old 0057 (point 5: the release script, the registry, `init --registry`), old 0069
(point 3: the advisory check before each release), old 0017 (build once, version and channel tags) and old 0042 (section
2: publishing the packages later).

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`): the names under SHADE's own prefixes are `SHADE_USER_URL`, the cookie `shade_user.*`, the meta tag `shade-user-api` and the key label `shade:user-auth:`. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 28 October 2026 (the licence, Dimitri, 28 October 2026): **SHADE's code moves to the Apache License 2.0**
(`Apache-2.0`), replacing point 3's split. Nothing was published, so every repository changes directly.
- **What changes:** core and the apps from BUSL-1.1 to Apache-2.0; the SDK and the framework packages from
  FSL-1.1-ALv2 to Apache-2.0; the official plugins (`shade-plugin-*`), `shade-docs` and `shade-site` to Apache-2.0.
  There is no change date and no change licence any more: each version is Apache-2.0 from the day it is published.
  `shade-workspace` gets no licence: it only gathers the other repositories to work on them together.
- **What stays out:** the brand. The name SHADE, the logo and every brand file (`shade-brand`, and the brand files in
  the code repositories, which move into their own `brand/` folders) stay RG Digital's, all rights reserved, used only
  as `TRADEMARKS.md` says. The Apache License grants no trademark rights (its section 6).
- **Why:** RG Digital earns from building systems on SHADE and running instances for clients, not from licences. SHADE
  is free to self-host, with nothing behind a paywall. Anyone should be able to check what they may do with the code
  without asking. A change sent back as a pull request helps everyone who runs SHADE; a licence that limits use pushes
  people towards forks instead.
- **What protects SHADE now:** the `NOTICE` file, which a fork must keep under the Apache License (its section 4(d));
  the trademark policy (`TRADEMARKS.md`), so a fork uses another name and no brand files; and an About screen in the
  admin that shows the `NOTICE` text, read from the built image, so it stays visible in a running fork.
- **Contributions:** outside pull requests are welcome, signed off under the Developer Certificate of Origin
  (`git commit -s`); no contributor agreement. With Apache-2.0 there is no later licence choice for an agreement to keep.
- **What it replaces in point 3:** the BSL text and its parameters (licensor, Additional Use Grant, Change Date, Change
  License), "what it refuses" (a competing hosted offering is allowed now, under another name), the FSL for the SDK and
  the framework packages, the `license` split and the release script's check of it (which now checks Apache-2.0 and
  that every package carries `LICENSE` and `NOTICE`), "no outside code contributions", and the trademark sentence about
  the BSL and the FSL. `apps/admin/LICENSE` (the MIT notice of the Nuxt UI dashboard template) stays, and `NOTICE`
  names it. Which repositories go public, and when, is unchanged; the licence no longer depends on it. Point 3's
  rejected alternative "Apache-2.0, MIT or plain AGPL now" is rejected no longer, for the reasons above. The
  threat model's licence row and the *Revisit when* items about the contributor agreement and the other repositories'
  licences are settled by this note.

*Amended* on 6 November 2026 (which repositories go public): **at the first stable release `shade-site`,
`shade-plugin-website` and `shade-host` go public too**, beside `shade` and `shade-docs`, so anyone can run SHADE with
a website and client services from public code, as the docs describe.
- **Public at the first stable release:** `shade`, `shade-docs`, `shade-site`, `shade-plugin-website` and `shade-host`,
  each with GitHub's private vulnerability reporting and Dependabot alerts switched on that day, and each with its whole
  history scanned for secrets first. Each has `LICENSE` (Apache-2.0, as the 28 October amendment set), `NOTICE`,
  `SECURITY.md`, `CONTRIBUTING.md` and a README before it goes public.
- **Private:** `shade-plugin-appointments`, `shade-plugin-commerce` and `shade-plugin-analytics`, which reach an
  instance as signed packages released with SHADE; `shade-workspace`, which only gathers the repositories for SHADE's
  maintainers; `shade-brand`.
- **What it replaces in point 3:** the sentence that `shade-site`, the official plugins and `shade-workspace` stay
  private for now. Their licence is no longer open: the 28 October amendment made it Apache-2.0.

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

The licence model comes from Directus, the closest comparable product, which on 19 October 2026 moved to a licence where
every use is free except a competing one, and each version becomes GPL-3.0 after four years. Dimitri chose the same
model for SHADE with two differences: AGPL-3.0 instead of GPL-3.0, and two years instead of four (old 0073).

What changed against the old records:
- Old 0046 is replaced (it was never accepted): no RG Digital registry, image registry or runner server.
- Old 0057 point 5 published to "RG Digital's registry" with `access: 'restricted'`: packages go to the public npm
  registry under the `@shadestack` scope, which RG Digital owns. The script's registry option stays.
- Old 0023 point 1 (everything FSL) was replaced by old 0073 point 2 (core BSL); old 0073 point 1 ("public now") was
  changed the same day to "public at the first stable release".
- Old 0024's package scope (`@shadecms`, core `@shadecms/shade`) and GitHub organisation (`shadecms`) were replaced by
  old 0074. Old 0024's consequence about Coolify variables is history: SHADE is host-neutral.
- Old 0045's docs address `shade-docs.rg-digital.dev` is now `docs.shadehq.dev` (old 0074).
- Old 0023 point 6 named "their server and Coolify app where they host it themselves": now their server, however it runs
  Docker.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): `SHADE_API_URL`
  and `SHADE_ADMIN_URL` (was `PUBLIC_URL`); **team** (was editors) and **users** (was visitors with an account), so the
  `shade_user.*` cookies are the users'; trusted and untrusted plugins, **server packages** and **sandbox packages**;
  **deploy** means only shipping a new SHADE image. Where code still uses an old name it is renamed by the naming pull
  requests ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
1. **Releases** (replacing old 0046):
   - **Packages to npm under `@shadestack`** (owned): the plugin SDK, `@shadestack/core` and the framework packages with
     what they use (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, `render`, `tree`, `expressions`,
     `styles`, `a11y`). They carry SHADE's version and move with it
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). `@shadestack/interactions` has no version or
     `publishConfig` yet; it joins them when a frontend package depends on it (to be built).
   - **`pnpm release:packages`** (`scripts/release-packages.mjs`, old 0057 point 5) stages each package as its folder
     with exactly the files its entry points reach, its dependencies at their versions (`workspace:` becomes that
     package's version), packs it with pnpm and checks the tarball: SHADE's version, no `workspace:` left, every
     relative import inside the package, every other import declared, the right licence. The SDK depends on
     `@shadestack/core` at SHADE's exact version and imports core through it (`@shadestack/core/internal/<path>`, which
     core has only as published), never carrying core's files. The registry comes from configuration (`--registry`, else
     `SHADE_REGISTRY_URL`; https only); the token from the release runner's npm configuration, never the repository. It
     is a dry run unless given `--publish`: a registry in the environment is never enough. The packages stay `private`
     in the workspace, so a stray `pnpm publish` refuses them.
   - **To be built for npm:** `publishConfig.access` from `restricted` to `public`, the release job on GitHub's runners
     with npm's token, and `shade-plugin init` writing a plain dependency on the published SDK from npm. Until then
     `init` with `--registry` writes the range and an `.npmrc` for that registry (token from `SHADE_REGISTRY_TOKEN`,
     never written down), and without one keeps the workspace's SDK (`workspace:^`).
   - **Images to GitHub Container Registry**, built once per release by CI, tagged by version (`1.4.0`) and channel
     (`stable`) (old 0017); instances pull them. Waves, pinning and backups before migrations are in
     [0002](0002-an-instance-anywhere-docker-runs.md). Pushing to GHCR is to be built.
   - **CI and builds on GitHub's runners**, free for public repositories. Pull requests: typecheck, lint, the unit tests
     and the security checks of [0019](0019-errors-alerts-and-security-testing.md); merges to `main`: the full suite and
     Playwright; a release tag (`v1.4.0`): build the image once, push it, publish the packages. Until CI runs (GitHub
     billing for the private repositories), the full suite and Playwright run locally before merging, and the release
     steps are run by hand.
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
     (`1.getting-started`, `2.guide`, `3.developers`, `4.project`, `index.md`); the roadmap and the known issues with it
     (ticking a roadmap step off is part of that step's docs PR);
   - **the decision records stay in `shade`** (`docs/decisions/`): they explain the code next to them and are read
     before changing it; the dated plans moved to the docs' *Plans* (`content/4.project/4.plans/`, 3 November 2026);
   - **docs and code change together through paired PRs**: a change to what users can do, or to a feature's code or
     tests, opens a PR in `shade-docs` with the one in `shade` (or a plugin's repository), each linking the other,
     merged together;
   - one checkout for both: `shade-docs` is the `docs` submodule of `shade-workspace`;
   - code points to a page by repository and path (`shade-docs: content/3.developers/2.collections.md`);
   - a client's own plugins document themselves in the client's repository;
   - a licence page (`content/1.getting-started/4.licence.md`) explains the split below in plain words; it is a summary,
     not the licence;
   - `shade` itself has no published docs: its README points to the site and to `shade-docs`;
   - the docs are a static site (`pnpm generate` into `.output/public`), published on Cloudflare Pages (`wrangler.jsonc`
     in `shade-docs`); `markdown.ts` drops links to pages that aren't published (any link that leaves `content/`);
   - what a leaving client gets ([0001](0001-what-shade-is.md), point 7) includes the docs: an export of the site, or
     access to `shade-docs` (public from the first stable release).
3. **Licence** (old 0023, old 0073). Not legal advice.
   - **Core and the apps under the Business Source License 1.1** (`BUSL-1.1`): `@shadestack/core`, `apps/api`,
     `apps/admin`, `e2e/` and everything in `shade` outside the SDK and the framework packages. `LICENSE.md` at the root
     is MariaDB's published BSL text (https://mariadb.com/bsl11/), unchanged except its parameters block (its four
     covenants numbered as in SPDX's `BUSL-1.1`):
     - **Licensor:** RG Digital (until SHADE has its own legal entity). **Licensed Work:** SHADE, (c) 2026 RG Digital.
     - **Additional Use Grant:** "You may make production use of the Licensed Work, provided such use does not include
       offering the Licensed Work to third parties on a hosted or embedded basis which is competitive with RG Digital's
       paid offering of the Licensed Work. Running or hosting the Licensed Work for yourself, or for a client as part of
       professional services you provide to that client, is not such an offering." The first sentence is HashiCorp's
       2023 grant (Terraform 1.6.0, Vault 1.15.0), narrowed to RG Digital's paid offering; the second names what must
       stay allowed, as HashiCorp's later grant does for internal use and the FSL does for professional services.
     - **Change Date:** two years from the date the Licensed Work is published, per version (the BSL "applies separately
       for each version"); its own four-year limit never comes into play.
     - **Change License:** GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). It meets the BSL's
       covenant (GPL 2.0 or later, or compatible with it): the AGPL-3.0's and GPL-3.0's section 13 each permit combining
       the two, and the GPL-3.0 is a later version of the GPL 2.0. AGPL rather than GPL because SHADE is a server used
       over the network: under the GPL a changed opened release could run as a hosted service without sharing its
       changes.
   - **What it allows, without asking RG Digital:** any use other than a competing one. A client runs their instance
     themselves; a developer they hire runs and changes it for them; anyone uses it to learn or for research; anyone
     builds plugins and sites on the SDK and the framework packages.
   - **What it refuses:** offering SHADE, or something built from it, to others as a product or service that competes
     with RG Digital's (a SHADE hosting offering, or a hosted service built on it). That needs RG Digital's permission,
     as a separate commercial licence.
   - **The SDK and the framework packages under FSL-1.1-ALv2** (`shade/plugin-sdk` and everything in `packages/`), each
     with its own `LICENSE.md`, Apache-2.0 two years after each version. Clients' plugins and sites are their own code
     under their own licence and never fall under the AGPL by building on SHADE. They may move to Apache-2.0 outright
     once they carry no core code (old 0023 point 5).
   - **Plugins and the BSL core:** the published SDK depends on `@shadestack/core` and reaches core's code through it
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)). A plugin uses that code at run time but stays the
     plugin author's own work: it is written against the SDK's interface, which is FSL with an Apache-2.0 future.
   - `package.json` `license`: `BUSL-1.1` for the root, `@shadestack/core`, the apps and `@shadestack/e2e`;
     `FSL-1.1-ALv2` for the SDK and every package under `packages/`. `pnpm release:packages` packs each package's own
     `LICENSE.md` (core gets the root's), refuses a package without `license`, and checks every field, file and tarball
     against the split. Files the script copies into a package go out under that package's licence. `apps/admin/LICENSE`
     (the MIT notice of the Nuxt UI dashboard template) stays.
   - **Repositories public at the first stable release:** `shade` and `shade-docs`, with GitHub's private vulnerability
     reporting and Dependabot alerts switched on that day. Everything for it is ready (licences, `SECURITY.md`,
     `CONTRIBUTING.md`, READMEs, the secret scan, RG Digital's internal pages moved to a private repository of their own).
     Before any repository goes public its whole history is scanned for secrets (`shade` on 19 October 2026 with
     gitleaks: no real secrets; four test fixtures allow-listed in `.gitleaks.toml`). `shade-site`, the official plugins
     and `shade-workspace` stay private for now; their licences are decided when they go public. (Old 0023 point 8,
     "official plugins: FSL like core", was written when core was FSL; with core now BSL it no longer says which, so it
     waits for that decision, as old 0073 said.) Making a repository public changes nothing in the licence.
   - **No outside code contributions** until a contributor agreement exists, which lets RG Digital keep choosing the
     licence of later versions. Issues are welcome; outside pull requests are closed with a note.
   - **What a client owns:** their content, media, users and database; the plugins and sites made for them (their own
     code under their own licence; the plugin template adds none); their server where they host it themselves. RG
     Digital owns SHADE's code (under the licence above) and the official plugins. Whether an official plugin is
     included with hosting or sold is a business choice per plugin, not a licence question. The client contract, general
     terms and a data processing agreement are RG Digital's business documents, kept outside SHADE's repositories.
   - **The name and the logo:** "SHADE" and its logo are RG Digital's trademark, not licensed with the code; neither the
     BSL nor the FSL grants trademark rights. A fork may not call itself SHADE.
   - **No budget or legal entity yet:** RG Digital is the licensor; no paid legal review or pentest
     ([0019](0019-errors-alerts-and-security-testing.md)).
4. **Names** (old 0024, old 0074):
   - **SHADE**, renamed from its first name in October 2026 as a clean break: no fallbacks for old names. The full name is
     Self-Hostable Adaptive Data Engine. How SHADE is described (no category word) is in [0001](0001-what-shade-is.md).
   - **The words for SHADE's parts were revised on 21 October 2026** (team and users, trusted and untrusted plugins,
     capabilities, manifest parts, schedules and processes, the content API, rebuild and build, the layers). The
     glossary in shade-docs (`content/3.developers/0.glossary.md`) lists each with its Dutch admin word and what it
     replaces; the naming pull requests that rename the code are listed in
     [0004](0004-the-code-and-the-api.md) point 18. The same clean break holds: nothing is live, so there are no aliases
     or fallbacks for the old names.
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
     `SHADE_USER_URL`, `SHADE_MEDIA_BASE_URL`, `SHADE_TEST_*`; `SHADE_API_URL` and `SHADE_ADMIN_URL` replace
     `PUBLIC_URL`, naming pull request 10) and the site's build secret `shade_api_token`; cookies `shade.*` (the team),
     `shade_user.*` (users), `shade_admin_locale`; browser storage `shade-cart`, `shade-checkout-attempt`,
     `shade-consent`, the `shade:cart` and `shade:consent` events; CSS classes `.shade-*`, `data-shade-*` attributes,
     the meta tags `shade-user-api` and `shade-preview`, the preview bridge's `source: 'shade'`; key derivation: the
     vault's HKDF salt `shade` with purposes `shade:secrets` and `shade:plugin-settings`, and the users' auth key
     `shade:user-auth:`; default hosts `shade-api` and `shade-preview`; API tokens prefixed `shd_` (older `vsl_`
     tokens are refused).
   - **Not renamed:** environment variables keep the `SHADE_` prefix (none was named `cms`; `PUBLIC_URL` is replaced
     by `SHADE_API_URL` and `SHADE_ADMIN_URL`, above), Docker images (`shade`, `shade-site`, `shade-preview`,
     `shade-site-runner`), database names (`shade`, `shade_e2e_*`, `shade_test_*`), plugins' package names
     (`shade-plugin-*`), and history: the old archive in git and the dated plans keep the names they were written with.
   - Names follow the wording rule: no category word for SHADE, and no name that repeats a word.

## Rejected alternatives
- **Releases from RG Digital's own server** (old 0046: Verdaccio, Docker's `registry` and a self-hosted runner as
  Coolify services): three more services to back up and monitor, releases waiting when the server is down, and a runner
  that must never take public pull requests. Public repositories make npm, GHCR and GitHub's runners free.
- **GitHub Packages, private** (old 0046): every install needs a GitHub token, also for a client's developer after
  leaving.
- **Public npm with code carrying core under the FSL** (old 0046's reason to wait): settled by old 0073's split and the
  SDK depending on `@shadestack/core` instead of carrying it.
- **FSL with an AGPL change licence** (old 0073's first draft): the FSL's own site rules it out ("No") and points to the
  BSL, which allows any change licence.
- **A revenue-threshold licence** (Directus's old BSL model): it needs a company that sells and enforces licences, and
  gets in the way of larger clients hiring RG Digital.
- **Elastic License 2.0** (old 0023): "hosted or managed service" arguably catches a developer hosting an instance for a
  client, and it never opens. **PolyForm Shield**: never opens.
- **Apache-2.0, MIT or plain AGPL now** (old 0023): others could offer SHADE as a competing hosted service.
- **GPL instead of AGPL as the change licence** (old 0073): a changed opened release could be run as a service without
  sharing changes.
- **A home-made variant of the FSL** (old 0073): the BSL is a published template with only its parameters filled in.
- **Names with `cms` in them** (old 0074): they no longer said what SHADE is; `@shadecms`, `shadecms`, `cmsOrigin` and
  `cms.` hosts are gone.
- **`@shadestack/shade` as the core package** (old 0074): says the name twice.
- **Docs inside `shade`** (old 0045): they would describe code that is no longer there once plugins live in their own
  repositories, and `shade` may not name a plugin.
- **Aliases or fallbacks for old names** (old 0024, old 0074): nothing was published or live; a clean break.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing what the packages don't use (tests, `.env`, fixtures, other code) or something broken | Each package staged with only the files its entry points reach; the tarball checked | `scripts/release-packages.test.ts`: "takes exactly the files its entry points reach, with the files they read beside them", "refuses a version other than SHADE's, a dependency that is not published, and a staged import that leaves the package", "stages SHADE's own SDK without core's files, depending on @shadestack/core at SHADE's version exactly" |
| The SDK shipping a copy of core's files, or depending on another core version | The SDK imports core through `@shadestack/core` at SHADE's exact version; the tarball is checked | `release-packages.test.ts`: "refuses an SDK tarball that holds core's files, or doesn't depend on core at SHADE's exact version, or imports what core doesn't give" |
| Publishing by mistake, to a registry over plain http, or with a token in a repository | Only the script publishes, only with `--publish`, only to an https registry it is given; tokens from the runner's npm configuration | `release-packages.test.ts`: "publishes only to an https registry it is given", "is a dry run unless told to publish, whatever registry the environment names" |
| A new plugin installing someone else's `@shadestack/plugin-sdk` (dependency confusion) | RG Digital owns the `@shadestack` scope on npm; until the first publish, `init` writes a range only with an `.npmrc` for the registry it is given | `shade/plugin-sdk/tools/template.test.ts`: "depends on the published SDK of this SHADE version from the registry it is given, else on the workspace's, never on the public npm registry (decision 0020)"; owning the scope is an npm account setting, not a test |
| A package carrying the wrong licence, or without its LICENSE and NOTICE | Every `license` field Apache-2.0, the root's LICENSE the Apache License and its NOTICE SHADE's, no package with a licence file of its own; checked again in the packed tarballs (amended 28 October 2026) | `release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file", "holds for SHADE's own packages, and their dry-run tarballs carry LICENSE and NOTICE" |
| A secret in a public repository's history | The whole history scanned before going public; gitleaks on every change | gitleaks (`pnpm security:scan secrets`); `scripts/ci-security.test.ts`: "keeps no token in the checkout it mounts into gitleaks' container" |
| A release with an unreviewed Better Auth advisory | The advisory check before each release; the pinned version must be the reviewed one | `scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each"; `scripts/architecture/better-auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against" |
| Using the package registry to get code onto an instance | An instance never installs from npm: it runs only trusted plugins (signed by a key it trusts, or approved) | `shade/features/plugin-manager/server/packages.test.ts`: "installs only what a trusted key signed…" ([0007](0007-trusted-and-untrusted-plugins.md)) |
| A tampered image pulled by an instance | Images built once by CI from a tag and pulled by version | To be built: the GHCR release job (and signing images, if wanted) |
| A security fix visible in public code before clients have it | Fixes reach clients in waves quickly ([0002](0002-an-instance-anywhere-docker-runs.md)) | Process, not code |
| Client names, addresses or internal servers in public docs or records | Internal pages live in a private repository of their own | Review of each docs PR; not a test |

## Consequences
- Every checkout runs `pnpm install` after a rename of workspace links; branches started before a rename get the same
  mechanical change before they merge.
- A plugin package built before the `@shadestack` rename imports `@shadecms/plugin-sdk` and must be rebuilt and signed
  again; signing keys don't change.
- An instance or database from before the rename to SHADE would lose sign-ins, admin language choices, carts and plugin
  secrets (the vault keys changed); none existed.
- Every feature change is two PRs (code and docs), reviewed together.
- SHADE's docs, roadmap and decision records are public at the first stable release: no client names, addresses or
  internal servers in them.
- Releases already published under FSL-1.1-ALv2 (none) would keep it.
- `scripts/architecture/better-auth.test.ts` reads the record that names Better Auth's parts and reviewed version; that
  is now [0006](0006-accounts-roles-and-permissions.md).

## Revisit when
- SHADE gets its own legal entity: the licensor and copyright notice change.
- Someone needs a use the grant refuses: a separate commercial licence for them, not a change to SHADE's.
- Outside contributions are wanted: the contributor agreement first.
- The other repositories (`shade-site`, the official plugins, `shade-workspace`) go public: their licences then.
- SHADE reaches 1.0, or the SDK stops carrying core: the SDK's major-version rule binds every removal, and the SDK and
  framework packages may move to Apache-2.0 outright.
- Paired PRs are often merged apart, leaving the docs behind the code; or plugins' developer pages should move into
  their own repositories.
- The domain or scope must change again (a trademark conflict): the same mechanical rename while nothing is published;
  after that, with deprecated aliases.
