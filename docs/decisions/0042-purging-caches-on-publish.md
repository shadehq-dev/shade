# 0042 — Purging frontends' HTTP caches on publish

**Status: Accepted** (11 November 2026; proposed the same day). To be built. Builds on [0017](0017-frontends-and-the-rendering-core.md) (point 6: the
site is static, a CDN in the client's own account is optional; other frontends and their build hooks),
[0013](0013-website-editing-is-an-official-plugin.md) (the rebuild target and the site's builds),
[0012](0012-drafts-schedules-reviews-and-releases.md) (scheduled publish and releases),
[0010](0010-services-shade-gives-plugins.md) (point 22: the cache of plugin routes),
[0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 (the queue) and [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md).
It amends 0017 (point 6) and 0010 (point 22) in the pull request that builds it.

## Context
When a frontend sits behind a CDN or a reverse proxy, a published change can stay hidden until the cached copy
expires. What exists today:

- **One rebuild per burst.** Every change visitors see calls `ctx.rebuild.request(reason)`: publish, unpublish and
  delete of a collection with a public API, a save in one without drafts, media used on a published page, the site
  settings, a plugin switched on or off (`shade/features/entries/server/collections.ts`, `media/server/media.ts`,
  `settings/server/settings.ts`, `plugin-manager/server/plugins.ts`). Scheduled publishes and releases run the same
  publish services; a release defers the requests until its transaction commits (`publishing/server/deferred.ts`).
  The website plugin asks with `requestRebuild` for the theme, its parts and redirects. The trigger
  (`shade/features/publishing/server/rebuild-trigger.ts`) gathers them for `REBUILD_DEBOUNCE_MS` (30 s), at most
  `REBUILD_MAX_WAIT_MS` (2 min), then calls every other frontend's build hook (`frontends.ts`, `rebuildFrontends`)
  and each plugin's rebuild target. A burst carries text reasons only, not paths.
- **Build reports.** The website plugin keeps a row per build hook call; the site runner reports back
  (`build.report`, `reportBuild` in `plugins/website/server/builds.ts`). Another builder does not, and the admin shows
  "Sent to the builder". Other frontends have no report at all, only `last_rebuild_*` from the hook call.
- **Paths.** `publicAddresses` (`shade/features/paths/server/addresses.ts`) knows each entry's own addresses, and
  `followPublicPaths` (`moves.ts`) the moves. It does not know which other pages show an entry (loops, navigation,
  the footer, data sources).
- **Headers today.** Site pages: `public, max-age=0, must-revalidate`; `/_astro/*` and `/media/*`
  `public, max-age=31536000, immutable` (`site/Caddyfile`, `packages/astro/src/static-host/files.ts`). Uploads:
  immutable, with a new key whenever a file is replaced (`apps/api/src/http/middleware/uploads.ts`, `media.ts`). The
  content API's core routes (`apps/api/src/routes/content.ts`, `http/controllers/content.ts`) set no `Cache-Control`
  and no `ETag`, and need a read token; plugins' read models send `no-store`. Plugin public `GET` routes may declare
  `cache` (up to a day); SHADE sets `public, max-age=…` and drops the plugin's own cache headers
  (`apps/api/src/http/plugin-answers.ts`). Islands are `private, no-store`.
- **Outgoing webhooks** (`shade/features/webhooks/server/webhooks.ts`) carry plugins' events to addresses admins
  choose. Core's `entry.published` is an event inside SHADE, not a webhook.
- **Nothing purges.** No code calls a CDN. The docs say a rebuilt page shows at once behind a CDN; that holds only
  while the CDN keeps the origin's `max-age=0` for pages.

So the real gaps are: a CDN told to keep pages longer than the origin says, a plugin route cached for up to a day,
and a deleted image or erased page left on a CDN for as long as it keeps it.

## Decision
1. **A purge is one more step of the rebuild burst.** No new call sites: whatever asks for a rebuild asks for a
   purge. That covers publish, unpublish, delete, scheduled publishes, releases, media used on a published page, site
   settings, plugins switched on or off, and the theme, parts and redirects.
2. **A purge target** is a cache in front of something SHADE serves. Admins add it in the settings, beside the
   frontends: a name, a driver, the driver's settings and a token. Three kinds, each with its own moment:
   - **SHADE's own site**: purged **after the build reports `succeeded`**, never on the hook call. Purging earlier
     would let the CDN fetch the old page again. With a builder that does not report, SHADE does not purge, and the
     settings say so.
   - **Another frontend** without a build hook (rendered on request): purged when the burst fires. One with a build
     hook: purged **after its builder reports the build `succeeded`**, as SHADE's own site is, so every frontend
     stays in line. Core's frontends get the report the website plugin's site has: the builder calls a report route
     for its frontend with a build token (`build.report`, the action build tokens already hold), and the admin shows
     the build's outcome beside `last_rebuild_*`. A builder that does not report gets no purge, and the settings say
     so.
   - **The API's public role** (plugin public routes with `cache`): purged by tag when the burst fires.
3. **Everything for a site, a tag for the API.** A site target purges everything on its host: a change shows on
   pages SHADE cannot list, and after a full build every page may differ. The API target purges the tag
   `shade-routes`, which SHADE adds to every cacheable plugin answer in the header its driver names (`Cache-Tag` or
   `Surrogate-Key`). SHADE does not purge single paths.
4. **Headers.**

   | Answer | Today | Proposed |
   | --- | --- | --- |
   | Content API, core routes | none set | `private, no-store` |
   | Content API, read models | `no-store` | unchanged |
   | Plugin public route with `cache` | `public, max-age=…[, stale-while-revalidate=…]` | unchanged, plus the tag |
   | Plugin's own `Cache-Tag`, `Surrogate-Key` | passed on | dropped, as its other cache headers |
   | Site pages | `public, max-age=0, must-revalidate` | unchanged; with a purge target, `CDN-Cache-Control: public, max-age=86400` (Caddy builds only) |
   | `/_astro/*`, `/media/*`, uploads | immutable, a year | unchanged: their names change with their contents |

   The content API is build traffic behind a token, so it is never cached and never purged.
5. **Drivers in core, as email and payments have.** `features/publishing/server/purge/`: Cloudflare (by zone),
   Fastly (by service), Netlify (by site) and a **purge webhook**: a signed POST, as outgoing webhooks are signed, for
   a reverse proxy or a script of the operator's. Each CDN driver calls its own fixed API host. A trusted plugin may
   add a driver later through the same registry; not in the first pull request.
6. **The token lives with the target**, sealed with the vault as provider secrets are
   (`shade/features/providers/server/settings.ts`). Only `settings.update` sets it; it is shown masked, never
   returned, never in a plugin's context, never in a log line. The settings ask for the narrowest token the CDN has
   (Cloudflare: purge on one zone). Changes are audited as `settings.update`.
7. **Sent on the queue.** Each target gets a `publishing.purge` job (0003 point 8) with retries after 1, 2 and 4 minutes,
   through the outbound rules (`kernel/post-webhook.ts`: https, public addresses, no redirects). At most one purge per
   target a minute; a later burst merges into the waiting job. The outcome is kept on the target (`last_purge_*`); a
   failure goes to the error log as `purge: <name>` (0019) in SHADE's words, never the CDN's answer.
8. **Clear cache now**, beside Rebuild now, for team members with `rebuild.trigger`. It purges every target at once.

## Rejected alternatives
- **Purging paths from the paths registry.** It knows an entry's own address, not the list pages, menus and footers
  that show it; a missed page stays stale with no sign of it.
- **Purging on publish, before the build.** The CDN fetches the old page again and keeps it.
- **A plugin per CDN.** Every instance behind a CDN would need a plugin for a core step, and the token would sit in
  a plugin's settings. Drivers in core follow email (`brevo`, `smtp`) and payments (`mollie`).
- **Short lifetimes instead of purging.** That is today. It works while the CDN keeps them; purging also removes an
  erased page or a deleted image.
- **Caching the content API at the edge.** It needs a token and is build traffic; a cached answer could reach anyone.
- **The token in the server's environment.** Each client brings their own CDN account; admins set it per target.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A leaked CDN token changes the zone | The narrowest token is asked for; sealed with the vault, masked, set by admins only, audited | to be built |
| The token or the CDN's answer in a log or the admin | Errors in SHADE's words only; tokens redacted from log lines | to be built |
| A purge before the build is live re-caches the old site | Site targets purge only on a `succeeded` report | to be built |
| A public route purging the CDN without end | Purges ride the bursts; `requestRebuild` needs `rebuild.request`; one purge a minute per target | `shade/test/features/publishing/server/rebuild.test.ts` (the first two); the limit to be built |
| A plugin tagging its answers to dodge or force purges | The plugin's `Cache-Tag` and `Surrogate-Key` dropped; SHADE sets the tag | to be built (in `apps/api/test/http/plugin-answers.test.ts`) |
| A content API answer cached and served to anyone | `private, no-store` on every content API answer; the token is required | to be built |
| A purge webhook sent to an internal address | The outbound rules: https, public addresses, the address pinned, no redirects | `shade/test/kernel/post-webhook.test.ts` |
| An erased page or deleted image kept on a CDN | Everything purged after the next build; Clear cache now | to be built |

## Consequences
- A published change shows behind a CDN within the burst plus the build, not when the cache expires.
- With a purge target, a CDN may keep pages for a day: fewer requests reach the server.
- Nothing changes for instances without a CDN, or for Cloudflare Pages and Netlify, which serve each deploy fresh.
- Every frontend with a build hook reports its builds (a report route and a build token per frontend), so purges
  follow the build for all of them, not only SHADE's own site.
- New: build reports for core's frontends, the purge targets table with `last_purge_*`, one queue, four drivers, a settings screen, the tag header.
- Docs: the static hosts page and the publishing guide say when a page shows, with and without a purge target.

## Answered (11 November 2026)
Dimitri accepted every proposed answer on 11 November 2026, except question 3: other frontends with a build hook report their builds and are purged after them, as SHADE's own site is, so every frontend stays in line (point 2).

1. **Core or plugins?** [Core, with drivers, as email and payments: Cloudflare, Fastly, Netlify and a purge webhook.]
2. **Everything or paths?** [Everything on the site's host after each build; one tag for the API's plugin routes.]
3. **Other frontends with a build hook:** let their builders report (`build.report`) so SHADE purges after? [Yes: they report with a build token and are
   purged after `succeeded`.]
4. **Pages kept a day at the CDN** when a purge target is set (`CDN-Cache-Control`, Caddy builds only)? [Yes.]
5. **Media behind a CDN** at `STORAGE_PUBLIC_BASE_URL`: purge a deleted file's address? [Yes, by URL, when that
   address is a purge target; erasure (0018) needs it.]

### Delayed or declined, and why
- Changed from the proposal: other frontends with a build hook report their builds and are purged after them (question 3).
- Declined: purging single paths. The paths registry cannot tell which lists, menus or footers show an entry, and a page left stale is worse than a full purge.
- Declined: a plugin per CDN. The drivers are small and their tokens need the vault, as email and payments do.
- Limited: pages kept a day at the CDN (`CDN-Cache-Control`) only for Caddy builds with a purge target; other hosts set their own caching.

## History
- 11 November 2026: proposed.
- 11 November 2026: accepted by Dimitri.
