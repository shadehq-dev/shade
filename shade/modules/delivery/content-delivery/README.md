# Publishing

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Publishing and preview

What [Publishing and preview](https://docs.shadehq.dev/guide/publishing/publishing) in the docs is made of in the code, and its tests.

### Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the delivery module’s actions `rebuild.*`
  and `build.report` (only a build token’s, `tokenOnly`) (`defineModulePermissions`), gathered in
  `shade/exports/permissions.ts`.
- **Code:** `shade/modules/delivery/content-delivery/`
  - `server/rebuild-trigger.ts`: `createRebuildTrigger({ db, debounceMs, maxWaitMs, context, network, onError })` →
    `RebuildTrigger` (`request(reason, actorId)`, `flush()`). One per API process, exposed to services as `ctx.rebuild`.
    `network` gives tests stand-ins for the network (`OutboundSeams`: a resolver, a dial, the connection).
    In maintenance mode (decision 0004 point 14) it calls no build hook: what was asked is kept and asked for once when this
    container leaves maintenance (`onMaintenanceChange`, `kernel/maintenance.ts`); tested in
    `test/modules/delivery/content-delivery/server/rebuild-trigger.test.ts`, which also covers the debounce and its cap, one rebuild at a time, the system actor never stored as requester, a target's own requests dropped and a throwing target not stopping the others.
  - `shared/frontends.ts`: `FrontendInput` saves a build hook only over https, with no exception, by
    `buildHookProblem` (`shared/build-hooks.ts`, browser-safe: also the admin form's check in
    `admin/components/FrontendsCard.vue`, and `postWebhook`'s, so the three never disagree); the mask sent back keeps
    the stored hook, which `updateFrontend` checks by the same rule. `Frontend.buildHookProblem` tells the form
    about a plain-http hook stored before the rule (it still loads; its rebuild fails).
  - `server/frontends.ts`: `rebuildFrontends` calls every frontend's build hook through `postWebhook`
    (`shade/kernel/post-webhook.ts`), with the breaker owner `content-delivery` (decision 0018 point 13): while a hook's host keeps
    failing the rebuild fails at once with SHADE's words instead of waiting for its timeout. `postWebhook` goes out through `guardedFetch`
    (`shade/kernel/outbound.ts`, the way out modules use, see [Network](https://docs.shadehq.dev/developers/network)): https only,
    every address the host resolves to public, the connection pinned to the address checked, 10 seconds and 5 MB at
    most; a redirect is a failure, never followed, whose words (`buildHookRedirectMessage`, `shared/build-hooks.ts`,
    also the website module's through `callBuildHook`) give only the scheme and host of its `Location`, resolved against the
    hook's own address, and ask for the address to be updated; without a readable `Location` they say only "a
    redirect". The rebuild trigger puts every failed build hook in the error log (`rebuild: <frontend>`, and a failed
    rebuild target as its module's), and the admin shows the sentence in Dutch through `serverMessage`'s patterns
    (`apps/admin/app/utils/api-error.ts`). It has no exception for internal addresses: the site
    runner's `/rebuild` is the website module's build hook, called through `moduleFetch`, never a frontend's.
  - **One build-hook path** (decision 0016, batch ES5): `server/build-hooks.ts` and `server/build-hooks.sql.ts`
    (`build_hook_deliveries`, a frontend's or a module's per row). Every call of a build hook goes through
    `deliverBuildHook`: a `pending` row with the burst's reasons and who asked, the call, then `sent` or `failed` written
    with the kernel's `settleDelivery` only while it is still `pending` (`BUILD_HOOK_TRANSITIONS`). The core schedule
    `content-delivery.build-hooks.sweep` fails a call still `pending` a minute later (`sweepBuildHookDeliveries`, on the
    kernel's `sweepDeliveries`: SHADE stopped during it). A builder's report goes on its owner's calls made before the
    build started (`settleBuildReport`). The retention kind `build-hook-deliveries` (90 days, at least 7) keeps each
    owner's newest call. For modules (SDK, server entry): `callBuildHook` (`shade/modules/packages/packages/server/build-hooks.ts`,
    through `moduleFetch`, with the site runner's `/rebuild` exception), `listBuildHooks` (the module's own calls) and
    `reportBuildHooks` (`build.report`, audited). The site's builds screen, Rebuild now and the site runner's report
    route are the website module's (`server/builds.ts`).
  - `server/public.ts`: `getPublicSite` and `readModuleModel` (the content API's site and modules' read models), and
    `siteWords`: the site data's `words` (`PublishedSiteWords`, batch ES2b), core's `site.*` texts (`shade/locales`) in
    the site data's language with ES2's fallback, which the frontend packages show as given (the skip link, the
    widgets' own words, the consent banner, an embed's notice); tested in
    `shade/test/modules/delivery/content-delivery/server/public.test.ts` (German from a `de.json` fixture). The
    preview links and the page read models are the website module's (`server/preview.ts`, `server/read.ts`).
  - `server/read-api.ts`: modules' read models (the manifest part `read`, decision 0012 point 32). A module named like
    one of core's read segments (`CORE_READ_SEGMENTS`: `site`, `media`, `data`, `collections`, `module-sites`,
    `openapi.json`) serves none, and core's site keys are never a module's. A read model runs as the module's reader
    (`moduleReader`) in a read-only transaction, its `ctx.db`: core runs `select 1` right after
    `SET TRANSACTION READ ONLY`, before the read model's first statement, so that one can't turn writes back on. Its own
    answer is sent with its status only for a 2xx or 4xx of an allowed type, with its own headers. An untrusted module
    reads one by its path (`shade.content.read('/website/pages')`).
  - The preview part (`shade/modules/content/preview`): `shared/preview.ts` (`PreviewTokenPayload`, `PreviewLink`; the canvas
    protocol, editor ↔ canvas, is `@shadestack/tree/canvas`) and `server/preview.ts` (`signPreviewToken`, `verifyPreviewToken`,
    `PREVIEW_TOKEN_TTL_SECONDS`, `createPreviewToken`, `readPreviewToken`, behind `server/index.ts`); the read API asks it
    for `PUBLISHED_ONLY`.
  - `admin/components/FrontendsCard.vue`, `admin/locales/{en,nl}.json` (`contentDelivery.frontends.*`).
- **Wiring:** `apps/api/src/bootstrap/runtime.ts` creates the trigger lazily (falls back to a logging stub if it cannot
  be created) and flushes it in `close()`; `apps/api/src/server.ts` calls that on shutdown (SIGTERM, SIGINT).
  `apps/api/src/http/context.ts` puts it on the request context.
- **API routes:**
  - The builds, Rebuild now, page and theme previews are the website module's routes
    (`/api/packages/website/builds`, `/pages/:id/preview`, `/theme/preview`; Website module).
  - `GET /api/v1/content/website/preview?token=…` (read or build token): the website module's read model, served by
    `controllers/content.ts` under the module's prefix.
  - The builder's report: the website module's `POST /api/packages/website/builds/report` (build token).
- **Site:** `site/src/pages/preview.astro` (a saved draft), `site/src/pages/preview/canvas.astro` and
  `site/src/scripts/canvas.ts` (starts `connectCanvas` from shade-frontend's `packages/client/src/canvas.ts`), `site/src/lib/shade.ts` (sdk client with `SHADE_API_TOKEN`).
- **Runner:** `site/runner/runner.mjs` (`createBuildQueue`, `tokenMatches`, `astroCli`; env `SITE_DIR`,
  `SITE_BUILDS_DIR`, `SITE_REBUILD_TOKEN`, `SITE_CONTROL_PORT` (8081), `SITE_SERVER_PORT` (4321),
  `SITE_KEEP_BUILDS` (2), `SITE_MEDIA_CACHE` (`<builds>/media-cache`, media kept between builds)),
  `site/Caddyfile.runner`, `site/Dockerfile` (target `runner`).
- To make a new change rebuild: call `ctx.rebuild.request(reason, ctx.actor.id)` after the transaction commits.
- The entries' rebuilds (decision 0014): `server/rebuild-events.ts`, a durable subscriber of the entries' events
  (`content-delivery.rebuild`), asks for them on the worker: unpublish, delete of a live entry, a save without drafts, and a
  publish of a collection without addresses. A publish with addresses is asked for by paths once its moves are written
  (`paths/server/moves.ts`). Before a burst builds, the trigger follows every address (`followPublicPaths`), so the
  build reads an address index that says what the sources say after the burst's changes (a failed follow goes to
  `onError`; `test/modules/delivery/content-delivery/server/rebuild-trigger.test.ts`), then waits while a
  `paths.addresses.moved` delivery is under way (`pending`, at most its max wait), so a build never starts before the
  website's redirects of that publish (`test/modules/delivery/content-delivery/server/rebuild-events.test.ts`).
- With more than one worker (`--scale worker=2`), each has a trigger of its own and the deliveries are shared out between
  them, so a burst would build once on each. The API's trigger takes the rebuild lease (`lease`, `kernel/rebuild-lease.ts`):
  only the worker that holds it claims the `content-delivery.rebuild` and `paths.moves` deliveries (the queues'
  `claimsHere`). The runtime gives the lease back as it closes (`releaseRebuildLease`), and a worker that stops
  answering loses it 30 seconds after its last renewal; either way another takes over
  (`test/modules/delivery/content-delivery/server/rebuild-workers.test.ts`, `test/kernel/rebuild-lease.test.ts`,
  `apps/api/test/bootstrap/runtime.rebuild.test.ts`). The admin container's own requests (settings, media, a module
  switched, a publish of many) still go to its own trigger.
- **Scheduled publish, review requests and releases** (decision 0008) are the editorial module's (`shade-plugin-editorial`,
  batch E4, 19 November 2026): their tables, services, routes and screens left core. Core keeps what they stand on:
  drafts, versions and publish (`entries`), `publishMany` (several entries live at once, all or nothing), the kept
  versions registry (`versionsAwaitingPublish`, the manifest part `keptVersions`), version-set previews (below) and the
  admin's slots beside the editor's publish button (`entryActions`, `entryChips`, `entryColumns`, `panels`).
- **Other frontends** (decision 0016): `shared/frontends.ts` (`FrontendInput`, `Frontend`), `server/frontends.sql.ts`
  (`frontends`: name, origin, build hook and the builder's last report; its last rebuild is its newest finished call in
  the build hooks' log), `server/frontends.ts`
  (`listFrontends`, `createFrontend`, `updateFrontend`, `deleteFrontend`, `frontendOrigins`, `rebuildFrontends`).
  `updateFrontend` locks the row and refuses a change over a newer one (`baseUpdatedAt` against `updated_at`,
  which only an admin's change sets, never a rebuild's outcome; CONFLICT `common.errors.changedMeanwhile`).
  `createRebuildTrigger` calls `rebuildFrontends` with every rebuild, also when the site itself has no webhook; a
  database that fails there goes to its `onError` (never "no frontends"), and the modules' rebuild targets still run. The
  account API's CORS rules (`apps/api/src/routes/account.ts`) accept the site's origin (the Site URL setting, `Runtime.siteOrigin()`) and the
  frontends' origins (`Runtime.frontendOrigins()`), both kept in memory until a change is announced on the `site`
  channel, which every create, update and delete of a frontend does, or the 60-second safety re-read
  ([Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling)). Routes `/api/frontends` (`controllers/frontends.ts`); admin
  `admin/components/FrontendsCard.vue` on the settings page. A frontend's builder reports its builds with a build
  token (`reportFrontendBuild`, `POST /api/frontends/:id/builds/report`, `controllers/purge-targets.ts`), kept as
  `last_build_*` and shown on the card beside the last rebuild. A frontend may name its preview route
  (`preview_path`, *Preview address*), where core's previews go, and its *Links page* (`links_path`): SHADE's signed
  links land on `<origin><linksPath>?owner=…&purpose=…&token=…` when a frontend declares one (the first by name when
  several do; `registerLinkLanding` in `server/frontends.ts`, decision 0002 point 21.8), else on SHADE's own page.
- **Core previews of entries and version sets** (C14, built in T1; decisions 0012 point 31 and 0016 point 3; sets batch
  E4 point 4): `shared/previews.ts` (`CreatePreviewInput`, `CreateEntryPreviewInput`, `CreateSetPreviewInput`,
  `PreviewLinkResult`, `PreviewShare`, `ContentPreview` with `kind` `entry` or `set`, `ContentPreviewQuery`),
  `server/previews.sql.ts` (`preview_shares`: share links, never their token; an entry's by `collection`, `entry_id`
  and `version_id`, a set's by `plugin` and `subject`), `server/preview-sets.ts` (who gives version sets: the manifest's
  `previewSets`, registered by `server/manifest.ts`), `server/previews.ts`:
  - `createEntryPreview` (a team member signed in with `content.read`, the step `content.preview.make` (never the AI or a
    token) and the read action of the entry; a
    collection with a public API and drafts) signs core's token
    (`PreviewTokens.signCore`, preview part) for `<origin><previewPath>?token=…`: 10 minutes, or `shareHours` (1 to
    168) for a share link kept in `preview_shares`. Audited as `content.preview`.
  - `createSetPreview(ctx, { subject, frontendId?, locale?, shareHours? })` (SDK, experimental): the same for one of
    the context's module's version sets (the editorial module's releases), read from its `previewSets` as the maker first.
  - `readContentPreview` (`GET /api/v1/content/preview`, read token): verifies the token, a share not revoked, the
    frontend still previewing, and its maker (`readingActorOf`, team) still active; then reads as the maker, so
    their role, custom role and field rules apply now (`previewEntryVersion`, entries). A set is asked of its owner
    again, as the maker in the module's context (null, or the module off: the expiry message), and gives its items'
    versions and what it unpublishes; FORBIDDEN as the maker becomes the expiry message (UNAUTHORIZED).
  - `listPreviewShares` (the newest 100, an entry's), `listSetPreviewShares(ctx, subject)` (SDK, a module's set's),
    `revokePreviewShare` (its maker, or the collection's update action, and for a module's set the module in its own
    context after its own manage check; SDK, experimental;
    audited as `content.preview.revoke`), `previewFrontends` (for the button), `previewLinkFor` (a module's own token
    at a frontend's preview route; SDK, experimental).
  - Routes: `POST /api/collections/:slug/:id/preview`, `DELETE /api/previews/shares/:id` (session only); `GET
    /api/previews/frontends`, `GET …/preview-shares` (`controllers/previews.ts`). Admin: `admin/components/PreviewButton.vue`
    in the entry editor's bar, next to Publish: `admin/entry-editor.ts` plugs `EntryPreviewButton` into the editor
    (an `EntryEditorPart`), which shows it for a saved entry of a collection with drafts and a public API. The token is in the query string, which the request log, the error log and spans never keep.
- **Purging caches in front** (decision 0016 point 11): `shared/purge-targets.ts` (`PurgeTargetInput`, `PurgeTarget`,
  the fronts, drivers and error words), `server/purge-targets.sql.ts` (`purge_targets`: the driver's settings, the
  sealed token, what waits in `pending` and `last_purge_*`), `server/purge/` (the drivers: `cloudflare.ts`,
  `fastly.ts`, `netlify.ts`, `webhook.ts`, all through `send.ts`'s `postPurge` on `guardedFetch`; each CDN driver
  cites the provider's documentation beside its requests), `server/purge-targets.ts` (the services,
  `queuePurges` merging into one `content-delivery.purge` job per target at most once a minute, the queue). The moments: the
  rebuild trigger's `purgeAfterBurst` (the API, frontends without a build hook), the event
  `content-delivery.build.succeeded` (`reportFrontendBuild`, and the website module's `purgeSiteCaches` after a `succeeded`
  report), the event `media.file.deleted` (a deleted file's address), `clearCachesNow`; the purge hears both events
  as durable subscribers. Routes `/api/purge-targets` (`controllers/purge-targets.ts`, which also reads whether
  the request came through a CDN for the "no purge" warning); admin `admin/components/PurgeTargetsCard.vue` on the
  settings page (admins), and **Clear cache now** on the website module's Builds screen. The API tags cacheable module
  answers `shade-routes` (`apps/api/src/http/module-answers.ts`) and answers the content API `private, no-store`
  (`routes/content.ts`).
- **What asks for a rebuild** (decision 0016 point 11.1): publish, unpublish and delete in a collection with a public
  API and a save in one without drafts (`server/rebuild-events.ts`), media used on a published page
  (`media/server/media.ts`), the site settings (`settings/server/settings.ts`), a module switched on or off
  (`packages/server/modules.ts`), and the website module's `requestRebuild` for the theme, its parts and
  redirects. Scheduled publishes and releases run the same publish services; a release defers its requests until its
  transaction commits (`server/deferred.ts`). The trigger gathers them for 30 seconds, at most 2 minutes
  (`REBUILD_DEBOUNCE_MS`, `REBUILD_MAX_WAIT_MS`); a burst carries text reasons only, not paths. Every purge rides the
  same burst, so there are no other call sites.
- **Cache headers** (decision 0016 point 11.4): site pages `public, max-age=0, must-revalidate`; `/_astro/*` and
  `/media/*` `public, max-age=31536000, immutable` (`site/Caddyfile`, shade-frontend's
  `packages/astro/src/static-host/files.ts`); uploads immutable, with a new key whenever a file is replaced
  (`apps/api/src/http/middleware/uploads.ts`, `media.ts`); the content API (`apps/api/src/routes/content.ts`,
  `http/controllers/content.ts`) `private, no-store` with a read token required; modules' read models `no-store`; a
  module public `GET` route that declares `cache` (up to a day) `public, max-age=…[, stale-while-revalidate=…]`, with
  the module's own cache headers, `Cache-Tag` and `Surrogate-Key` dropped and both tag headers set to `shade-routes`
  (`apps/api/src/http/module-answers.ts`); islands `private, no-store`. Caddy's `CDN-Cache-Control: public,
  max-age=86400` for site pages with a purge target is not built: it waits for a site setting, since the site's Caddy
  can't know a target exists without one. Outgoing webhooks (`shade/modules/webhooks/webhooks/server/webhooks.ts`) carry
  modules' events; core's `entry.published` is an event inside SHADE, not a webhook.
- **Purge targets in detail** (decision 0016 points 11.2 to 11.9; built 14 November 2026, Fastly and Netlify on 17
  November 2026):
  - What a target is in front of (`fronts`): `site`, `frontend` (with its frontend; removed with it), `api` or `media`
    (the files' public address, `STORAGE_PUBLIC_BASE_URL`). A media target purges a deleted file's address when media
    deletes a stored file (`media.file.deleted`: forever from the trash, by retention through the orphans job, or
    replaced); Clear cache now purges a media target's whole host. The target's `cdn_id` (`cdnId`; `zone_id` until 17
    November 2026) holds the CDN's id of what is purged: the zone, the service or the site.
  - **Cloudflare** (by zone): `api.cloudflare.com/client/v4/zones/<zone>/purge_cache` with the target's API token
    (Zone › Cache Purge), one kind per call (`hosts`, `tags`, `files`), at most 30 values a call, only
    `success: true` counted as done. "Everything on its host" is Cloudflare's purge by host, not the whole zone.
  - **Fastly** (by service): a token in `Fastly-Key` with only `purge_select` and `purge_all`; everything is
    `purge_all` on the service (Fastly has no purge by host, so a service with more domains is cleared whole), tags as
    `surrogate_keys` (at most 256 a call), URLs one a call as host and path, past 25 URLs the service purged whole.
    Never the soft purge: a stale copy may still be served, which erasure doesn't allow.
  - **Netlify** (by site, its Project ID): a personal access token as a bearer token at `api.netlify.com/api/v1/purge`;
    everything is `site_id` alone, tags as `cache_tags` (Netlify reads `Cache-Tag`), and a URL purges the site whole,
    since Netlify purges no single URL. The settings form says Netlify has nothing narrower than a personal token.
  - Fastly and Netlify purge hard, any 2xx done; their requests follow the providers' documented APIs, cited beside
    each request in `purge/fastly.ts` and `purge/netlify.ts`.
  - **The purge webhook**: signed with Standard Webhooks headers as outgoing webhooks are; its body
    `{ type: 'cache.purge', timestamp, data: { hosts, tags, urls } }`, at most 500 URLs a message; SHADE makes its
    signing secret and shows it once, as the Webhooks screen does, so it has no token field.
  - **The token** is sealed with the vault as provider secrets are (`shade/kernel/providers/settings.ts`),
    set only with `settings.update`, shown masked, never returned, never in a module's context or a log line; changes
    are audited as `settings.update`.
  - **Merging and the limit**: what waits is kept on the target (`pending`: everything, tags, URLs; past 2,000 URLs
    everything), with a counter so a purge clears only what it sent. One `content-delivery.purge` job per target, keyed
    by its id; a first try within a minute of the last purge waits for the minute. Retries after 1, 2 and 4 minutes; a
    breaker that is open waits without using a try.
  - **Outcomes** in SHADE's own words (`token`, `rejected`, `limited`, `answered`, `redirect`, `internal`,
    `unreachable`, `timeout`, `paused`, `secret`, `host`: no address to clear everything on) with the status, in `last_purge_*`; after the last try the error log
    gets `purge: <name>`. Calls go out through `guardedFetch` under publishing's breaker per host, whose
    `outside-service` alert covers a CDN that keeps failing (decision 0018 point 13).
  - **The site's moment**: the website module's report route calls `purgeSiteCaches(ctx)` (module SDK, server entry;
    needs `build.report`) after a `succeeded` report; core's frontends report at `POST /api/frontends/:id/builds/report`
    with a build token (`reportFrontendBuild`, 30 a minute per token).
  - **Send test purge** purges the tag `shade-purge-test`, which nothing carries, at once, and keeps the outcome.
  - **The "no purge" warning**: with no target, the settings card warns when the admin's own request came through a
    CDN (`CF-Ray`, `CDN-Loop`, `X-Amz-Cf-Id`, `Fastly-Client-IP`, `CDN-RequestId`).
  - **Clear cache now with no targets** queues nothing, audits nothing and answers `{ targets: 0 }`; the screens say no
    CDN caches are set and point to Settings › CDN caches.
### Tests

- `shade/test/modules/delivery/content-delivery/server/previews.test.ts` (Postgres): a draft in the published shape through a
  10-minute link pinned to its version, audited without the token; forged, module and expired tokens and a switched-off
  maker refused; share links of up to 7 days listed and revoked; a module's version set with what it unpublishes; no link
  without a frontend that previews or from a read token; a module's `previewLinkFor`. `apps/api/test/http/middleware/request-log.test.ts`:
  the token never in a log line. In the browser, SHADE's site (`site/e2e/preview.spec.ts`): the Preview link of the
  website module's theme draft, made as the admin's button makes it, shows the home page on the site's `/preview` in
  the draft's colours (`previewTheme`), while the site keeps the published theme; SHADE's site seed
  (`e2e/site-content.ts`) registers the site as a frontend with that preview route.
- `shade/test/modules/delivery/content-delivery/server/rebuild.test.ts`: `requestRebuild` asks for an editor's change with the
  module's name and one line of reason, needs `rebuild.request` in the uses of the module's own actor or of a service
  calling a module's route with its token, and refuses a read token and no actor. The builds' log, bursts, Rebuild now
  and build reports are tested in the website module.
- `shade/test/modules/delivery/content-delivery/shared/frontends.test.ts` (unit): the schema refuses a public `http://` build hook,
  accepts `https://` and refuses an internal `http://` address, the runner's `http://…/rebuild` included.
  `shade/test/modules/delivery/content-delivery/server/frontends.test.ts` (Postgres): the same rule on save; a plain-http hook stored before still loads with its
  problem and is refused when saved again with the mask; a stored hook that points inside is never called. `e2e/tests/frontends.spec.ts`: the form
  shows the refusal.
- `shade/test/modules/delivery/content-delivery/server/build-hooks.test.ts` (Postgres): the build hooks' one log: a rebuild's
  frontend calls kept with the burst's reasons, `sent` or `failed`; `pending` during the call and never marked sent
  once the sweep failed it; the sweep takes only cut-off calls; a builder's report goes once, on its owner's calls from
  before the build; the log goes with its frontend; retention keeps each owner's newest. `shade/test/kernel/deliveries.test.ts`:
  `sweepDeliveries` only on rows still in their claim.
- `shade/test/kernel/post-webhook.test.ts` (unit, on a local https server with a stubbed resolver, as `outbound.test.ts`;
  nothing leaves the machine): status only; a lookup that answers public first and internal second is refused, and a
  rebinding resolver is asked once, the connection going to the address checked; a redirect to an internal address is
  reported, never followed; a 301, 302 or 307 fails with the scheme and host only, never the path or query, a relative
  `Location` resolved against the hook, none or an unreadable one says "a redirect"; internal addresses never reached, written as IP or resolved, whatever the path, the site
  runner's `/rebuild` included; plain http, other schemes and user names in the address refused.
- `shade/test/modules/content/preview/server/preview.test.ts` (unit): tokens round-trip until expiry; tampered, foreign and
  malformed tokens are refused; short secrets throw.
- The website module's (`shade-plugin-website`) `test/server/read.test.ts` (Postgres): preview links, hidden languages too, and no preview without
  a Preview address; its `test/server/items.test.ts`: an item template previews with the newest item.
- The editorial module's tests (`shade-plugin-editorial`: `test/server/schedules.test.ts`, `reviews.test.ts`, `releases.test.ts`) hold what
  scheduled publish, review requests and releases are tested for; core's side is `shade/test/modules/content/entries/server/publish-many.test.ts`
  and `waiting.test.ts`.
- `shade/test/modules/delivery/content-delivery/server/frontends.test.ts` (Postgres): listing (origin only, once per address, admins
  only), webhooks called with a rebuild and their outcome kept. `apps/api/test/routes/user.test.ts`: CORS for the
  site and a listed frontend, not for others. `e2e/tests/frontends.spec.ts`: a frontend added in the settings is let
  through by CORS within seconds, and removed again.
- `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts` (Postgres, a fake Cloudflare and a fake receiver on
  the network's seam): admins only, the token sealed and never returned; Fastly and Netlify added with their ids
  checked and purged through the queue; Cloudflare's calls (host, tag, URL; 30 a call); the webhook's signature; a burst merged into one purge, at most one a minute; the burst's targets, and a
  frontend's after a `succeeded` report, never a `failed` one, and the site's; a deleted media file; failures kept in
  SHADE's words, retried and logged, never thrown; the test purge; Clear cache now.
  `shade/test/modules/media/media/server/media.test.ts`: deleted files' addresses are heard. `apps/api/test/http/controllers/purge-targets.test.ts`:
  the report route takes a build token only; the CDN hint. `e2e/tests/purge-targets.spec.ts`: adding a Cloudflare
  target, a Fastly one and a purge webhook, the secret once, a test purge and its result.
- `shade/test/modules/delivery/content-delivery/server/purge/fastly.test.ts` and `netlify.test.ts`: contract tests of each driver
  against the provider's documented requests (method, address, auth header, body, batches) and answers (2xx done;
  401 and 403, 404, 429, 5xx, redirects in SHADE's words), on a fake provider at the network's seam.
- Rebuild reasons are asserted in `pages.test.ts`, `collections.test.ts`, `media.test.ts`, `redirects.test.ts` and
  `plugins.test.ts`.
- `shade-site` `test/runner/runner.test.ts`: builds one at a time with one extra build for any number of requests; a failed
  build is recorded and the next carries on; the token check; finding the Astro CLI.
- The website module's `e2e/website.spec.ts` (Playwright): **Rebuild now** without a build hook is refused; with a
  stand-in hook the card shows "Sent to the builder", and with a failing one "Build hook failed" with the answer in
  **Recent builds**.
- The website module's `e2e/site/canvas.spec.ts` (Playwright, on the built site): the canvas renders the editor's
  tree and patches, selects on click, plays animations, outlines a version's changes and takes the styles the editor
  and the theme screen send.

## The website

What [The website](https://docs.shadehq.dev/guide/website/the-site) in the docs is made of in the code, and its tests.

### Code

- **App**: SHADE's own site, `shadehq-dev/shade-site` (`site/` in the workspace; decision 0016) — `astro.config.mjs` (static output, Node adapter in standalone mode, no `site`: the
  `shade()` integration takes it from the Site URL setting, `GET /api/v1/content/site`, in
  shade-frontend's `packages/astro/src/integrations/site-address.ts`; `SITE_OUT_DIR` for the runner, env schema `SHADE_API_URL`, `SHADE_API_TOKEN`, `SHADE_ACCOUNT_URL`;
  `@shadestack/core` compiled by Vite).
- **Pages**: `src/pages/[...slug].astro`, `404.astro`, `account.astro`, `preview.astro`, `preview/canvas.astro`,
  `sitemap.xml.ts`, `sitemap-[lang].xml.ts`, `robots.txt.ts`. **Layout**: `src/layouts/Base.astro`.
- **Helpers**: `src/lib/shade.ts` (`shade` client, `getSiteData`), `src/lib/page.ts` (a page's tree, its components,
  sources and styles resolved by `resolvePage`); `src/installed.ts` (server packages' head parts, from
  `virtual:shade/module-sites`).
- **Integrations**: shade-frontend's `packages/astro/src/integrations/static-media.ts` (`staticMedia`, `copyMediaIntoBuild`),
  shade-frontend's `packages/astro/src/integrations/search-index.ts` (`searchIndex`, dependency `pagefind`).
- **Rendering**: `@shadestack/render` and `@shadestack/astro/tree` (`ShadeTree`, `ShadeServerIsland.astro` for
  parts per visitor); `resolveImage` in `shade/modules/delivery/content-delivery/shared/site-values.ts`; the theme
  as CSS (`themeToCss`, `fontFacesCss`) in `@shadestack/styles` (also given by `@shadestack/render`); the theme itself
  (`ThemeTokens`) is the website module's, and core keeps none.
- **Site parts**: `@shadestack/astro/site` (shade-frontend's `packages/astro/src/site/index.ts`: `Header`, `Footer`, `Image`,
  `ConsentBanner`, `Icon`), in core until decision 0016.
- **sdk**: `shade/sdk/index.ts` (`createShadeClient`, `ShadeApiError`): core's content API, and a module's read models
  by path (`read<T>(path, query)`), knowing none of their shapes; the site's pages are read by
  `@shadestack/client/render`'s `createSiteClient` (the website module's `/pages`, `/pages/by-slug`, `/layout`,
  `/preview`, `/canvas`, `/redirects`).
- **Content API**: `apps/api/src/http/controllers/content.ts`, mounted at `/api/v1/content` behind
  `withToken('content')`; services in `shade/modules/delivery/content-delivery/server/public.ts` (`getPublicSite`, `readModuleModel`)
  and the entries' published reads (`listPublicEntries`, `getPublicEntry`).
- **Public addresses**: `shade/modules/content/paths/server/addresses.ts` is the one place that says where entries
  live (cleanup step 4). Address sources register there in order: pages by their slug, then items through their
  collection's template; an earlier source wins an address two of them claim (a page wins over an item).
  `publicAddresses` gathers them for the website module's page list (the site's paths and the sitemap), the moved-address check
  (redirects) and so `public_paths`, which modules (analytics) read. `pathOf` and `languagesOf` are the one path builder.
  The moved-address check runs one at a time (an advisory lock): two publishes finishing together tell each move once.
- **Deployment**: `Dockerfile`, `Caddyfile`, `Caddyfile.runner`, `runner/runner.mjs`; see [Setting up an instance
  (Coolify)](https://docs.shadehq.dev/getting-started/deployment) and [Architecture](https://docs.shadehq.dev/developers/architecture).

- **The Preview address** (decision 0012, replacing the earlier own-site switch): `SiteSettings.previewUrl` (null: no
  live preview). The website module's `createPreviewLink` (`server/preview.ts`) builds
  `<previewUrl>/preview?token=…` for the page editor, the theme and the layout, and answers CONFLICT without one; the
  page editor reads it from `GET /api/settings/public` and shows `editor-no-preview` instead. The admin's
  Content-Security-Policy frames its origin (`Runtime.previewOrigin()`). A migration (folded into the baseline since) gave
  instances that had their own site the Site URL as Preview address and removed `ownSite`. The rebuild trigger calls
  the site's webhook when there is one.

### Tests

- `frontends.test.ts`: without the site's webhook, still the frontends'. The website module's (`shade-plugin-website`) `test/server/read.test.ts`:
  preview links on the Preview address, and no preview without it.

- shade-frontend's `packages/astro/test/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  fails the build when a file is missing.
- `shade-site` `test/runner/runner.test.ts`: one build at a time and one more for any number of requests during a build;
  a failed build is recorded and the next one still runs; only the right rebuild token is accepted; the Astro
  CLI is found; the previous build's server is found after a restart.
- shade-frontend's `packages/astro/test/integrations/site-address.test.ts`: Astro's `site` is read from SHADE, with the token.
- `shade/test/sdk/index.test.ts`: bearer token and query, a module's read model by path, `ShadeApiError`, empty media
  lists, collection pagination; shade-frontend's `packages/client/test/pages.test.ts`: the site client's reads under the website
  module's prefix.
- shade-frontend's `packages/styles/test/theme.test.ts`: every theme variable is emitted as one rule, and the theme as default
  variables compiles to the same values.
- The website module's (`shade-plugin-website`) `test/server/read.test.ts` (Postgres): pages in every language, SEO, media, links, alternates, the
  site data per language, previews.
- `site/e2e/site.spec.ts` (Playwright, `pnpm test:e2e` in `site/`; SHADE's `e2e/site-server.ts` seeds a database,
  starts the API, runs the site's `astro build` and `astro preview`): the home page rendered from its elements in Dutch;
  languages, `hreflang`, sitemap; the skip link; phone menu; a server package's head part; the footer's year; the
  account page; redirects; the editable 404 page (status 404, noindex, not in the sitemap); a module's head part;
  the consent banner; web fonts served by the site. The website module's site tests cover its pages, the canvas
  (`e2e/site/canvas.spec.ts`: the editor's tree, patches, selection, animations, version marks and styles).
- `site/e2e/a11y.spec.ts`: axe WCAG 2.1 A/AA checks on every kind of page (the consent banner open on each), the
  opened phone menu and header dropdown, and text over photos (`/nieuws`: a background Hero, a Section with an image);
  the language switcher and the photos are checked to still be there, so the runs keep covering them. The test
  content's menu has a second item, "Meer", with a dropdown.
- `site/e2e/caddy.spec.ts`: the Docker images and their Caddy configurations. With `SITE_IMAGES=1` (CI sets
  it), SHADE's `e2e/site-images.ts` runs `docker build` of the `static` and `runner` targets (the workspace as
  context) against a second test instance (same
  database, reachable from containers as `host.docker.internal`) and starts both. For each image: the security
  headers and no `Server` header; HTML revalidated and `/_astro` and `/media` cached for a year; pages without
  `.html`; old addresses answered with a real 301; `redirects.caddy` not served; not-found pages per language with
  status 404; `/api/v1/account/*` passed to SHADE. `/preview` is 404 on the static image and goes to the Node server
  on the runner. Without `SITE_IMAGES` the spec is skipped. Locally it needs Docker:
  `SITE_IMAGES=1 pnpm test:e2e` in `site/`. Only the `shade-e2e-site-*` containers are removed
  afterwards; the images stay, as a build cache.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The website: The site is an Astro app (`shadehq-dev/shade-site`, `site/` in the workspace) that prerenders HTML
  files, images and a Pagefind index; a small Node server beside them serves draft previews and server islands. Client
  sites never use Nuxt UI; every component styles itself with the theme's CSS variables only.
- The website: Building pages: `site/src/lib/shade.ts` creates the sdk client (`createShadeClient` from `shade/sdk`)
  with `SHADE_API_URL` and `SHADE_API_TOKEN`, calling core's `/api/v1/content/site`, `/media`, `/data/:name`,
  `/collections/:slug[/:idOrSlug]` and the website module's `/api/v1/content/website/pages`, `/pages/by-slug`,
  `/redirects`, `/preview`. `src/pages/[...slug].astro` asks for every published page in every visible language
  (`shade.pages()`) and every redirect and prerenders one HTML file per page; the page with slug `404` is skipped. Per
  page it fetches the page (`shade.page(slug, locale)`), the site data per language (settings, theme, navigation,
  footer, links; fetched once per language; a hidden language falls back to the default's) and the site's styles as the
  last publish compiled them (once per build). The page's tree (`page.tree`, editor plan C3) is resolved by
  `@shadestack/render` (`resolvePage`, with the page's media) and drawn by `ShadeTree` (`site/src/lib/page.ts`); the
  preview, the 404 page and the canvas use the same. The site data (`PublishedSiteData`) comes from
  `shade/modules/delivery/content-delivery/server/public.ts`, a page (`PublishedPage`, typed in `@shadestack/render`) from the
  website module's read models: translated text, SEO with defaults applied, media inlined, links
  as paths, and `alternates` (the page's path in every visible language).
- The website: Rich text is rendered from the editor's JSON without `set:html`, through a whitelist: paragraph, heading
  (levels 2-4, clamped), bullet list, ordered list, list item, blockquote, hard break, text; marks bold, italic,
  underline, code, link. Link hrefs must be `http(s)://`, `mailto:`, `tel:`, a relative path (`/...`, not `//...`) or
  `#...`; others render as plain text; new-tab links get `rel="noopener noreferrer"`; unknown nodes are dropped.
- The website: Frame: `Base.astro` puts the theme as one inline `:root{...}` rule (`themeToCss`), web fonts first as
  `@font-face` (`fontFacesCss`), font files copied into `/media/`; header and footer come from
  shade-frontend's `packages/astro/src/site`; the footer's `{year}` is the build's year in the HTML and a small script puts in the
  visitor's year; the frame's own words are in shade-frontend's `packages/astro/src/site/words.ts` (skip link to `<main id="content">`,
  header names Menu, Hoofdmenu/Main, Taal/Language).
- The website: Images: `Image.astro` (shade-frontend's `packages/astro/src/site`) renders a `<picture>` with AVIF and WebP sources of
  every variant (`url widthw`) and a `sizes` attribute, the original as fallback `<img>` with `width`/`height` and the
  alt text in the page's language; `fit="cover"` crops around the focal point; lazy by default, the hero image eager
  with `fetchpriority="high"`. After the build the `staticMedia` integration
  (shade-frontend's `packages/astro/src/integrations/static-media.ts`) scans every `.html`, `.xml`, `.json`, `.css` and `.txt` file for
  URLs under the media base (`SHADE_MEDIA_BASE_URL`, default `<SHADE_API_URL>/uploads`), downloads each file once into
  `/media/<key>` (6 at a time, 2 retries) and rewrites the references; a missing file (404) fails the build; files
  already there with the same size are skipped; PDFs a page links to are copied the same way; drafts in `/preview` keep
  SHADE's URLs.
- The website: Search: the `searchIndex` integration (shade-frontend's `packages/astro/src/integrations/search-index.ts`) runs Pagefind
  over the output and writes `/pagefind`; only `<main>` is indexed (the layout marks it `data-pagefind-body`, not on
  noindex pages); Pagefind groups pages by `<html lang>`; a page's search box is a client island's `searchSite` (editor
  plan C5c); search also works on the `preview` target and the runner's Node server, since Astro's standalone server
  serves `dist/client` where the index is written (the browser tests search on that server).
- The website: SEO: Open Graph `og:type` website, `og:site_name`, `og:title`, `og:description`, `og:url` (the
  canonical), `og:image`, `og:image:alt`, `twitter:card` (`summary_large_image` with an image, `summary` without);
  `hreflang` for every language the page exists in plus `x-default`, only with more than one; `<meta name="robots"
  content="noindex, nofollow">` for hidden pages, previews, the not-found page and `/account`; `/sitemap.xml` is a
  sitemap index of `/sitemap-<code>.xml` with `<lastmod>` and `xhtml:link` alternates, built by `src/lib/sitemap.ts`;
  `/robots.txt` disallows `/preview`.
- The website: Not-found page: `src/pages/404.astro` and `src/pages/[lang]/404.astro` (component
  `src/components/NotFoundPage.astro`) render the published page whose default-language slug is `404`, found by its id;
  Caddy serves `/<language>/404.html` for a missing path under a language when the build has one, else `404.html`, with
  status 404.
- The website: Accessibility in the site's components: `<html lang>` per page; `hreflang` and `lang` on language links;
  `aria-current="page"` on the current menu item; dropdowns and accordions are native `<details>`; the phone menu
  button has `aria-expanded` and `aria-controls`; `:focus-visible` outlines; `prefers-reduced-motion` turns off
  transitions; help text linked with `aria-describedby`; results in an `aria-live` status; the honeypot is
  `aria-hidden` and out of the tab order; icons `aria-hidden` unless labelled.
- The website: Scripts visitors load: the islands' runtime; the modules' head parts (the analytics module's beacon, not
  in previews); Astro's server-island loader fetching `/_server-islands/*`; the canvas script `src/scripts/canvas.ts`
  only on `/preview/canvas`. Browsers post to the address in the `shade-account-api` meta tag (`SHADE_ACCOUNT_URL`, default
  `SHADE_API_URL`) under `/api/v1/account/*`.
- The website: Preview routes: `/preview?token=...` and `/preview/canvas?token=...` are the only server-rendered routes
  (`prerender = false`); they send `cache-control: no-store` and `x-robots-tag: noindex, nofollow` and may only be
  framed by the admin (`frame-ancestors`); server islands render at once as for a signed-out visitor.
- Rebuild trigger details: the system actor (CLI, jobs) is not stored as the requester, the first real user of the
  burst is; on shutdown SHADE fires a pending burst before closing; requesting a rebuild never fails the change that
  caused it. Per rebuild: the other frontends' webhooks, then each module's rebuild (the website module's calls the
  site's webhook and logs it), reasons deduplicated. Modules ask for a rebuild with `requestRebuild`, which needs
  `rebuild.request` in the module's `uses` (its own actor). Over MCP `rebuild.read`, `rebuild.trigger`, `build.report`
  and `rebuild.request` are on the never-exposed list (`shade/modules/ai/ai/server/mcp/tools.ts`). Reporting a build
  needs the build token (the site runner).
- Previews: preview tokens are given to a module's code for a person with `content.read`, signed with `APP_SECRET`
  (HMAC-SHA256, at least 32 characters), name one page version
  and optionally a language, and name the module that made them (only that module reads them back); the editor gets a
  new link a minute before its link expires and passes the token to the canvas (the canvas protocol's `token`). `GET
  /preview?token=…` is server-rendered, marked `noindex` and `no-store`, framed only by the site itself and the admin
  (`frame-ancestors`); a missing token answers `400`. The static-site Caddy (`site/Caddyfile`) answers `404` for
  `/preview*`; `Caddyfile.runner` proxies `/preview*` to the build's Node server. The build and the preview server read
  SHADE over HTTP (`/api/v1/content/*`) with `SHADE_API_TOKEN`, an API token of kind `build`; the draft endpoint
  `/api/v1/content/website/preview` needs both that token (a `read` token whose user has `content.read` also works) and
  a valid preview token. The site's Caddy answers HTML with `Cache-Control: max-age=0, must-revalidate`.
