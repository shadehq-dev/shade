# 0046 — Releases from RG Digital's own server: package registry, image registry, build runner

**Status: Proposed** (October 2026). Draft for Dimitri to edit. Amends [0017](0017-one-image-every-client.md) (where
the images live and who builds them) and fills in where the plugin SDK and packages of
[0044](0044-installed-plugins.md) are published.

**Amended by** [0069](0069-better-auth-within-bounds.md) (its release steps gain the check of Better Auth's security advisories against the pinned version, `pnpm advisories:better-auth`, recorded in the release notes). Also [0057](0057-the-sdks-promise-to-plugin-authors.md) (point 1 and point 4's publishing step: `pnpm release:packages` stages, checks and publishes the SDK, `@shadestack/core` and the framework packages to the registry it is given; nothing is published until this server runs, and this record stays Proposed until then).

## Context
- Every client runs the same SHADE image, built once per release (0017); plugins are installed packages built against
  a published SDK (0044); RG Digital hosts the instances on Coolify (0043).
- The repositories are private. GitHub Actions' free minutes for private repositories ran out in October 2026 with the
  full test suite and Playwright on every push, and building images costs minutes too.
- Free options compared: public npm (free, but public, and while the SDK still carries core code under the FSL it
  should not be spread that widely yet); GitHub Packages private (500 MB and 1 GB a month free, but every install needs a
  GitHub token, also for a client's developer after leaving); GitHub's container registry (private images currently
  free, no promise); a registry and runner of our own (free apart from server space).

## Decision
1. **A package registry of our own: Verdaccio**, a Coolify service on RG Digital's Coolify server, with a volume and its
   own domain over HTTPS (for example `packages.rg-digital.dev`). It publishes `@shadestack/plugin-sdk`, later the
   framework packages, and the official plugin packages' npm parts if they have any. Accounts or tokens are handed out by
   RG Digital: plugin repositories, clients' developers. Reading may need a token; publishing always does.
2. **An image registry of our own:** Docker's `registry` image, a second Coolify service on the same server, with a
   volume and a domain over HTTPS (for example `registry.rg-digital.dev`). SHADE's images live there, tagged by version
   (`1.4.0`) and channel (`stable`). Each client's Coolify app pulls from it with a read-only token.
3. **A self-hosted GitHub Actions runner** on the same server, registered for the `shadehq-dev` organisation, so jobs cost
   no GitHub minutes. It runs in its own container or user account (better: a small separate virtual machine), never
   loose on the host next to Coolify, because building images needs Docker access. Only for private repositories:
   anyone's pull request on a public repository could run code on it.
4. **What runs in CI, and when:**
   - Pull requests: typecheck, lint and the unit tests on the runner. The full Postgres suite and Playwright run
     locally before merging, as now.
   - Merges to `main`: the full suite and Playwright on the runner.
   - A release tag (`v1.4.0`): build the images once, push them to the registry, publish the SDK to Verdaccio.
5. **Releases reach clients in waves** (0017): our demo instance first, then a few clients, then everyone, each Coolify
   app moving to the new tag; a database backup before migrations run.
6. **When the repositories go public** (0023 allows it), their CI moves to GitHub's own runners, free for public
   repositories, and the self-hosted runner stays for building and publishing.

## Consequences
- RG Digital's server holds three more services; they go in its backups (Verdaccio's storage, the registry's volume)
  and its monitoring. If the server is down, releases wait; running client instances are not affected, since they
  already have their image.
- Plugin repositories and the workspace install the SDK from Verdaccio (`.npmrc` with the registry and a token);
  `shade-plugin init`'s `package.json` changes from the workspace link to a version once the SDK is published.
- A client who leaves gets the image and the packages they use as files (0043, point 6), so they never depend on our
  registries.
- The GitHub workflows change `runs-on` to the runner's label and run less per push.
- The second architecture review (October 2026, step 8) did what it could before this decision:
  - **CI for every repository**: shade-site, the three plugins, the workspace and the docs have a workflow like
    SHADE's. The site's and the plugins' check out the SHADE workspace with their own commit in it (they install only
    there) and run the workspace's checks plus their own browser tests; they need a repository secret,
    `SHADE_WORKSPACE_TOKEN` (a token that may read the shadehq-dev repositories). They run once Actions runs again; with
    this decision they move to the runner (`runs-on`).
  - **Locking**: the workspace's `pnpm-lock.yaml` locks the site and the plugins (their CI installs with
    `--frozen-lockfile` from it). Lockfiles of their own come with published packages, when they stop being
    `workspace:*`.
  - **A slimmer site image**: the runner installs only the site's dependencies and those of the SHADE packages it
    uses, not the admin's, the API's or the plugins' (2.1 GB to 1.7 GB). Copying the site out on its own (`pnpm deploy`) waits for
    published packages: the plugin SDK still reaches into SHADE's own files by relative path.
  - The base images are pinned to digests.

## Revisit when
- The server can't carry builds next to the instances (then a separate build server, or GitHub's paid minutes).
- The SDK and packages become Apache-2.0 and standalone (0023, point 5): public npm may then be simpler than Verdaccio.
