# 0046 — Releases from RG Digital's own server: package registry, image registry, build runner

**Status: Proposed** (October 2026). Draft for Dimitri to edit. Amends [0017](0017-one-image-every-client.md) (where
the images live and who builds them) and fills in where the plugin SDK and packages of
[0044](0044-installed-plugins.md) are published.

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
   own domain over HTTPS (for example `packages.rg-digital.dev`). It publishes `@shadecms/plugin-sdk`, later the
   framework packages, and the official plugin packages' npm parts if they have any. Accounts or tokens are handed out by
   RG Digital: plugin repositories, clients' developers. Reading may need a token; publishing always does.
2. **An image registry of our own:** Docker's `registry` image, a second Coolify service on the same server, with a
   volume and a domain over HTTPS (for example `registry.rg-digital.dev`). SHADE's images live there, tagged by version
   (`1.4.0`) and channel (`stable`). Each client's Coolify app pulls from it with a read-only token.
3. **A self-hosted GitHub Actions runner** on the same server, registered for the `shadecms` organisation, so jobs cost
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
- What the second architecture review (October 2026, step 8) left for this decision, because it needs published
  packages or a runner:
  - **CI for every repository**: shade-site, the three plugins, the workspace and the docs have no workflow. Each
    gets one on the runner: typecheck, lint, tests, and its browser tests against SHADE's test CMS.
  - **Lockfiles per repository**: shade-site and the plugins depend on SHADE's packages as `workspace:*`, so they
    install only inside the workspace. With the packages on Verdaccio they pin versions and lock on their own.
  - **A slim site image**: the site's runner image copies and installs the whole workspace; with published packages
    it installs `@shadecms/site` alone (`pnpm deploy`).
  Done already, without this decision: the base images pinned to digests, and the workspace checking the site and the
  plugins' admin screens (`pnpm typecheck`).

## Revisit when
- The server can't carry builds next to the instances (then a separate build server, or GitHub's paid minutes).
- The SDK and packages become Apache-2.0 and standalone (0023, point 5): public npm may then be simpler than Verdaccio.
