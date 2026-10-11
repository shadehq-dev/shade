# Analytics

Analytics counts how often the website's pages are viewed, by roughly how many visitors, and which other sites sent
them. SHADE counts this itself, on the client's own server, without cookies and without storing IP addresses or
browser details, and nothing is sent to another company. An admin switches it on; editors read the numbers on the
**Analytics** screen. It is one of the foundation services of [decision 0012](../decisions/0012-foundation-services.md).

## What users can do

**Admins**
- Switch counting on or off with the **Count page views** switch. The site then rebuilds, because the counting
  script is only included in the site while analytics is on.

**Editors, admins and AI users**
- Open the **Analytics** screen and choose a period: the last 7, 30 or 90 days.
- See the period's total page views and visitors, a bar chart of page views per day, the 20 most visited pages and
  the 10 sites visitors came from most.

**Visitors**
- Nothing to do or accept: while analytics is on, each page they open is counted once in the background. Browsers
  that send Do Not Track or Global Privacy Control are not counted.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Read the Analytics screen and report | `pages.read` | admin, editor, ai |
| Switch analytics on or off | `settings.update` | admin |
| Report a page view (site script) | none: public route | anyone (rate-limited) |

Roles are defined in `shade/platform/permissions.ts`. For editors and AI users the switch is shown but disabled.

## In the admin

**Analytics** in the sidebar (route `/analytics`, icon a column chart), visible to everyone with `pages.read`. The
admin is in English and Dutch; the labels below are the English ones.

- Top right: a **Period** select with **Last 7 days**, **Last 30 days** (default) and **Last 90 days**.
- **Counting visits** card: a short explanation (no cookies, no IP addresses stored, nothing shared with other
  companies, visitors recognised within one day only, browsers that ask not to be tracked are not counted) and the
  **Count page views** switch. After switching, a toast says **Analytics are on** / **Analytics are off** with "The
  site is rebuilt to include or leave out the counting."; on failure, **Could not switch analytics** with the reason.
- Two totals: **Page views** and **Visitors** for the period.
- **Per day**: a bar chart of page views for every day of the period (days without views show a minimal bar).
  Hovering a bar shows the date, its views and visitors. The first and last date are shown under the chart.
- **Most visited pages**: a table with **Page** (the path), **views** and **visitors**, top 20 by views. Empty
  text: "No page views counted in this period."
- **Came from**: referring host names with their views, top 10. Empty text: "No other sites linked here in this
  period."

The report contains only these four things (totals, daily series, pages, referrers). There is no breakdown by
device, browser, country or language; per-language pages show up as separate paths because their paths differ.

## On the website

- While analytics is on, the site layout (`apps/site/src/layouts/Base.astro`) includes a small inline script. It is
  left out of previews and is not there at all while analytics is off. The build learns whether it is on from
  `PublicSiteData.analytics`.
- The script does nothing when `navigator.doNotTrack === '1'` or `navigator.globalPrivacyControl` is set.
  Otherwise it sends one `navigator.sendBeacon` to `<visitor API>/api/visitor/analytics/hit` with
  `{ path: location.pathname, referrer: document.referrer }` as plain text (so the browser sends no CORS
  preflight). The visitor API address comes from the `shade-visitor-api` meta tag.
- No cookies are set (the site e2e test checks the browser has none after a counted view).

**Cookie banner.** The admin text, the shared schema comment and the screen's comment all state that no cookie
banner is needed for this analytics, because it sets no cookies, stores no IP addresses and shares nothing.
[Decision 0019](../decisions/0019-dutch-and-european-market.md) says analytics is privacy-friendly by default and
that anything needing consent goes through a consent banner provided by core. This page reports what the code and
decisions say; it is not legal advice.

## Rules and limits

**What is counted**
- One view per hit. A visitor counts once per day for the whole site and once per day per page.
- A visitor is recognised by a keyed hash (HMAC-SHA256 with a key derived from the instance's `APP_SECRET`, via
  the vault in `shade/platform/vault.ts`) of `analytics | day | IP | user agent`. The hash changes every day, so the
  same person on two days counts as two visitors: visitor totals over a period are the sum of the daily counts.
- Days are calendar days in Amsterdam (`Europe/Amsterdam`, [decision 0019](../decisions/0019-dutch-and-european-market.md)).
- The path is cut at `?` or `#` and loses its trailing slash (`/over-ons/?utm=x#team` counts as `/over-ons`).
- The referrer is kept as a host name only, lower case, without a leading `www.`, at most 253 characters. Links
  from the site's own host (from **Site URL** in settings) are not referrers. A referrer that is not a URL is
  dropped.

**What is ignored (silently, the route still answers 204)**
- Everything while analytics is off.
- Requests without a user agent, or whose user agent matches the bot list (`bot`, `crawl`, `spider`, `slurp`,
  `preview`, `monitor`, `headless`, `lighthouse`, `curl`, `wget`, `python`, `httpclient`, `facebookexternalhit`).
  Headless browsers count as bots.
- Paths not starting with `/`, and the site's own technical paths: `/preview`, `/account`, `/pagefind`, `/_astro`,
  `/_server-islands` (and anything under them).
- Hits with an invalid body: `path` over 500 characters, `referrer` over 2000.

**Privacy by construction**
- No cookies, no IP address and no user agent stored. The only per-visitor data is the daily hash in
  `analytics_seen`; rows from earlier days are deleted on each new hit.
- Counts are stored per day: views and visitors per day and path, and views per day and referring host.

**Limits**
- Rate limit on the hit route: 120 requests per minute per IP (keyed by an HMAC of the IP; see
  [protection](protection.md)). Over the limit it answers 429.
- Periods are only 7, 30 or 90 days; other values are refused with VALIDATION.
- Counts are kept indefinitely: there is no retention period or clean-up for `analytics_daily` and
  `analytics_referrers`. Switching analytics off keeps the counts.
- Switching on or off always requests a site rebuild and writes an audit entry ("Switched analytics on/off", target
  type `service`; see [audit](audit.md)). The deploy reason is "Analytics switched on/off" (see
  [publishing](publishing.md)).

## For developers

- Feature folder: `shade/features/analytics/`
  - `shared/analytics.ts`: `AnalyticsSettings` (`{ enabled }`), `AnalyticsHit` (`{ path, referrer? }`),
    `AnalyticsQuery` (`days` 7/30/90, default 30), `AnalyticsReport`.
  - `server/analytics.ts`: `isAnalyticsOn(db)`, `updateAnalyticsSettings(ctx, input)`, `recordHit(ctx, hit,
    { ip, userAgent }, now?)` (public, no permission check, needs `ctx.vault`), `getAnalytics(ctx, query, now?)`.
    The on/off setting is stored with the services settings (`readServiceSettings` / `writeServiceSettings`,
    service name `analytics`).
  - `server/analytics.sql.ts`: tables `analytics_daily` (key day + path; path `''` is the whole site),
    `analytics_seen` (key day + hash + path; scope `''` for the site), `analytics_referrers` (key day + host, index
    on day). Migration `shade/platform/db/migrations/0017_analytics.sql`.
  - `admin/pages/analytics.vue` and `admin/locales/{en,nl}.json`. Sidebar entry in `apps/admin/app/layouts/default.vue`.
- API routes:
  - `GET /api/analytics?days=7|30|90`: the report (`apps/admin/server/app/routes/admin/analytics.ts`).
  - `PUT /api/analytics/settings` with `{ enabled }`.
  - `POST /api/visitor/analytics/hit` (public role): defined inline in `apps/admin/server/app/app.ts`; reads the
    body as text, parses it as JSON against `AnalyticsHit`, takes IP and user agent from `requestMeta` (first
    `x-forwarded-for` entry behind the proxy).
- Site: `PublicSiteData.analytics` is filled by `getSiteData` in `shade/features/publishing/server/public.ts`; the
  script is in `apps/site/src/layouts/Base.astro`.
- `analytics` is a reserved name that plugins may not take (`shade/platform/plugins/loader.ts`).
- Layer: core today, listed as "Core (a plugin candidate)" in the feature index; see
  [plugins](../plugins.md) and [decision 0011](../decisions/0011-switchable-plugins.md) for the plugin model.

## Tests

- `shade/features/analytics/server/analytics.test.ts` (Postgres integration): only admins can switch it on and the
  switch requests a rebuild; views and daily visitors are counted, query and fragment are stripped, a visitor is new
  again the next day, older hashes are deleted, no IP is stored, links from the site itself are not referrers; bots,
  `/preview`, `/account`, non-paths and hits while off are ignored; a 12-day period is refused.
- `e2e/tests/analytics.spec.ts` (Playwright, admin): switches analytics on, posts a hit to the public route
  (expects 204), and finds the page and referrer on the screen over 90 days.
- `e2e/site-tests/site.spec.ts` ("analytics"): the built site sends the beacon, sets no cookies, and the page shows
  up in the report.
- `e2e/tests/zz-a11y.spec.ts`: the `/analytics` screen meets WCAG 2.1 AA.

## Open points

- Decision 0012 says the hit route "always answers 204". It answers 429 when rate-limited, and a body that is not
  valid JSON makes `JSON.parse` throw in `apps/admin/server/app/app.ts`, which would give a 500 (from reading the
  code; not covered by a test).
- Yesterday's visitor hashes are deleted only when the next hit arrives, not on a schedule: on a day without hits
  they stay until the next one.
- No retention limit or delete for the daily counts and referrers; they grow by one row per page per day.
- Decision 0012 says services stay dormant and appear in the admin once switched on; the Analytics sidebar entry is
  always shown to users with `pages.read`, also while analytics is off.
- The feature index calls analytics "a plugin candidate"; decision 0012 lists it as a foundation service in core.
  No decision records a move to a plugin.
- The consent banner provided by core (decision 0019) does not exist in the code yet; analytics does not use one.
- Visitors per page are summed over days, so on the top-pages table they are daily visitors added up, like the
  totals.
- A path is counted even if no such page exists (any path starting with `/` outside the excluded prefixes), so
  scripted hits can add made-up paths, within the rate limit.
