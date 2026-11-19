# Publishing

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Publishing and preview

What [Publishing and preview](https://docs.shadehq.dev/guide/publishing/publishing) in the docs is made of in the code, and its tests.

### Code

- **Code:** `shade/features/publishing/`
  - `server/rebuild-trigger.ts`: `createRebuildTrigger({ db, debounceMs, maxWaitMs, context, network, onError })` →
    `RebuildTrigger` (`request(reason, actorId)`, `flush()`). One per API process, exposed to services as `ctx.rebuild`.
    `network` gives tests stand-ins for the network (`OutboundSeams`: a resolver, a dial, the connection).
    In maintenance mode (decision 0002 point 16) it calls no build hook: what was asked is kept and asked for once when this
    container leaves maintenance (`onMaintenanceChange`, `kernel/maintenance.ts`); tested in
    `test/features/publishing/server/rebuild-trigger.test.ts`, which also covers the debounce and its cap, one rebuild at a time, the system actor never stored as requester, a target's own requests dropped and a throwing target not stopping the others.
  - `shared/frontends.ts`: `FrontendInput` saves a build hook only over https, with no exception, by
    `buildHookProblem` (`shared/build-hooks.ts`, browser-safe: also the admin form's check in
    `admin/components/FrontendsCard.vue`, and `postWebhook`'s, so the three never disagree); the mask sent back keeps
    the stored hook, which `updateFrontend` checks by the same rule. `Frontend.buildHookProblem` tells the form
    about a plain-http hook stored before the rule (it still loads; its rebuild fails).
  - `server/frontends.ts`: `rebuildFrontends` calls every frontend's build hook through `postWebhook`
    (`shade/kernel/post-webhook.ts`), with the breaker owner `publishing` (decision 0019 point 13): while a hook's host keeps
    failing the rebuild fails at once with SHADE's words instead of waiting for its timeout. `postWebhook` goes out through `guardedFetch`
    (`shade/kernel/outbound.ts`, the way out plugins use, see [Network](https://docs.shadehq.dev/developers/network)): https only,
    every address the host resolves to public, the connection pinned to the address checked, 10 seconds and 5 MB at
    most; a redirect is a failure, never followed, whose words (`buildHookRedirectMessage`, `shared/build-hooks.ts`,
    also the website plugin's through `callBuildHook`) give only the scheme and host of its `Location`, resolved against the
    hook's own address, and ask for the address to be updated; without a readable `Location` they say only "a
    redirect". The rebuild trigger puts every failed build hook in the error log (`rebuild: <frontend>`, and a failed
    rebuild target as its plugin's), and the admin shows the sentence in Dutch through `serverMessage`'s patterns
    (`apps/admin/app/utils/api-error.ts`). It has no exception for internal addresses: the site
    runner's `/rebuild` is the website plugin's build hook, called through `pluginFetch`, never a frontend's.
  - **One build-hook path** (decision 0017, batch ES5): `server/build-hooks.ts` and `server/build-hooks.sql.ts`
    (`build_hook_deliveries`, a frontend's or a plugin's per row). Every call of a build hook goes through
    `deliverBuildHook`: a `pending` row with the burst's reasons and who asked, the call, then `sent` or `failed` written
    with the kernel's `settleDelivery` only while it is still `pending` (`BUILD_HOOK_TRANSITIONS`). The core schedule
    `publishing.build-hooks.sweep` fails a call still `pending` a minute later (`sweepBuildHookDeliveries`, on the
    kernel's `sweepDeliveries`: SHADE stopped during it). A builder's report goes on its owner's calls made before the
    build started (`settleBuildReport`). The retention kind `build-hook-deliveries` (90 days, at least 7) keeps each
    owner's newest call. For plugins (SDK, server entry): `callBuildHook` (`shade/features/plugin-manager/server/build-hooks.ts`,
    through `pluginFetch`, with the site runner's `/rebuild` exception), `listBuildHooks` (the plugin's own calls) and
    `reportBuildHooks` (`build.report`, audited). The site's builds screen, Rebuild now and the site runner's report
    route are the website plugin's (`server/builds.ts`).
  - `server/public.ts`: `getPublicSite` and `readPluginModel` (the content API's site and plugins' read models), and
    `siteWords`: the site data's `words` (`PublishedSiteWords`, batch ES2b), core's `site.*` texts (`shade/locales`) in
    the site data's language with ES2's fallback, which the frontend packages show as given (the skip link, the
    widgets' own words, the consent banner, an embed's notice); tested in
    `shade/test/features/publishing/server/public.test.ts` (German from a `de.json` fixture). The
    preview links and the page read models are the website plugin's (`server/preview.ts`, `server/read.ts`).
  - The preview part (`shade/features/preview`): `shared/preview.ts` (`PreviewTokenPayload`, `PreviewLink`; the canvas
    protocol, editor ↔ canvas, is `@shadestack/tree/canvas`) and `server/preview.ts` (`signPreviewToken`, `verifyPreviewToken`,
    `PREVIEW_TOKEN_TTL_SECONDS`, `createPreviewToken`, `readPreviewToken`, behind `server/index.ts`); the read API asks it
    for `PUBLISHED_ONLY`.
  - `admin/components/FrontendsCard.vue`, `admin/locales/{en,nl}.json` (`publishing.frontends.*`).
- **Wiring:** `apps/api/src/bootstrap/runtime.ts` creates the trigger lazily (falls back to a logging stub if it cannot
  be created) and flushes it in `close()`; `apps/api/src/server.ts` calls that on shutdown (SIGTERM, SIGINT).
  `apps/api/src/http/context.ts` puts it on the request context.
- **API routes:**
  - The builds, Rebuild now, page and theme previews are the website plugin's routes
    (`/api/plugins/website/builds`, `/pages/:id/preview`, `/theme/preview`; Website plugin).
  - `GET /api/v1/content/website/preview?token=…` (read or build token): the website plugin's read model, served by
    `controllers/content.ts` under the plugin's prefix.
  - The builder's report: the website plugin's `POST /api/plugins/website/builds/report` (build token).
- **Site:** `site/src/pages/preview.astro` (a saved draft), `site/src/pages/preview/canvas.astro` and
  `site/src/scripts/canvas.ts` (starts `connectCanvas` from `packages/client/src/canvas.ts`), `site/src/lib/shade.ts` (sdk client with `SHADE_API_TOKEN`).
- **Runner:** `site/runner/runner.mjs` (`createBuildQueue`, `tokenMatches`, `astroCli`; env `SITE_DIR`,
  `SITE_BUILDS_DIR`, `SITE_REBUILD_TOKEN`, `SITE_CONTROL_PORT` (8081), `SITE_SERVER_PORT` (4321),
  `SITE_KEEP_BUILDS` (2), `SITE_MEDIA_CACHE` (`<builds>/media-cache`, media kept between builds)),
  `site/Caddyfile.runner`, `site/Dockerfile` (target `runner`).
- To make a new change rebuild: call `ctx.rebuild.request(reason, ctx.actor.id)` after the transaction commits.
- The entries' rebuilds (decision 0051): `server/rebuild-events.ts`, a durable subscriber of the entries' events
  (`publishing.rebuild`), asks for them on the worker: unpublish, delete of a live entry, a save without drafts, and a
  publish of a collection without addresses. A publish with addresses is asked for by paths once its moves are written
  (`paths/server/moves.ts`), and the trigger waits while a `paths.addresses.moved` delivery is under way (`pending`,
  at most its max wait), so a build never starts before the website's redirects of that publish
  (`test/features/publishing/server/rebuild-events.test.ts`).
- **Scheduled publish** (decision 0012):
  - shared: `shade/features/publishing/shared/scheduled-publications.ts` (`CreateScheduleInput`, `ScheduleQuery`, `Schedule`);
    a target is `{ type: 'entry', collection, id }` (pages too: cleanup step 4) or
    `{ type: 'release', id }`;
  - table: `server/scheduled-publications.sql.ts` (`scheduled_publications`, one pending per item and action; `version_id`: the version a publish puts live, kept when scheduling);
  - service: `server/scheduled-publications.ts`. `createSchedule` (a release's schedule is written with the release locked and
    open, `lockOpen`: one deleted or published meanwhile gets none), `listSchedules`, `cancelSchedule`
    (audit `publishing.schedule` / `publishing.unschedule`), and `runDueSchedules`, which claims each due
    schedule (`pending` → `running`, `claimed_at`; one left `running` for `RUNNING_GIVES_UP_MS`, 10 minutes, is due again), runs it as the scheduling
    editor via `cli` and records done, failed or canceled only while it is still in its claim;
  - job: `scheduledPublishSchedule(db)` (every minute), one of core's schedules on the worker container role
    (`apps/api/src/bootstrap/worker.ts`, [The worker container role](https://docs.shadehq.dev/developers/worker)); it runs the schedules on
    the API's own pool, not on the scheduler's transaction for the run, so each publish commits by itself and a later
    schedule's publish prechecks never run while an earlier publish's row locks are held;
  - API: `GET /api/schedules?type=&collection=&id=`, `POST /api/schedules`,
    `POST /api/schedules/:id/cancel` (`controllers/schedules.ts`);
  - admin: `admin/composables/useSchedules.ts`, `admin/components/PublishScheduleForm.vue` and `PublishSchedule.vue`:
    inline in the page editor's Inspector (*Page* tab, `VisualInspector.vue`; the top bar has no room at 1280 px
    with a second language), and as a button with a dialog in the entry editor.
- **Review workflows** (decision 0012):
  - shared: `shared/reviews.ts` (`SubmitReviewInput`, `ApproveReviewInput`, `SendBackReviewInput`, `ReviewRequest`,
    `ReviewQueue`);
  - table: `server/reviews.sql.ts` (`review_requests`, one pending per item);
  - service: `server/reviews.ts`. `submitForReview` (update permission; supersedes a pending request),
    `listReviewRequests`, `getReviewQueue` (pending requests the actor may publish, plus the pending AI changes:
    the ai part sits above publishing, so it registers `listAiChanges` with `registerPendingAiChanges`),
    `countReviewQueue`, `approveReview` (approves and publishes the submitted version in one transaction, through
    `deferredContext` (entries) as `publishMany` publishes a release's items: a request withdrawn meanwhile is refused, never left live
    under a withdrawn request), `sendBackReview`, `withdrawReview` (the submitter or a publisher; CONFLICT when
    decided meanwhile). The queue and its count filter on the collections the reviewer may publish in SQL, before the
    queue's limit of 200; the count loads no request. A deleted entry's pending requests are withdrawn
    (a durable subscriber of `entries.entry.deleted`, decision 0051). Audit `reviews.*`;
  - API: `GET /api/reviews`, `GET /api/reviews/count`, `GET /api/reviews/for?collection=&id=`, `POST /api/reviews`,
    `POST /api/reviews/:id/approve|send-back|withdraw` (`controllers/reviews.ts`);
  - admin: `admin/pages/reviews.vue` (the queue, with the AI changes' comparison `diffEntryData` +
    `FieldChangeList`), `admin/components/ReviewSubmit.vue` (in `VisualToolbar.vue` and the entry editor, where
    *Publish* is not allowed), `admin/components/ReviewStatus.vue` (Inspector *Page* tab, top of the entry editor).
    Sidebar links and the reviews' count in `admin/nav.ts`.
- **Other frontends** (decision 0017): `shared/frontends.ts` (`FrontendInput`, `Frontend`), `server/frontends.sql.ts`
  (`frontends`: name, origin, build hook and the builder's last report; its last rebuild is its newest finished call in
  the build hooks' log), `server/frontends.ts`
  (`listFrontends`, `createFrontend`, `updateFrontend`, `deleteFrontend`, `frontendOrigins`, `rebuildFrontends`).
  `updateFrontend` locks the row and refuses a change over a newer one (`baseUpdatedAt` against `updated_at`,
  which only an admin's change sets, never a rebuild's outcome; CONFLICT `common.errors.changedMeanwhile`).
  `createRebuildTrigger` calls `rebuildFrontends` with every rebuild, also when the site itself has no webhook; a
  database that fails there goes to its `onError` (never "no frontends"), and the plugins' rebuild targets still run. The
  account API's CORS rules (`apps/api/src/routes/account.ts`) accept the site's origin (the Site URL setting, `Runtime.siteOrigin()`) and the
  frontends' origins (`Runtime.frontendOrigins()`), both kept in memory until a change is announced on the `site`
  channel, which every create, update and delete of a frontend does, or the 60-second safety re-read
  ([Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling)). Routes `/api/frontends` (`controllers/frontends.ts`); admin
  `admin/components/FrontendsCard.vue` on the settings page. A frontend's builder reports its builds with a build
  token (`reportFrontendBuild`, `POST /api/frontends/:id/builds/report`, `controllers/purge-targets.ts`), kept as
  `last_build_*` and shown on the card beside the last rebuild. A frontend may name its preview route
  (`preview_path`, *Preview address*), where core's previews go, and its *Links page* (`links_path`): SHADE's signed
  links land on `<origin><linksPath>?owner=…&purpose=…&token=…` when a frontend declares one (the first by name when
  several do; `registerLinkLanding` in `server/frontends.ts`, decision 0055 point 7.8), else on SHADE's own page.
- **Core previews of entries and version sets** (C14, built in T1; decisions 0013 point 14 and 0017 point 3; sets batch
  E4 point 4): `shared/previews.ts` (`CreatePreviewInput`, `CreateEntryPreviewInput`, `CreateSetPreviewInput`,
  `PreviewLinkResult`, `PreviewShare`, `ContentPreview` with `kind` `entry` or `set`, `ContentPreviewQuery`),
  `server/previews.sql.ts` (`preview_shares`: share links, never their token; an entry's by `collection`, `entry_id`
  and `version_id`, a set's by `plugin` and `subject`), `server/preview-sets.ts` (who gives version sets: the manifest's
  `previewSets`, registered by `server/manifest.ts`, and core's releases as `core:releases`), `server/previews.ts`:
  - `createEntryPreview` and `createReleasePreview` (a signed-in admin or editor with `content.read` and the read
    actions of what it shows; a collection with a public API and drafts; an open release) sign core's token
    (`PreviewTokens.signCore`, preview part) for `<origin><previewPath>?token=…`: 10 minutes, or `shareHours` (1 to
    168) for a share link kept in `preview_shares`. Audited as `content.preview`.
  - `createSetPreview(ctx, { subject, frontendId?, locale?, shareHours? })` (SDK, experimental): the same for one of
    the context's plugin's version sets, read from its `previewSets` as the maker first. `createReleasePreview` is
    core's own set, `core:releases`, until the editorial plugin gives releases.
  - `readContentPreview` (`GET /api/v1/content/preview`, read token): verifies the token, a share not revoked, the
    frontend still previewing, and its maker (`readingActorOf`, team) still active; then reads as the maker, so
    their role, custom role and field rules apply now (`previewEntryVersion`, entries). A set is asked of its owner
    again, as the maker in the plugin's context (null, or the plugin off: the expiry message), and gives its items'
    versions and what it unpublishes; FORBIDDEN as the maker becomes the expiry message (UNAUTHORIZED).
  - `listPreviewShares` (the newest 100; an entry's or a release's), `listSetPreviewShares(ctx, subject)` (SDK, a
    plugin's set's), `revokePreviewShare` (its maker, or the collection's update action, `releases.manage` for a
    release's, and for a plugin's set the plugin in its own context after its own manage check; SDK, experimental;
    audited as `content.preview.revoke`), `previewFrontends` (for the button), `previewLinkFor` (a plugin's own token
    at a frontend's preview route; SDK, experimental).
  - Routes: `POST /api/collections/:slug/:id/preview`, `POST /api/releases/:id/preview`, `DELETE
    /api/previews/shares/:id` (session only); `GET /api/previews/frontends`, `GET …/preview-shares`
    (`controllers/previews.ts`). Admin: `admin/components/PreviewButton.vue` in the entry editor's bar and on a
    release's page. The token is in the query string, which the request log, the error log and spans never keep.
- **Purging caches in front** (decision 0017 point 11): `shared/purge-targets.ts` (`PurgeTargetInput`, `PurgeTarget`,
  the fronts, drivers and error words), `server/purge-targets.sql.ts` (`purge_targets`: the driver's settings, the
  sealed token, what waits in `pending` and `last_purge_*`), `server/purge/` (the drivers: `cloudflare.ts`,
  `fastly.ts`, `netlify.ts`, `webhook.ts`, all through `send.ts`'s `postPurge` on `guardedFetch`; each CDN driver
  cites the provider's documentation beside its requests), `server/purge-targets.ts` (the services,
  `queuePurges` merging into one `publishing.purge` job per target at most once a minute, the queue). The moments: the
  rebuild trigger's `purgeAfterBurst` (the API, frontends without a build hook), the event
  `publishing.build.succeeded` (`reportFrontendBuild`, and the website plugin's `purgeSiteCaches` after a `succeeded`
  report), the event `media.file.deleted` (a deleted file's address), `clearCachesNow`; the purge hears both events
  as durable subscribers. Routes `/api/purge-targets` (`controllers/purge-targets.ts`, which also reads whether
  the request came through a CDN for the "no purge" warning); admin `admin/components/PurgeTargetsCard.vue` on the
  settings page (admins), and **Clear cache now** on the website plugin's Builds screen. The API tags cacheable plugin
  answers `shade-routes` (`apps/api/src/http/plugin-answers.ts`) and answers the content API `private, no-store`
  (`routes/content.ts`).
- **Releases** (decision 0012):
  - shared: `shared/releases.ts` (`CreateReleaseInput`, `AddToReleaseInput`, `PublishReleaseInput`, `Release`,
    `ReleaseWithItems`, `ReleaseMembership`); actions `releases.read` and `releases.manage` in
    `shade/kernel/actions.ts` (editors by default; on MCP's forbidden list);
  - tables: `server/releases.sql.ts` (`releases`, `release_entries` with the `version_id` kept when an item is added);
  - service: `server/releases.ts`. `publishRelease` publishes its items through entries' `publishMany` (batch E4
    point 1): the items' prechecks first, then one transaction in which its `around` locks the release, checks its
    items are the ones checked (else CONFLICT) and, after `publish()`, marks it published. Failures are collected per
    item (issue path = the item's id) and roll everything back; the reasons are kept in `releases.error` while the
    release is still open (never on one another publish put live meanwhile). Its schedule is marked
    done in the same transaction, also one the scheduler had claimed, so a run after a crash finds nothing to do.
    Adding, taking out and deleting lock the release (`FOR UPDATE`) and check it is still open inside their
    transaction, so nothing changes a release a publish holds or finished; adding takes an advisory lock on the item and
    looks again for an open release that has it, so an item is in one open release at most. Ids that are no uuid are
    NOT_FOUND, here and in reviews and schedules;
  - `server/kept-data.ts`: the versions an open release, a pending schedule or a pending review keeps, registered with
    entries (`registerKeptVersions`, batch E4 point 2), which lists them in `versionsAwaitingPublish` (in the plugin
    SDK) and keeps them through the versions' retention. Each of them keeps the version it read only after reading
    it again in its own transaction with the entry's row locked (`lockLatestVersion` in `entries/server`, `FOR SHARE`
    against a save's `FOR UPDATE`), and refuses with CONFLICT when a save came in between, so a save's checks never
    miss a version about to be kept (`shade/test/features/entries/server/waiting.test.ts`);
  - scheduling: `ScheduleTarget` has `{ type: 'release', id }` (publish only); `runDueSchedules` calls
    `publishRelease` as the scheduling editor, now with their custom role (`actorOf` from `team.ts`);
  - API: `GET /api/releases?status=`, `GET /api/releases/for?collection=&id=`, `POST /api/releases`,
    `GET|PUT|DELETE /api/releases/:id`, `POST /api/releases/:id/items`, `DELETE /api/releases/:id/items/:itemId`,
    `POST /api/releases/:id/publish` (`controllers/releases.ts`);
  - admin: `admin/pages/releases/index.vue` and `[id].vue` (the schedule through `PublishSchedule` with
    `publishOnly`), `admin/components/ReleaseAdd.vue` (Inspector *Page* tab, `block`; the entry editor's bar) and
    `admin/components/ReleaseChip.vue` (the open release as a link beside the entry editor's publish bar; one request with
    `ReleaseAdd`, the same `useFetch` key).

### Tests

- `shade/test/features/publishing/server/previews.test.ts` (Postgres): a draft in the published shape through a
  10-minute link pinned to its version, audited without the token; forged, plugin and expired tokens and a switched-off
  maker refused; share links of up to 7 days listed and revoked; an open release with what it unpublishes; no link
  without a frontend that previews or from a read token; a plugin's `previewLinkFor`. `apps/api/test/http/middleware/request-log.test.ts`:
  the token never in a log line.
- `shade/test/features/publishing/server/rebuild.test.ts`: `requestRebuild` asks for an editor's change with the
  plugin's name and one line of reason, needs `rebuild.request` in the uses of the plugin's own actor or of a service
  calling a plugin's route with its token, and refuses a read token and no actor. The builds' log, bursts, Rebuild now
  and build reports are tested in the website plugin.
- `shade/test/features/publishing/shared/frontends.test.ts` (unit): the schema refuses a public `http://` build hook,
  accepts `https://` and refuses an internal `http://` address, the runner's `http://…/rebuild` included.
  `shade/test/features/publishing/server/frontends.test.ts` (Postgres): the same rule on save; a plain-http hook stored before still loads with its
  problem and is refused when saved again with the mask; a stored hook that points inside is never called. `e2e/tests/frontends.spec.ts`: the form
  shows the refusal.
- `shade/test/features/publishing/server/build-hooks.test.ts` (Postgres): the build hooks' one log: a rebuild's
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
- `shade/test/features/preview/server/preview.test.ts` (unit): tokens round-trip until expiry; tampered, foreign and
  malformed tokens are refused; short secrets throw.
- The website plugin's (`shade-plugin-website`) `test/server/read.test.ts` (Postgres): preview links, hidden languages too, and no preview without
  a Preview address; its `test/server/items.test.ts`: an item template previews with the newest item.
- `shade/test/features/publishing/server/scheduled-publications.test.ts` (Postgres):
  - a page published at its time, as the editor, with the rebuild and the audit;
  - an entry unpublished, with one pending schedule per action;
  - past times, more than a year ahead, the ai role and unknown pages refused;
  - canceled when the page is gone, and failed when the editor was deactivated;
  - canceling.
- `e2e/tests/scheduled-publishing.spec.ts`: in the page editor's Inspector, an unpublish scheduled and canceled, a
  publish scheduled a minute ahead and published by the running job; in the entry editor, scheduled and canceled.
- `shade/test/features/publishing/server/reviews.test.ts` (Postgres):
  - a writer role submits, a reviewer approves: the submitted version is published even after later edits;
  - sent back with a required comment; resubmitting supersedes; withdrawing;
  - nothing new to review refused, and submitting without edit permission;
  - the AI's pending changes in the queue, only for those who may publish.
- `shade/test/features/publishing/server/releases.test.ts` (Postgres):
  - pages published and unpublished and a post published at once, with rebuilds and events' deliveries only after the commit,
    and the items' audit entries noting the release;
  - all or nothing: a deleted page and a post the role may not publish make nothing go live, with both reasons;
  - scheduled through `runDueSchedules`, and a scheduled empty release failing visibly;
  - one open release per item, deleting cancels the schedule, the ai role refused.
- `schedules.test.ts` also checks that a scheduled publish runs with the editor's custom role as it is then, and that two runs at once publish once, a stale `running` claim is run again and a fresh one is not.
- `e2e/tests/releases.spec.ts`: two pages (Inspector) and a post (entry editor) added to a release, published
  together with **Publish now**.
- `shade/test/features/publishing/server/frontends.test.ts` (Postgres): listing (origin only, once per address, admins
  only), webhooks called with a rebuild and their outcome kept. `apps/api/test/routes/user.test.ts`: CORS for the
  site and a listed frontend, not for others. `e2e/tests/frontends.spec.ts`: a frontend added in the settings is let
  through by CORS within seconds, and removed again.
- `shade/test/features/publishing/server/purge-targets.test.ts` (Postgres, a fake Cloudflare and a fake receiver on
  the network's seam): admins only, the token sealed and never returned; Fastly and Netlify added with their ids
  checked and purged through the queue; Cloudflare's calls (host, tag, URL; 30 a call); the webhook's signature; a burst merged into one purge, at most one a minute; the burst's targets, and a
  frontend's after a `succeeded` report, never a `failed` one, and the site's; a deleted media file; failures kept in
  SHADE's words, retried and logged, never thrown; the test purge; Clear cache now.
  `shade/test/features/media/server/media.test.ts`: deleted files' addresses are heard. `apps/api/test/http/controllers/purge-targets.test.ts`:
  the report route takes a build token only; the CDN hint. `e2e/tests/purge-targets.spec.ts`: adding a Cloudflare
  target, a Fastly one and a purge webhook, the secret once, a test purge and its result.
- `shade/test/features/publishing/server/purge/fastly.test.ts` and `netlify.test.ts`: contract tests of each driver
  against the provider's documented requests (method, address, auth header, body, batches) and answers (2xx done;
  401 and 403, 404, 429, 5xx, redirects in SHADE's words), on a fake provider at the network's seam.
- `e2e/tests/reviews.spec.ts`: a writer with a custom role submits from the page editor, a reviewer compares and sends
  back, the writer sees the comment and resubmits, the reviewer approves and the page is live.
- Rebuild reasons are asserted in `pages.test.ts`, `collections.test.ts`, `media.test.ts`, `redirects.test.ts` and
  `plugins.test.ts`.
- `shade-site` `test/runner/runner.test.ts`: builds one at a time with one extra build for any number of requests; a failed
  build is recorded and the next carries on; the token check; finding the Astro CLI.
- The website plugin's `e2e/website.spec.ts` (Playwright): **Rebuild now** without a build hook is refused; with a
  stand-in hook the card shows "Sent to the builder", and with a failing one "Build hook failed" with the answer in
  **Recent builds**.
- The website plugin's `e2e/site/canvas.spec.ts` (Playwright, on the built site): the canvas renders the editor's
  tree and patches, selects on click, plays animations, outlines a version's changes and takes the styles the editor
  and the theme screen send.

## The website

What [The website](https://docs.shadehq.dev/guide/website/the-site) in the docs is made of in the code, and its tests.

### Code

- **App**: SHADE's own site, `shadehq-dev/shade-site` (`site/` in the workspace; decision 0017) — `astro.config.mjs` (static output, Node adapter in standalone mode, no `site`: the
  `shade()` integration takes it from the Site URL setting, `GET /api/v1/content/site`, in
  `packages/astro/src/integrations/site-address.ts`; `SITE_OUT_DIR` for the runner, env schema `SHADE_API_URL`, `SHADE_API_TOKEN`, `SHADE_ACCOUNT_URL`;
  `@shadestack/core` compiled by Vite).
- **Pages**: `src/pages/[...slug].astro`, `404.astro`, `account.astro`, `preview.astro`, `preview/canvas.astro`,
  `sitemap.xml.ts`, `sitemap-[lang].xml.ts`, `robots.txt.ts`. **Layout**: `src/layouts/Base.astro`.
- **Helpers**: `src/lib/shade.ts` (`shade` client, `getSiteData`), `src/lib/page.ts` (a page's tree, its components,
  sources and styles resolved by `resolvePage`); `src/plugins.ts` (server packages' head parts, from
  `virtual:shade/plugin-sites`).
- **Integrations**: `packages/astro/src/integrations/static-media.ts` (`staticMedia`, `copyMediaIntoBuild`),
  `packages/astro/src/integrations/search-index.ts` (`searchIndex`, dependency `pagefind`).
- **Rendering**: `@shadestack/render` and `@shadestack/astro/tree` (`ShadeTree`, `ShadeServerIsland.astro` for
  parts per visitor); `resolveLink` and `resolveImage` in `shade/features/publishing/shared/site-values.ts`; the theme
  as CSS (`themeToCss`, `fontFacesCss`) in `@shadestack/styles` (also given by `@shadestack/render`); the theme itself
  (`ThemeTokens`) is the website plugin's, and core keeps none.
- **Site parts**: `@shadestack/astro/site` (`packages/astro/src/site/index.ts`: `Header`, `Footer`, `Image`,
  `ConsentBanner`, `Icon`), in core until decision 0017.
- **sdk**: `shade/sdk/index.ts` (`createShadeClient`, `ShadeApiError`): core's content API, and a plugin's read models
  by path (`read<T>(path, query)`), knowing none of their shapes; the site's pages are read by
  `@shadestack/client/render`'s `createSiteClient` (the website plugin's `/pages`, `/pages/by-slug`, `/layout`,
  `/preview`, `/canvas`, `/redirects`).
- **Content API**: `apps/api/src/http/controllers/content.ts`, mounted at `/api/v1/content` behind
  `withToken('content')`; services in `shade/features/publishing/server/public.ts` (`getPublicSite`, `readPluginModel`)
  and the entries' published reads (`listPublicEntries`, `getPublicEntry`).
- **Public addresses**: `shade/features/paths/server/addresses.ts` is the one place that says where entries
  live (cleanup step 4). Address sources register there in order: pages by their slug, then items through their
  collection's template; an earlier source wins an address two of them claim (a page wins over an item).
  `publicAddresses` gathers them for the website plugin's page list (the site's paths and the sitemap), the moved-address check
  (redirects) and so `public_paths`, which plugins (analytics) read. `pathOf` and `languagesOf` are the one path builder.
  The moved-address check runs one at a time (an advisory lock): two publishes finishing together tell each move once.
- **Deployment**: `Dockerfile`, `Caddyfile`, `Caddyfile.runner`, `runner/runner.mjs`; see [Setting up an instance
  (Coolify)](https://docs.shadehq.dev/getting-started/deployment) and [Architecture](https://docs.shadehq.dev/developers/architecture).

- **The Preview address** (decision 0013, replacing the earlier own-site switch): `SiteSettings.previewUrl` (null: no
  live preview). The website plugin's `createPreviewLink` (`server/preview.ts`) builds
  `<previewUrl>/preview?token=…` for the page editor, the theme and the layout, and answers CONFLICT without one; the
  page editor reads it from `GET /api/settings/public` and shows `editor-no-preview` instead. The admin's
  Content-Security-Policy frames its origin (`Runtime.previewOrigin()`). A migration (folded into the baseline since) gave
  instances that had their own site the Site URL as Preview address and removed `ownSite`. The rebuild trigger calls
  the site's webhook when there is one.

### Tests

- `frontends.test.ts`: without the site's webhook, still the frontends'. The website plugin's (`shade-plugin-website`) `test/server/read.test.ts`:
  preview links on the Preview address, and no preview without it.

- `packages/astro/test/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  fails the build when a file is missing.
- `shade-site` `test/runner/runner.test.ts`: one build at a time and one more for any number of requests during a build;
  a failed build is recorded and the next one still runs; only the right rebuild token is accepted; the Astro
  CLI is found; the previous build's server is found after a restart.
- `packages/astro/test/integrations/site-address.test.ts`: Astro's `site` is read from SHADE, with the token.
- `shade/test/sdk/index.test.ts`: bearer token and query, a plugin's read model by path, `ShadeApiError`, empty media
  lists, collection pagination; `packages/client/test/pages.test.ts`: the site client's reads under the website
  plugin's prefix.
- `packages/styles/test/theme.test.ts`: every theme variable is emitted as one rule, and the theme as default
  variables compiles to the same values.
- The website plugin's (`shade-plugin-website`) `test/server/read.test.ts` (Postgres): pages in every language, SEO, media, links, alternates, the
  site data per language, previews.
- `site/e2e/site.spec.ts` (Playwright, `pnpm test:e2e` in `site/`; SHADE's `e2e/site-server.ts` seeds a database,
  starts the API, runs the site's `astro build` and `astro preview`): the home page rendered from its elements in Dutch;
  languages, `hreflang`, sitemap; the skip link; phone menu; a server package's head part; the footer's year; the
  account page; redirects; the editable 404 page (status 404, noindex, not in the sitemap); a plugin's head part;
  the consent banner; web fonts served by the site. The website plugin's site tests cover its pages, the canvas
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
  `/collections/:slug[/:idOrSlug]` and the website plugin's `/api/v1/content/website/pages`, `/pages/by-slug`,
  `/redirects`, `/preview`. `src/pages/[...slug].astro` asks for every published page in every visible language
  (`shade.pages()`) and every redirect and prerenders one HTML file per page; the page with slug `404` is skipped. Per
  page it fetches the page (`shade.page(slug, locale)`), the site data per language (settings, theme, navigation,
  footer, links; fetched once per language; a hidden language falls back to the default's) and the site's styles as the
  last publish compiled them (once per build). The page's tree (`page.tree`, editor plan C3) is resolved by
  `@shadestack/render` (`resolvePage`, with the page's media) and drawn by `ShadeTree` (`site/src/lib/page.ts`); the
  preview, the 404 page and the canvas use the same. The site data (`PublishedSiteData`) comes from
  `shade/features/publishing/server/public.ts`, a page (`PublishedPage`, typed in `@shadestack/render`) from the
  website plugin's read models: translated text, SEO with defaults applied, media inlined, links
  as paths, and `alternates` (the page's path in every visible language).
- The website: Rich text is rendered from the editor's JSON without `set:html`, through a whitelist: paragraph, heading
  (levels 2-4, clamped), bullet list, ordered list, list item, blockquote, hard break, text; marks bold, italic,
  underline, code, link. Link hrefs must be `http(s)://`, `mailto:`, `tel:`, a relative path (`/...`, not `//...`) or
  `#...`; others render as plain text; new-tab links get `rel="noopener noreferrer"`; unknown nodes are dropped.
- The website: Frame: `Base.astro` puts the theme as one inline `:root{...}` rule (`themeToCss`), web fonts first as
  `@font-face` (`fontFacesCss`), font files copied into `/media/`; header and footer come from
  `packages/astro/src/site`; the footer's `{year}` is the build's year in the HTML and a small script puts in the
  visitor's year; the frame's own words are in `packages/astro/src/site/words.ts` (skip link to `<main id="content">`,
  header names Menu, Hoofdmenu/Main, Taal/Language).
- The website: Images: `Image.astro` (`packages/astro/src/site`) renders a `<picture>` with AVIF and WebP sources of
  every variant (`url widthw`) and a `sizes` attribute, the original as fallback `<img>` with `width`/`height` and the
  alt text in the page's language; `fit="cover"` crops around the focal point; lazy by default, the hero image eager
  with `fetchpriority="high"`. After the build the `staticMedia` integration
  (`packages/astro/src/integrations/static-media.ts`) scans every `.html`, `.xml`, `.json`, `.css` and `.txt` file for
  URLs under the media base (`SHADE_MEDIA_BASE_URL`, default `<SHADE_API_URL>/uploads`), downloads each file once into
  `/media/<key>` (6 at a time, 2 retries) and rewrites the references; a missing file (404) fails the build; files
  already there with the same size are skipped; PDFs a page links to are copied the same way; drafts in `/preview` keep
  SHADE's URLs.
- The website: Search: the `searchIndex` integration (`packages/astro/src/integrations/search-index.ts`) runs Pagefind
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
- The website: Scripts visitors load: the islands' runtime; the plugins' head parts (the analytics plugin's beacon, not
  in previews); Astro's server-island loader fetching `/_server-islands/*`; the canvas script `src/scripts/canvas.ts`
  only on `/preview/canvas`. Browsers post to the address in the `shade-account-api` meta tag (`SHADE_ACCOUNT_URL`, default
  `SHADE_API_URL`) under `/api/v1/account/*`.
- The website: Preview routes: `/preview?token=...` and `/preview/canvas?token=...` are the only server-rendered routes
  (`prerender = false`); they send `cache-control: no-store` and `x-robots-tag: noindex, nofollow` and may only be
  framed by the admin (`frame-ancestors`); server islands render at once as for a signed-out visitor.
- Rebuild trigger details: the system actor (CLI, jobs) is not stored as the requester, the first real user of the
  burst is; on shutdown SHADE fires a pending burst before closing; requesting a rebuild never fails the change that
  caused it. Per rebuild: the other frontends' webhooks, then each plugin's rebuild (the website plugin's calls the
  site's webhook and logs it), reasons deduplicated. Plugins ask for a rebuild with `requestRebuild`, which needs
  `rebuild.request` in the plugin's `uses` (its own actor). Over MCP `rebuild.read`, `rebuild.trigger`, `build.report`
  and `rebuild.request` are on the never-exposed list (`shade/features/ai/server/mcp/tools.ts`). Reporting a build
  needs the build token (the site runner).
- Previews: preview tokens are given to a plugin's code for a person with `content.read`, signed with `APP_SECRET`
  (HMAC-SHA256, at least 32 characters), name one page version
  and optionally a language, and name the plugin that made them (only that plugin reads them back); the editor gets a
  new link a minute before its link expires and passes the token to the canvas (the canvas protocol's `token`). `GET
  /preview?token=…` is server-rendered, marked `noindex` and `no-store`, framed only by the site itself and the admin
  (`frame-ancestors`); a missing token answers `400`. The static-site Caddy (`site/Caddyfile`) answers `404` for
  `/preview*`; `Caddyfile.runner` proxies `/preview*` to the build's Node server. The build and the preview server read
  SHADE over HTTP (`/api/v1/content/*`) with `SHADE_API_TOKEN`, an API token of kind `build`; the draft endpoint
  `/api/v1/content/website/preview` needs both that token (a `read` token whose user has `content.read` also works) and
  a valid preview token. The site's Caddy answers HTML with `Cache-Control: max-age=0, must-revalidate`.
