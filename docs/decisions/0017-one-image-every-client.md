# 0017 — One image for every client, updated from a registry

**Status: Accepted, amended by [0043](0043-headless-core-hosted.md), [0044](0044-installed-plugins.md), [0058](0058-core-keeps-the-node-tree.md)**

**Amended by** [0043](0043-headless-core-hosted.md) (point 5: a private registry, run by RG Digital) and [0044](0044-installed-plugins.md) (clients get plugins, installed per instance and updated on their own; "clients never get code of their own" no longer holds). [0046](0046-release-infrastructure.md) (proposed) moves the registries and the build to RG Digital's own server.
[0058](0058-core-keeps-the-node-tree.md) (proposed; "Database changes across every client": a release whose migration
converts stored data in place ships a tested rollback script, and rolling back runs it with the new image before the
previous one starts; the previous image does not run on the converted database by itself).

**Since then** (18 October 2026): `apps/site/runner/runner.mjs` and the site image → the shade-site repository ([0047](0047-site-as-a-frontend.md)).

Builds on [0005](0005-one-server-per-client.md): each client still has their own server and database.

## Context
Clients never get code of their own: plugins bring collections and blocks, and everything else is settings,
theme, custom CSS and content. Coolify built each client from GitHub, which ties updates to GitHub and builds
the same code once per client.

## Decision
- **Every client runs the same images** (admin+API, site) at some version. A client is the image version,
  their database, and their environment variables.
- **No client branches or client repositories.** The per-client config file goes away.
- **Build once:** CI runs the tests, builds the images and pushes them to a container registry with a version
  tag (`1.4.0`) and a channel tag (`stable`).
- **Clients pull:** each client's Coolify app is a Docker Image app pointing at the registry; CI triggers it
  through Coolify's deploy webhook. The registry can be GitHub's, Docker Hub or self-hosted; moving off GitHub
  changes one setting.
- **Waves:** our demo instance first, then a few clients, then everyone, checking health between waves.
- **Pinning:** a client can stay on a fixed version and move up later.
- **The site rebuilds after an update**, so new block code reaches the static pages.

## Database changes across every client
- A database backup is taken before migrations run; the last few are kept.
- Releases only add tables and columns; removals happen a release later, so the previous image still runs on the
  new database and rolling back is safe.
- A failed health check stops the wave and keeps the previous version.
- CI runs every migration against a full instance with all plugins on and realistic content.

## Automation grows with the number of clients
A handful: the `stable` tag and the webhook. Tens: a release script deploying in waves through Coolify's API.
Many: a page listing every client's version, health and pinned state.

## Consequences
- Takeover stays possible: a developer can build the same images from source and run them without our servers.
- Release cadence and how clients hear about updates (release notes in the admin) are decided later.

Sources: https://coolify.io/docs/applications/deployments/docker-image,
https://coolify.io/docs/applications/sources/github/actions

## Implemented (October 2026)
- **The site image builds its own content** (Dockerfile target `runner`, `apps/site/runner/runner.mjs`, Dimitri's choice). One image holds the code for every client. On start and on every `POST :8081/rebuild` (the CMS's deploy webhook, with a token), it runs the Astro build against the client's CMS into a new folder, then switches the `current` link in one step. Caddy serves it; the site's Node server of that build handles islands and previews. Builds queue one at a time, and the newest two are kept.
- Tried against a real CMS (the site tests' seeded one): the start and rebuild builds, the switch, media and PDFs copied in, an island rendered in a browser, the token refused or accepted, a failed build reported on `/health`.
- **Not yet:** the registry pipeline (pushing versioned images, waves, backups before migrations). Dimitri chose to wait with it.

