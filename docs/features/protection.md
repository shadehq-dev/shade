# Request protection

The API that SHADE's admin and website talk to is reachable from the internet, so it guards itself against abuse.
It limits how often one client may call sensitive routes (sign-in, forms, checkout), makes sure a retried checkout
does not create a second order, checks who sent incoming webhooks, caps the size of requests, and only lets the
client's own website call the visitor routes from a browser. Rate limits and idempotency keys (explained below) are
stored in Postgres, so they hold when several API processes run side by side. This is a foundation service in core;
nobody switches it on or off.

## What users can do

Nobody configures request protection in the admin. What people notice:

Visitors:

- After too many form submissions, bookings, checkouts or sign-in attempts in a short time, they get a "try again
  later" message instead of the normal result (see [What visitors and editors see](#what-visitors-and-editors-see)).
- Pressing "pay" twice, or a network retry during checkout, does not start two orders or payments.
- Bots that fill in the hidden "Website" field of a form, send it within 3 seconds of loading the page, or leave out
  how long it was open, get a normal "sent" answer, but nothing is stored or emailed.

Editors and admins:

- After 10 sign-in attempts (or 10 two-factor codes) from one IP address within 15 minutes, sign-in is refused for
  the rest of that quarter hour.

Developers and the people running the instance:

- Set the request size limit (`BODY_LIMIT_BYTES`), the site's address (`SITE_URL`) and the role of each API process
  (`SHADE_API_ROLE`) through environment variables (see [../deployment.md](../deployment.md)).
- Give a plugin route a rate limit, an idempotency requirement or a webhook signature check with one option each
  (see [For developers](#for-developers)), and let a plugin's screens or site parts load from an outside host
  (`contentSecurity` in its manifest).

Admins:

- See refused sign-in bursts in the audit log (`protection.rate-limited`), once per address and window.

## Who may do it

Request protection has no permissions of its own: it applies to everyone, before or around the normal permission
checks. Rate limits on plugin routes run even before authentication, so floods are refused cheaply.

| Action | Permission | Roles |
| --- | --- | --- |
| Change limits, the body limit, CORS origin or API role | none: code and environment variables | developers / whoever deploys |
| Be rate limited | none | everyone, including signed-out visitors and API tokens |

## In the admin

Nothing directly: there is no screen or setting. The only place editors meet it is the sign-in page
(**Sign in**, route `/login`), which shows the API's error message when the sign-in limit is reached.

## On the website

- Forms (the form builder's **Form** block and the appointments booking block) carry a hidden
  honeypot field named `website` (labelled "Website", hidden from screen readers and skipped by Tab) and send how
  long the page was open (`elapsedMs`). See [website.md](website.md) and, for visitor accounts,
  [visitors.md](visitors.md). Forms get their own page later.
- On a 429 answer the site's scripts show their own "too many" text, in Dutch or English (below).
- The cart (commerce plugin) sends an `Idempotency-Key` with each checkout attempt and keeps it for retries of that
  attempt (`shade/plugins/commerce/site/Cart.astro`).

### What visitors and editors see

| Situation | HTTP answer | What is shown |
| --- | --- | --- |
| Over a rate limit | 429, `{ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } }`, `Retry-After` header | Form block: "You just sent this a few times. Please try again in a few minutes." Booking: "You just booked a few times. Please try again in a few minutes." Cart and account page: "Too many attempts. Try again in a minute." Admin sign-in: "Too many requests. Try again later." (Dutch: "Te veel verzoeken. Probeer het later opnieuw.", from the admin's message dictionary). |
| Honeypot filled, form sent within 3 s, or `elapsedMs` left out | 200 `{ ok: true }` | The form's normal success message (nothing is stored) |
| Request body too large | 413, plain text "Payload Too Large" | The form's generic "did not work" text |
| Media upload request too large | 422 `VALIDATION`, "Upload too large" | The admin's error message |
| Idempotency key missing or malformed | 422 `VALIDATION`, issue on `Idempotency-Key` | — |
| Same key, different request body | 422 `VALIDATION`, "This Idempotency-Key was used for a different request" | — |
| Same key while the first request still runs | 409 `CONFLICT`, "A request with this Idempotency-Key is still running" | — |
| Same key and body after it finished | The stored status and body again, with header `Idempotent-Replayed: true` | Same as the first time |
| Webhook with a bad or missing signature | 401 `UNAUTHORIZED`, "Invalid signature" | — |
| Admin route on a `public`-role process, or visitor route on an `admin`-role process | 404 | — |

The Dutch texts on the website exist next to the English ones (e.g. "Te veel pogingen. Probeer het over een minuut
opnieuw."); the site picks them by the page's language.

## Rules and limits

### Rate limits

A **rate limit** allows a client a number of requests per time window. SHADE uses a sliding window, estimated from
two fixed ones: the clock is cut into blocks of the window length (e.g. 12:00–12:10), and a request counts this
block's requests plus the previous block's, weighted by how much of the previous block still lies within the last
window length. So a client cannot send the full limit at the end of one block and again at the start of the next.
Refused requests count too.

| Route | Limit | Window | Keyed by |
| --- | --- | --- | --- |
| `POST /api/auth/login` (editor sign-in) | 10 | 15 min | IP |
| `POST /api/auth/two-factor` (editor two-factor code) | 10 | 15 min | IP (separate budget from login) |
| `/api/auth/passkey/generate-authenticate-options`, `/api/auth/passkey/verify-authentication` (editor passkey sign-in) | 10 | 15 min | IP (a budget each) |
| `POST/GET /api/mcp` (MCP server) | 120 | 1 min | API token |
| `POST /api/visitor/forms/:id/submit` (form builder) | 5 | 10 min | IP |
| `POST /api/visitor/analytics/hit` (page views) | 120 | 1 min | IP |
| `GET /api/visitor/appointments/slots` | 120 | 10 min | IP |
| `POST /api/visitor/appointments/book` | 5 | 10 min | IP |
| `POST /api/visitor/commerce/checkout` | 10 | 1 min | IP |
| `GET /api/visitor/commerce/stock` | 120 | 1 min | IP |
| `GET /api/visitor/commerce/cart` | 120 | 1 min | IP |
| `GET /api/visitor/commerce/orders/:id/status` | 60 | 1 min | IP |
| `POST /api/visitor/auth/*` (visitor accounts: sign-in, sign-up, reset …) | 10 | 1 min | IP, a budget per action (`visitor.auth.sign-in`, …) |
| `GET /api/visitor/auth/*` (reading the session) | 120 | 1 min | IP |
| `GET /api/visitor/account/data` (a visitor's own data) | 10 | 1 h | IP |
| `POST /api/visitor/payments/webhook` (Mollie) | 300 | 1 min | IP |

- Each route has its own budget (a name such as `forms.submit` or `commerce:POST /checkout`), so filling one form
  does not use up another's.
- **IP** is the visitor's address (`clientIp`, `apps/admin/server/app/http/client-ip.ts`): `X-Forwarded-For` plus
  the connection's address, read from the right, past our own proxies on the internal network (10/8, 172.16/12,
  192.168/16, loopback, link-local, IPv6 ULA; `shade/platform/internal-networks.ts`). What a visitor writes in the
  header itself ends up further left and is ignored. Better Auth reads it the same way (`trustedProxies`), and the
  site's Caddy keeps the visitor's address in the header (`trusted_proxies static private_ranges`). **Token** is the
  bearer token from the `Authorization` header.
- The IP or token is never stored: the key is an HMAC (a keyed hash) of it with `APP_SECRET`, cut to 32 characters.
- Every limited response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds until the
  window ends); a refused one also carries `Retry-After`.
- Counting is one atomic database statement, so parallel requests can never slip past the limit.
- Sign-in is counted after the input is parsed: malformed requests are refused (422) without counting.
- The MCP limit is applied after the token check, so requests with an invalid token get 401 and are not counted.
- Every other route (the editors' API, the read API for the site build, uploads) has no rate limit.
- Visitor accounts use SHADE's limiter too: Better Auth's own is off, because it keeps its counts in each process's
  memory and cannot see the visitor's address behind the proxy.
- **Audited refusals**: editor and visitor sign-ins record the first refused request of an address per window as
  `protection.rate-limited` (target type `route`, the limit's name; meta: the client's hashed key, never the IP).
  Other limits are not audited: a flood of page views is no event.

### Idempotency keys

An **idempotency key** is a random string the browser sends with a request that must not run twice (a checkout).
If the same request arrives again with the same key, the server answers with the first result instead of running
it again.

- Only plugin routes marked `idempotent` require one. Today that is `POST /api/visitor/commerce/checkout` only.
- Header `Idempotency-Key`, 8–128 printable ASCII characters (no spaces).
- A key belongs to one route (`<METHOD> <path>`); the same key on another route is a separate request.
- The request body is fingerprinted (SHA-256) to spot a key reused for a different request.
- Successful and 4xx answers are stored and replayed. A 5xx answer or a crash frees the key, so the client can
  retry with the same key.
- Keys are kept for **24 hours** (`IDEMPOTENCY_TTL_MS`), then count as new.
- The commerce checkout also refuses to make a second order for the same key in its own table, so a retry after
  24 hours still finds the first order.

### Webhook signatures

- **Payments (Mollie)**: `POST /api/visitor/payments/webhook` has **no** signature check, because Mollie does not
  sign its webhooks; it is limited to 300 calls a minute per IP, so nobody can make the API call Mollie endlessly.
  The body only names a payment (`id=tr_…`, checked against a strict pattern); SHADE then fetches that payment from
  Mollie and trusts only Mollie's answer. Unknown payments are ignored, and a paid amount or currency that differs
  from what was asked counts as failed. See decision [0006](../decisions/0006-hosted-payments.md).
- **Plugin webhooks**: a plugin route can declare `webhook: { header, secret }`. The dispatcher then checks an
  HMAC-SHA256 signature of the raw body (hex, base64 or `sha256=`-prefixed, compared in constant time) using the
  plugin's secret setting. While that setting is empty, every call is refused with 401. It is there for plugins
  that receive webhooks; none in the catalog does yet, so it is tested through a test route.

### Request size

- `BODY_LIMIT_BYTES` (default 1 MiB, at least 1024) caps every request under `/api`, including visitor routes and
  webhooks. Over the limit: 413.
- The one exception is `POST /api/media` (uploads), which allows ten times the per-file limit (10 × 20 MB) per
  request, and refuses each file over 20 MB (`MAX_UPLOAD_BYTES`). See [media.md](media.md).

### Browser origins (CORS)

**CORS** decides which other websites' scripts a browser lets call the API.

- Visitor routes (`/api/visitor/*`) allow only the site's origin, taken from `SITE_URL`; methods GET and POST;
  preflight answers cached for 10 minutes. No cookies are sent, except to visitor accounts
  (`/api/visitor/auth/*` and `/api/visitor/account/*`), which allow credentials for that same origin. Better Auth for visitors also only trusts
  that origin.
- Admin routes have no CORS headers at all, so other websites' scripts cannot call them. The editors' session
  cookie is httpOnly and `SameSite=Lax`, which blocks cross-site POSTs (CSRF). Editor auth (passkeys) is bound to
  `PUBLIC_URL`'s host and origin.
- **Same origin for changes** (`sameOrigin`, `apps/admin/server/app/http/origin.ts`): every POST, PUT, PATCH or
  DELETE to the admin's session routes (sign-in included, and plugin routes) is refused with 403 FORBIDDEN "Requests
  from other sites are refused" when its `Origin` is not `PUBLIC_URL`'s origin or the browser says
  `Sec-Fetch-Site: cross-site`. Requests without those headers (scripts, CLI tools) pass; token routes
  (`/api/public`, `/api/mcp`) and visitor routes have their own rules.
- Page-view hits are sent with `sendBeacon` as text, so the browser sends no preflight.

### The admin/public role split

One image runs in one of three roles (`SHADE_API_ROLE`, decision [0010](../decisions/0010-admin-and-api-one-app.md)):

| Role | Serves |
| --- | --- |
| `admin` | Admin screens, editors' API (`/api/*`, session cookie), read API (`/api/public/*`, read token), MCP (`/api/mcp`, MCP token), editors' plugin routes (`/api/plugins/*`), `/uploads`, `/health` |
| `public` | Only `/api/visitor/*` (forms, analytics, visitor accounts, payment webhook, plugins' `public` routes) and `/health`; everything else answers 404 |
| `all` (default) | Both, for development and small sites |

Splitting them means visitor traffic and floods hit separate processes that cannot reach editor routes or uploads,
and the public role can be scaled on its own. Within a process, plugin routes are only served under the prefix that
matches their auth mode: a `public` route is never reachable under `/api/plugins`, and vice versa.

### Security headers

Every response from the API app (`/api`, `/uploads`, `/health`) gets Hono's `secureHeaders` defaults:
`Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Origin-Agent-Cluster`,
`Referrer-Policy: no-referrer`, `Strict-Transport-Security` (180 days, subdomains), `X-Content-Type-Options:
nosniff`, `X-DNS-Prefetch-Control: off`, `X-Download-Options: noopen`, `X-Frame-Options: SAMEORIGIN`,
`X-Permitted-Cross-Domain-Policies: none`, `X-XSS-Protection: 0`. Files under `/uploads/` use
`Cross-Origin-Resource-Policy: cross-origin` so the site's `/preview` can load them. API answers also get
`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (they are data; uploads set their own).

**Content-Security-Policy** (what a page may load and run, so injected script does not run):
- **Admin screens** (served by Nuxt, `apps/admin/server/plugins/security-headers.ts`, policy in
  `apps/admin/server/app/http/csp.ts`): scripts only from the admin itself plus the page's own three inline
  scripts by hash (import map, color mode, runtime config), computed as the page is sent; inline styles allowed
  (Nuxt UI writes its theme colors at runtime); images and media from the admin and the media storage; frames
  from the site (the page editor's preview) and `https:` (the Site URL setting can change without a restart); the
  admin can't be framed (`frame-ancestors 'none'`, `X-Frame-Options: DENY`). Also `X-Content-Type-Options:
  nosniff` and `Referrer-Policy: no-referrer`. Icons are served by the admin (`/_nuxt_icon`), never from the
  Iconify API.
- **Site** (`apps/site/src/integrations/content-security.ts`): after the build, every page gets a
  `<meta http-equiv="content-security-policy">` with the hashes of its own inline scripts (analytics, small
  module scripts; structured data is not run), `wasm-unsafe-eval` for the Search block's Pagefind, inline styles
  (the theme), calls to the site and the CMS's visitor API (`SHADE_VISITOR_URL`, else `SHADE_API_URL`), and
  images also from the CMS's media origin (live data blocks, decision 0014), fonts from the site and the media
  origin (the theme's web fonts: the build copies them, the preview loads them from the CMS), and everything else
  from the site only. A meta policy can't limit framing; Caddy's `X-Frame-Options: SAMEORIGIN`
  does that.
- **The site's `/preview`** (server-rendered, so the build cannot add a meta tag): the site's middleware
  (`apps/site/src/middleware.ts`) sends the same policy as a header, with the hashes of the inline scripts it
  rendered, plus `frame-ancestors 'self'` and the CMS (only the visual editor may frame drafts). Not in
  `astro dev`.
- **Inline styles** are allowed on both (`style-src 'unsafe-inline'`): Nuxt UI writes its theme colors at runtime,
  and the site's theme variables and Pagefind are inline. CSS cannot run script; injected CSS could change how a
  page looks, which escaping and the HTML sanitizer prevent. This is the usual trade-off, by design.
- **Plugins' outside hosts**: a plugin's manifest may declare `contentSecurity: { site?, admin? }`, each by kind
  (`img`, `media`, `frame`, `connect`, `script`, `style`, `font`) with `https://` host names only (optionally a port,
  or `*.` for subdomains; the loader refuses anything else, `shade/platform/content-sources.ts`). The admin adds
  every catalog plugin's `admin` hosts (the admin is one app). The site adds the `site` hosts of the plugins that
  are on: the layout writes them into the page's `<head>` (`<meta name="shade-content-sources">`), and the policy
  reads them only from there, so content in the page body can never widen it.

### Form spam

The form builder and appointment booking share three measures: the honeypot field
`website`, a minimum fill time of 3 seconds (`MIN_FILL_MS`, each has its own copy of the constant; a request without
`elapsedMs` counts as too fast, since the site always sends it) and the route's per-IP rate limit. The form builder also accepts only published forms and only their own fields, and stores only a
keyed hash of the IP.

### Cleanup

The hourly retention job removes rate-limit windows and idempotency keys older than a day (retention kind
`request-protection`, fixed; see [Data retention](retention.md)), using the `window_start` and `created_at`
indexes. Old rows also go away as a side effect:

- `rate_limits`: when a client's first request of a new window arrives, that client's older windows for the same
  route are deleted.
- `idempotency_keys`: every idempotent request first deletes all keys older than 24 hours.

## For developers

- **Services**: `shade/platform/protection/protection.ts`: `hitRateLimit`, `startIdempotent`, `finishIdempotent`,
  `abandonIdempotent`, `verifyHmacSignature`, `clientKey`, `IDEMPOTENCY_TTL_MS`. Exported from
  `@shadecms/shade/core`. These take a database, not a `ServiceContext`: they are infrastructure, with no actor,
  permission check or audit entry.
- **Tables** (`shade/platform/protection/protection.sql.ts`, migration
  `shade/platform/db/migrations/0003_request_protection.sql`): `rate_limits` (key, window_start, count; primary key
  key + window_start) and `idempotency_keys` (key, route, request_hash, status `processing`/`done`,
  response_status, response_body, created_at; primary key key + route). Both are listed as core tables in
  `shade/features/entries/shared/registry.ts`.
- **HTTP**: `apps/admin/server/app/http/protection.ts`: `applyRateLimit` / `rateLimit` (middleware),
  `withIdempotency`, `applyWebhookSignature`. Used in `apps/admin/server/app/app.ts` (forms, analytics),
  `routes/admin/auth.ts` (sign-in), `routes/admin/mcp.ts` and the plugin dispatcher `routes/plugins.ts`.
- **Plugin routes** (`shade/platform/plugins/define.ts`, `PluginRoute`): `rateLimit: { limit, windowMs, key }`,
  `idempotent: true`, `webhook: { header, secret }`, `rawBody: true`. Visitor routes should always set a rate
  limit. See [../plugins.md](../plugins.md).
- **App setup** (`apps/admin/server/app/app.ts`): request id, logger, secure headers, body limit, CORS for
  `/api/visitor/*`, role-based mounting. Config in `apps/admin/server/app/config.ts` (`SHADE_API_ROLE`,
  `PUBLIC_URL`, `SITE_URL`, `APP_SECRET`, `BODY_LIMIT_BYTES`). The `public` role's 404 for admin screens is
  `apps/admin/server/middleware/role.ts`. Client IP: `requestMeta` in `apps/admin/server/app/http/auth.ts`.
- **Errors**: `RATE_LIMITED` maps to 429 in `apps/admin/server/app/http/errors.ts`; Hono's own 413 passes through.
- **Payment webhook**: `handlePaymentWebhook` in `shade/features/payments/server/payments.ts`;
  `parseWebhook` in `shade/features/payments/server/providers/mollie.ts`.
- **Spam checks**: `submitForm` in `shade/features/forms/server/forms.ts`, `submit` in
  `book` in `shade/plugins/appointments/server/service.ts`.

## Tests

- `shade/platform/protection/protection.test.ts` (unit + Postgres): HMAC signatures in hex, prefixed hex and
  base64, and refusal of wrong bodies, secrets, garbage and empty secrets; counting per client and a fresh count
  once the previous window has passed; no double burst at a window's edge; 20 concurrent hits never pass a limit of 5; idempotency claim, replay, mismatch,
  per-route keys, freeing after failure and expiry after a day.
- `apps/admin/server/app/http/protection.test.ts` (Postgres): 429 with `RateLimit-*` and `Retry-After` headers and
  a separate budget per IP; replay with `Idempotent-Replayed`, 422 for another body, a missing or short key; retry
  after a 5xx; only correctly signed webhooks pass.
- `apps/admin/server/app/http/csp.test.ts`, `apps/site/src/integrations/content-security.test.ts`: inline
  scripts allowed by hash (JSON data left out), no `unsafe-inline` scripts, the media, preview and visitor API
  origins; the site's policy goes right after `<meta charset>`, once; the preview's header policy with
  `frame-ancestors`; plugins' outside hosts added, on the site read only from the head.
- `shade/platform/content-sources.test.ts` and `shade/platform/plugins/loader.test.ts`: only `https://` host names
  are accepted; the site gets the hosts of plugins that are on, the admin those of every plugin.
- `apps/admin/server/app/visitor-routes.test.ts` (Postgres): visitor sign-ins limited per IP across two app
  instances, the burst audited once without the address; a visitor's own data only with a session.
- `shade/features/forms/server/forms.test.ts`, `shade/plugins/appointments/server/service.test.ts`: a submission
  or booking without `elapsedMs` is dropped quietly.
- `apps/admin/server/app/app.test.ts`: the policy on API answers; 413 over `BODY_LIMIT_BYTES`; the `public` role does not serve admin routes
  and the `admin` role does not serve visitor routes; CORS preflight allowed only for the site origin.
- `shade/features/payments/server/providers/mollie.test.ts`: the webhook body parser accepts only `tr_…` ids.
- `e2e/tests/security.spec.ts` covers two-factor and passkey sign-in, and opens the main admin screens (page
  editor, media, theme, settings, users, tokens, account, plugins, analytics, sign-in) without a single
  Content-Security-Policy violation, icons included. `e2e/site-tests/site.spec.ts` fails any site test that
  causes a violation (forms, shop, search, visitor accounts, analytics, preview). No Playwright test
  covers rate limits or the 429 messages on the site.

## Open points

None known.
