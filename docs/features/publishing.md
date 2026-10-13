# Publishing and preview

The website is a static site: every page is built ahead of time from what is published in the CMS. So after an
editor publishes (see [Versions, drafts and publishing](versions.md)), the site has to be rebuilt before visitors see
the change. This feature asks for that rebuild (a *deploy*), keeps a log of deploys, and lets editors look at a draft
on the real site design before it goes live (a *preview*).

## What users can do

**Editors and admins**
- Publish, unpublish or otherwise change live content; the site rebuilds by itself shortly after (see
  [What requests a deploy](#what-requests-a-deploy)).
- See the site's deploy status in the admin sidebar and open **Recent deploys**: the last five deploys with their
  reasons, time and any error.
- Click **Deploy now** to rebuild the site at once, without waiting.
- Preview a draft page inside the visual editor (live, including unsaved changes) or in a new tab with **Preview**.
- Preview the draft in the language being edited, including a language that is not shown on the site yet.
- Preview an item template: it shows the newest published item of its collection.

**Admins**
- Set the **Deploy webhook URL** under **Settings → Deployment** (see [Theme and site settings](theme.md)). Without it
  nothing rebuilds the site automatically.
- See the theme editor's changes on the home page in a preview before saving.

**AI users** can create preview links (they may read pages), but cannot see the deploy log or start a deploy.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the deploy status and log | `deploy.read` | admin, editor |
| Deploy now | `deploy.trigger` | admin, editor |
| Set the deploy webhook URL | `settings.update` | admin |
| Create a page preview link | `pages.read` | admin, editor, ai |
| Create the theme preview link | `theme.read` + `pages.read` | admin, editor, ai |
| Read a draft through a preview link (site's /preview) | read token (scope `read`) whose user has `pages.read`, plus a valid preview token | the site's server |

Deploys are explicitly kept off the MCP server (`deploy.read` and `deploy.trigger` are on its never-exposed list in
`shade/features/ai/server/mcp/tools.ts`). Content changes that cause a deploy have their own permissions, for
example `pages.publish` (admin, editor; never ai).

## In the admin

**Deploy status (sidebar, all screens).** Shown at the bottom of the sidebar to users with `deploy.read`
(`DeployStatus.vue`, mounted in `apps/admin/app/layouts/default.vue`). It shows the latest deploy:

| Status of the latest deploy | Label |
| --- | --- |
| `pending` (webhook call under way) | Deploying… (spinning icon) |
| `sent`, the builder has not reported (yet, or never: a builder that does not report) | Sent to the builder |
| `sent`, the builder reported a successful build | Site up to date |
| `sent`, the builder reported a failed build | Build failed (the error is in the popover) |
| `failed` (error or non-2xx answer) | Deploy failed |
| no deploys yet | Not deployed yet |

The builder's report comes in at `POST /api/public/deploys/report` (`reportBuild`, permission `deploy.read`, the
site's read token): `{ ok, error?, startedAt }` marks every sent, unreported deploy from before the build started.
The sidebar keeps checking every 10 seconds while the latest deploy waits for a report, for at most 15 minutes after
it was sent (a builder that never reports is not polled forever).

- Clicking it opens a popover **Recent deploys** with the last five deploys: status, how long ago, the reasons (joined
  with commas) and the error, if any. Empty: "No deploys yet."
- The rocket button **Deploy now** (only with `deploy.trigger`, hidden while the sidebar is collapsed) fires a deploy
  immediately. Toasts: "Deploy requested", or "Could not start a deploy" with the reason (for example when no webhook
  is configured).
- It re-checks every 10 seconds while the latest deploy is pending, and for two minutes after any route change in the
  admin or a **Deploy now**, because deploys are debounced on the server and one may still be on its way.

**Settings → Deployment** (admins). Field **Deploy webhook URL**, described as "Called after publishing to rebuild the
site." Once saved, it is shown masked (`https://host/••••••••`) with a **Replace** button, because the URL usually
holds a secret token. Saving other settings shows "The site will rebuild."; changing only the webhook does not.

**Previews in the page editor** (see [Pages and the visual editor](pages.md)). The centre of the editor is an iframe
of the site's `/preview` route with a fresh preview link for the language being edited; it is re-linked when the
language changes. Unsaved edits are sent to the iframe and rendered there live. The toolbar's **Preview** button saves
pending changes, then opens a new preview link in a new tab ("Could not open the preview" on failure). If the site
cannot be reached, the editor still works without the preview.

**Theme editor** (see [Theme and site settings](theme.md)) shows the home page (or, without one, the most recently
changed page) through the same `/preview` route and applies unsaved theme tokens to it.

## On the website

**Deploys.** Visitors see the new content once the rebuild finishes. How the rebuild happens depends on the hosting
(see [Deployment](../deployment.md)):

- **Site runner** (Docker target `runner`, [decision 0017](../decisions/0017-one-image-every-client.md)). One image
  for every client builds that client's site from their own CMS:
  - Set the webhook to `http://<site container>:8081/rebuild?token=<SITE_REBUILD_TOKEN>`. The CMS posts without
    headers, so the token goes in the query (the runner also accepts `Authorization: Bearer`). Wrong or missing
    token: `401`. Without `SITE_REBUILD_TOKEN` set, every rebuild is refused. Accepted: `202 {"queued":true}`.
  - It builds on start and on each rebuild, one build at a time. Requests during a build give exactly one more build
    afterwards, however many arrived.
  - Each build goes into a new `builds/build-<timestamp>` folder. Then the `current` link is switched in one step, so
    visitors never see a half-built site. The site's Node server (islands, `/preview`) is restarted on the new build.
    The newest two builds are kept (`SITE_KEEP_BUILDS`), older ones removed.
  - A failed build leaves the previous site online. `GET :8081/health` answers
    `{ ok, busy, builds, failures, lastError, lastBuiltAt }`; `ok` is false until a first build succeeded and after
    a failed one, and after a failed build the status is **503**, so Docker's `HEALTHCHECK` marks the container
    unhealthy. Port 8081 stays internal.
  - After each build the runner reports the outcome to the CMS (`SHADE_API_URL`, `SHADE_API_TOKEN`), so the admin
    shows "Site up to date" or "Build failed" for the deploys that build took.
- **Webhook to another builder**, for example a Coolify static-site application's deploy webhook. The CMS only calls
  the URL; the builder rebuilds the whole static site. Such a builder does not report back, so the sidebar shows
  "Sent to the builder", not "Site up to date".

HTML is served with `Cache-Control: max-age=0, must-revalidate`, so a rebuilt page shows at once (also behind a CDN).

**Previews.**
- `GET /preview?token=…` is server-rendered (not part of the static output). It renders the draft version named in
  the token with the site's normal layout and blocks, marked `noindex`, `no-store`, and may only be framed by the site
  itself and the CMS (`frame-ancestors`). Missing token: `400`. Expired or unknown link: "This preview link has
  expired. Open the preview again from the editor."
- `POST /preview/fragment` renders unsaved content from the editor: body `{ token, content, media }`; it returns the
  page's blocks without layout, and the preview swaps them into `<main>`. Same token check (expired: `401`), same-origin
  only (`403` otherwise), content validated as a block tree (`400`), `405` for other methods. An item template is bound
  to its sample item here too.
- The static-site Caddy (`apps/site/Caddyfile`) answers `404` for `/preview*`: drafts only exist on the preview server
  or the runner (`Caddyfile.runner` proxies `/preview*` to the build's Node server).

**The read token.** The site never talks to the database: the build and the preview server read the CMS over HTTP
(`/api/public/*`) with `SHADE_API_TOKEN`, an API token with scope `read` (see [Deployment](../deployment.md), step 4).
The draft endpoint `/api/public/preview` needs both that read token and a valid preview token, so a preview link alone
does not open the API.

## What requests a deploy

Every request carries a short reason that ends up in the log. Verified in the code (`ctx.deploy.request` callers):

| Change | Reason in the log | Condition |
| --- | --- | --- |
| Publish a page or entry | `publish page "About"` | the collection has a public API (pages, posts, layout, forms, plugin collections) |
| Unpublish | `unpublish page "About"` | it was published |
| Delete | `delete post "…"` | it was live |
| Create / save in a collection without drafts | `create …` / `update …` | public API, and something changed |
| Page settings (title, slug, SEO) of a live page without other pending changes | `publish page "…"` | the settings are published right away |
| Pages or items that moved get redirects | `Redirects for moved pages` | a redirect was added |
| Add or remove a redirect | `Redirect /old` / `Redirect /old removed` | always |
| Theme | `update theme` | a token changed |
| Site settings (name, URL, languages, default SEO…) | `update site settings` | anything other than the webhook changed |
| Media alt text (any language) or focal point | `Media "hero.jpg" updated` | the file is used by published content |
| Plugin switched on/off | `Plugin <name> switched on` | the plugin has blocks, collections or public routes |
| Analytics switched on/off | `Analytics switched on` | always |
| Deploy now | `manual deploy` | a webhook is set |

Not deploying: saving drafts, media uploads and deletions, renaming a media file, and changing only the webhook URL.

## Rules and limits

- **Debounce.** Each request restarts a quiet period (default 30 seconds, `DEPLOY_DEBOUNCE_MS`). When it ends, one
  webhook call covers the whole burst; its reasons are stored deduplicated. Publishing ten pages in a minute is one
  deploy.
- **Capped wait.** A steady stream of changes still deploys at most 2 minutes after the first request of the burst
  (`DEPLOY_MAX_WAIT_MS`, never less than the debounce).
- **One call at a time.** A burst that ends while a call is running waits for it; two webhook calls never overlap.
- **The call.** `POST` to the webhook, no body, 10-second timeout. 2xx → `sent` with the response status; anything
  else or an error → `failed` with the status or message. The webhook URL is read when the call fires.
- **No webhook, no log.** Without a webhook URL, requests are dropped: no row, no call. Setting the URL later does not
  replay them; use **Deploy now**. **Deploy now** without a webhook is refused: "No deploy webhook configured".
- The system actor (CLI, jobs) is not stored as the requester; the first real user of the burst is.
- On shutdown the CMS fires a pending burst before closing. Requesting a deploy never fails the change that caused it.
- **Interrupted deploys.** A deploy still `pending` a minute after it started was cut off (the CMS stopped during the
  webhook call, which takes at most 10 seconds). The log reads it as `failed` with "Interrupted: the CMS stopped
  during the webhook call", so the sidebar stops waiting for it.
- **Preview links** last 10 minutes. They are signed with `APP_SECRET` (HMAC-SHA256, at least 32 characters) and name
  one page version and optionally a language. A tampered, foreign, malformed or expired token is refused. The page
  editor gets a new link a minute before its link expires and passes the token to the preview over the bridge
  (`token`), so live updates keep working without reloading it.
- A preview link is made for a given version or the latest one ("Save a draft first" when there is none). The language
  must be one of the site's languages; hidden languages can be previewed.
- An item template's preview shows the newest published item of its collection, or empty bindings when there is none.

## For developers

- **Code:** `shade/features/publishing/`
  - `server/deploy.ts`: `createDeployTrigger({ db, debounceMs, maxWaitMs, fetch, onError })` → `DeployTrigger`
    (`request(reason, actorId)`, `flush()`). One per CMS process, exposed to services as `ctx.deploy`.
  - `server/deploys.ts`: `listDeploys` (newest first, paginated), `requestDeploy` ("Deploy now": audit
    `deploy.trigger`, then `request` + `flush`).
  - `server/deploys.sql.ts`: table `deploys` (`status` pending/sent/failed, `reasons` jsonb, `response_status`,
    `error`, `requested_by_id`, `created_at`, `finished_at`). Types `Deploy`/`DeployStatus` live in
    `shade/features/settings/shared/settings.ts`, with `deployWebhookUrl`.
  - `server/preview.ts`: `signPreviewToken`, `verifyPreviewToken`, `PREVIEW_TOKEN_TTL_SECONDS`.
  - `server/public.ts`: `createPreviewLink`, `createThemePreviewLink`, `getPreviewPage` (plus the read API).
  - `shared/public.ts` (`PreviewTokenPayload`, `PreviewLink`), `shared/bridge.ts` (editor ↔ preview messages).
  - `admin/components/DeployStatus.vue`, `admin/locales/{en,nl}.json` (`publishing.deployStatus.*`).
- **Wiring:** `apps/admin/server/app/runtime.ts` creates the trigger lazily (falls back to a logging stub if it cannot
  be created) and flushes it in `close()`; `apps/admin/server/plugins/shade.ts` calls that on shutdown.
  `apps/admin/server/app/http/context.ts` puts it on the request context.
- **API routes:**
  - `GET /api/deploys` (log), `POST /api/deploys` (Deploy now, `202`): `routes/admin/content.ts`.
  - `POST /api/pages/:id/preview` `{ versionId?, locale? }` → `{ token, url, expiresAt }`: `routes/admin/pages.ts`.
  - `POST /api/theme/preview`: `routes/admin/content.ts`.
  - `GET /api/public/preview?token=…` (read token): `routes/admin/read-api.ts`.
- **Site:** `apps/site/src/pages/preview.astro`, `apps/site/src/pages/preview/fragment.astro`,
  `apps/site/src/scripts/preview-bridge.ts`, `apps/site/src/lib/shade.ts` (sdk client with `SHADE_API_TOKEN`).
- **Runner:** `apps/site/runner/runner.mjs` (`createBuildQueue`, `tokenMatches`, `astroCli`; env `SITE_DIR`,
  `SITE_BUILDS_DIR`, `SITE_REBUILD_TOKEN`, `SITE_CONTROL_PORT` (8081), `SITE_SERVER_PORT` (4321),
  `SITE_KEEP_BUILDS` (2), `SITE_MEDIA_CACHE` (`<builds>/media-cache`, media kept between builds)),
  `apps/site/Caddyfile.runner`, `apps/site/Dockerfile` (target `runner`).
- To make a new change deploy: call `ctx.deploy.request(reason, ctx.actor.id)` after the transaction commits.

## Tests

- `shade/features/publishing/server/deploy.test.ts` (Postgres): a burst becomes one logged call with deduplicated
  reasons; failures are logged as `failed`; no webhook means no call and no row; **Deploy now** is refused without a
  webhook and for the ai role, and works for admin; a deploy cut off during its call reads as failed.
- `shade/features/publishing/server/preview.test.ts` (unit): tokens round-trip until expiry; tampered, foreign and
  malformed tokens are refused; short secrets throw.
- `shade/features/publishing/server/public.test.ts` (Postgres): preview links, preview in another (hidden) language,
  unknown language refused, theme preview on the home page or latest page.
- `shade/features/publishing/server/items.test.ts`: an item template previews with the newest item.
- Deploy reasons are asserted in `pages.test.ts`, `collections.test.ts`, `media.test.ts`, `redirects.test.ts`,
  `analytics.test.ts` and `plugins.test.ts`.
- `apps/site/runner/runner.test.ts`: builds one at a time with one extra build for any number of requests; a failed
  build is recorded and the next carries on; the token check; finding the Astro CLI.
- `e2e/tests/deploy.spec.ts` (Playwright): **Deploy now** without a webhook is refused; with a stand-in webhook the
  sidebar shows "Sent to the builder", and with a failing one "Deploy failed" with the answer in **Recent deploys**.
- `e2e/site-tests/site.spec.ts` (Playwright): the page editor previews unsaved changes live and selects blocks
  clicked in the preview; the preview follows the theme editor.

## Open points

None known.
