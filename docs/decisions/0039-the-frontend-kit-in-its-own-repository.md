# 0039 — The frontend kit in its own repository

**Status: Accepted** (11 November 2026; proposed the same day). To be built: the move waits for the first publish (point 9).
Builds on [0004](0004-the-code-and-the-api.md) (one core by feature, the API app),
[0009](0009-the-sdk-contract-and-where-plugins-appear.md) (version lines; the adapters' own versions),
[0013](0013-website-editing-is-an-official-plugin.md) (website editing is a plugin, with its own version),
[0017](0017-frontends-and-the-rendering-core.md) (frontends, the rendering core, the framework packages) and
[0020](0020-releases-licence-and-names.md) (npm under `@shadestack`, what goes public). Once accepted, it amends
[0009](0009-the-sdk-contract-and-where-plugins-appear.md) (which packages share SHADE's version) and
[0017](0017-frontends-and-the-rendering-core.md) (where the frontend packages live) in the pull request that moves them.

## Context
The `shade` repository holds two kinds of code.

The first kind is what the image is built from: `apps/api`, `apps/admin`, core (`shade/shade`), the plugin SDK and
`@shadestack/svg`. The Dockerfile builds only the admin and the API, and those two depend only on core and the plugin
SDK. Core depends only on the plugin SDK and `@shadestack/svg`.

The second kind is what frontends and the website plugin are built from. That is eleven packages in `packages/`:
`client`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`, `astro`, `next`, `nuxt` and `sveltekit`.
None of them is in the image. Since the editor engine moved out of core on 7 November 2026, core imports none of them,
and a lint rule keeps it that way. Their users are the website plugin, SHADE's own site and client frontends.

Both kinds share one repository, one workspace and one install. A contributor who wants to fix a renderer, an
adapter, the expression checker or the accessibility checker clones the whole of SHADE and installs its full
workspace. They meet Postgres, Redis and Docker in the getting-started steps, though most of these packages' tests are
plain unit tests. The nightly framework matrix (several versions each of Next.js, Nuxt and SvelteKit) runs from the
same repository as the API's tests. The image build copies the whole repository and installs every package, though it
needs five.

Some coupling stays:
- `@shadestack/client` re-exports core's read client (`@shadestack/core/sdk`) and imports shapes from
  `@shadestack/core/schema` (`PublishedSiteData`, `SearchResult` and others). `@shadestack/astro` imports core too.
- Most of these packages share SHADE's version (`SHADE_VERSION`), and a test keeps the versions equal. Only the three
  framework adapters have version lines of their own ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The browser tests of the site and of the renderers run against SHADE's test instance (`@shadestack/e2e`).

Until SHADE's packages are on npm, a repository outside `shade` can only build from the workspace, as the site and the
plugins do today. A split before the first release would add a submodule and save contributors little.

## Decision
1. **A new repository, `shadehq-dev/shade-frontend`** (workspace folder `frontend/`), holds the frontend kit:
   `client`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`, `astro`, `next`, `nuxt` and
   `sveltekit`. The folders keep their names under `packages/`. History moves with them (`git filter-repo` on those
   paths), scanned for secrets first (`pnpm security:scan`).
2. **What the image is built from stays in `shade`:** `apps/api`, `apps/admin`, core, the plugin SDK, `@shadestack/svg`
   and `@shadestack/e2e`. `svg` stays because core checks every uploaded SVG with it, so the image would otherwise
   depend on another repository. The image never installs a package of the kit. Kit code still runs in instances
   through the website plugin: plugin server packages are bundled (`shade-plugin build`), so the plugin's signed
   package carries `tree`, `expressions`, `styles`, `interactions`, `render` and `a11y` into the API's process. That
   path is the website plugin's to guard (see *Threat model*).
3. **The kit gets one version line of its own**, shared by its eleven packages. The three adapters keep their own
   lines inside it, as today. SHADE's version stops covering the kit. `SHADE_VERSION` then covers core, the plugin SDK
   and `svg`, and the equal-versions test covers only those.
4. **The kit names the SHADE versions it works with.** `@shadestack/client` depends on the published
   `@shadestack/core` within one range (`^0.1.0` to start). It reads only the versioned APIs (`/api/v1/*`,
   [0004](0004-the-code-and-the-api.md)), so a kit release works with every SHADE release in its range. The kit's
   changelog states the range on every release, as the website plugin's does
   ([0013](0013-website-editing-is-an-official-plugin.md)).
5. **Moving the read client is not part of this step.** `createShadeClient` stays in `@shadestack/core/sdk` and the
   client keeps re-exporting it. A later step may move it into the client, together with a small types-only entry of
   core, once the dependency on all of core is found to cost something.
6. **Tests.**
   - Unit tests of the kit run with no database, Redis or Docker: `pnpm install && pnpm test` in the new repository.
   - The renderer conformance suite (`renderer-contract.json`) stays in `render` and runs there.
   - Browser tests that need an instance run in the SHADE workspace, where `@shadestack/e2e` starts SHADE's test
     instance from the source pinned there, as the site's browser tests do today. `@shadestack/e2e` stays private and
     in `shade`: publishing it would make a test harness a public API to keep stable. The kit's own repository runs its
     unit tests and the conformance suite.
   - The nightly framework matrix moves to the kit's repository.
   - A test in `shade` refuses any `@shadestack/*` dependency of `apps/api`, `apps/admin`, core or the plugin SDK other
     than core, the plugin SDK and `svg`. This is the rule that keeps the image free of the kit.
7. **The workspace keeps working as one.** `shade-workspace` adds `frontend/` as a submodule and lists its packages in
   `pnpm-workspace.yaml`. The site and the plugins keep using the kit's source through the workspace, and one
   `pnpm dev` still runs everything. A change that touches both repositories lands as a pull request in each, merged
   together, then the pointers move. This is the same rule the plugins follow today.
8. **Releases.** `pnpm release:packages` is split. `shade` publishes core, the plugin SDK and `svg`, and builds the
   image. `shade-frontend` publishes the kit. A kit release needs no SHADE release, and a SHADE release needs no kit
   release unless its API changed in a way the kit uses.
9. **When.** The move happens after SHADE's first publish to npm and the GitHub container registry (roadmap, "before
   the first release", item 3), and before the repositories go public (item 8, "Public repositories and CI"). `shade-frontend` then goes public
   with the others under Apache-2.0.
10. **Docs.** The developer pages for frontends name the new repository. The contributing page gets a "which repository"
    table: API, admin, core, SDK → `shade`; renderers, adapters, editor engine → `shade-frontend`; plugins → their own
    repositories; the site → `shade-site`.

## Rejected alternatives
- **Keep one repository.** It is simplest for the maintainers, and changes that span both kinds stay in one pull
  request. But every renderer or adapter contributor pays for the API's setup, and the image build pays for packages
  it does not use. Once the packages are on npm, the reason to keep them together is gone.
- **Split the plugin SDK out.** Plugin authors would find it more easily. But it re-exports core's services, shares
  core's version and is tested against core's contract. Nearly every change to core's plugin surface would become two
  pull requests. Publishing it on npm, with `shade-plugin init`, gives authors what they need.
- **Split the admin app out.** The admin is a thin shell. Its screens live in each feature's `admin/` folder, next to
  the feature's server code ([0004](0004-the-code-and-the-api.md) point 20). A separate admin repository would undo that.
- **Give each package its own repository.** `render`, `tree`, `expressions` and `styles` change together. Many small
  repositories would turn most changes into several pull requests.
- **Move `svg` into the kit as well.** It would put the kit's code in the image through core. Keeping it in `shade`
  keeps the rule simple: what the image needs lives in `shade`.
- **Split now, before npm.** The new repository could only build from the workspace, so contributors would still clone
  everything. The work would be done twice: once now, and again when publishing starts.

## Threat model
| Threat | What stops it | Test |
|---|---|---|
| A compromised kit release reaches every instance through the image | The image never installs a package of the kit (point 2) | The dependency rule test in `shade` (point 6): to be built |
| A compromised kit release reaches instances through the website plugin's next package, which bundles six kit packages and runs trusted in the API's process | The plugin pins exact kit versions in its lockfile and moves them only in a reviewed pull request; the dependency audit covers the plugin; its package records every bundled package as `name@version`, so a signed release says what it carries | The bundled-package list in the server package: built (`plugin-sdk/tools/package.ts`); exact pins and the plugin's audit: to be built |
| History moved to the new repository carries a secret into the open | History is scanned before the move and before going public | `pnpm security:scan` (gitleaks) on the new repository: built, to be run at the move |
| A kit release breaks against an older or newer SHADE | The kit names a SHADE range and reads only `/api/v1/*` | Browser tests in the workspace, against the SHADE pinned there (point 6): built for the site, to be moved; the range's older releases are covered by `/api/v1/*` staying stable, not by a test |
| An unpublished SHADE change is used by the kit before it is released | The kit depends on published `@shadestack/core` only; the workspace link is for development | The kit's CI installs from npm, not the workspace: to be built |

## Consequences
- Renderer, adapter and editor-engine contributors clone a smaller repository and run its tests without Docker.
- The image build no longer installs the eleven kit packages or their dependencies (framework peers, Prism, Lucide).
- Changes that span the API and a renderer (for example a new read model and its rendering) take two pull requests.
  The workspace and the paired-PR rule keep that workable, as with the plugins.
- SHADE's version and the kit's version drift apart. The changelogs carry the ranges.
- The client still pulls in all of core as a dependency until point 5's later step.
- One more repository to release, audit and keep public.

## Revisit when
- Changes that span both repositories become the common case, not the exception.
- The client's dependency on all of core causes trouble for frontends (install size, server code in a browser
  bundle), which would bring point 5's later step forward.
- A second image needs part of the kit.

## History
- 11 November 2026: proposed.
- 11 November 2026: the website plugin's path for kit code into instances added to point 2 and the threat model; browser tests that need an instance stay in the workspace, and `@shadestack/e2e` stays private (point 6).
- 11 November 2026: accepted by Dimitri.
