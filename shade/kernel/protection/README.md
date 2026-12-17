# Request protection

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Request protection](https://docs.shadehq.dev/guide/people-and-security/protection) in the docs is made of in the code, and its tests.

## Code

- **Services**: `shade/kernel/protection/protection.ts`: `hitRateLimit`, `RATE_LIMIT_UNAVAILABLE`,
  `startIdempotent`, `finishIdempotent`, `abandonIdempotent`, `clientKey`,
  `IDEMPOTENCY_TTL_MS`, `IDEMPOTENCY_STALE_MS`; `shade/kernel/protection/webhooks.ts` (incoming webhooks, decision 0002
  point 9.9, batch C1): `verifyWebhook`, `WebhookScheme`, `WEBHOOK_SCHEMES`, `WEBHOOK_TOLERANCE_MS`,
  `verifyByFetchingBack`. Exported from `@shadestack/core/services`; the module SDK's server entry exports
  `verifyByFetchingBack` and the types `ModuleRouteWebhook`, `WebhookScheme`, `FetchBackOptions` and
  `FetchBackVerdict`, experimental (decision 0012 point 6). They take the counters port (`hitRateLimit`) or a
  database, not a `ServiceContext`: they are infrastructure, with no actor, permission check or audit entry.
- **OAuth2** (decision 0002 point 9.9, batch C2): `shade/kernel/protection/oauth.ts`: `pkcePair`, `pkceChallenge`
  (`S256`), `oauthState`, `authorizationUrl` (SHADE's own parameters never replaced, `OAUTH_RESERVED_PARAMS`),
  `readTokenAnswer` and `OAuthTokenError` (`invalid_grant`, `refused`, `malformed`, `unavailable`; never a token in
  the message), `needsRefresh` (`OAUTH_REFRESH_MARGIN_MS`, a minute), `isLocalPath` (where the callback may lead),
  `OAUTH_STATE_TTL_MS`. Pure; the client that keeps the tokens is the module manager's (`modules/packages/packages/server/oauth.ts`).
- **Counters** (decision 0007 point 3; [Redis and the ports](https://docs.shadehq.dev/developers/redis#counters)): `hitRateLimit(counters,
  key, limit, windowMs)` counts on the counters port, in Redis, so every container of an instance shares each budget.
  A sliding window from two clock-aligned fixed windows: this window's counter is hit (`<key>:<window>`, kept two
  windows) and the previous one read with `peek`, weighted by how much of it still lies in the last `windowMs`. The
  keys are `<REDIS_PREFIX>counter:<limit name>:<client>:<window>`, the client an HMAC of the address, token, account
  or user with `APP_SECRET`. Without the port, or when Redis does not answer, it throws `UNAVAILABLE` (503): a limit
  never lets a request through uncounted. Until 23 October 2026 the counts were in Postgres (`rate_limits`).
  Each attempt is one Lua script (INCR, then PEXPIRE on the first), so a burst at once never passes a limit. What
  counts there: sign-in and the team's auth steps, the account API's (`account.auth.*`, `account.*`, the data
  route), error reports, the payment webhook, MCP, modules' declared and default route limits, the approval step's
  re-authentication, the sandbox bridge's call limit, and the daily limits of copies of the instance's data. A refusal
  answers 429 with `Retry-After` and `RateLimit-*` and is audited. Once the connection is known to be down a count
  fails at once, so a lost Redis answers quickly; the sandbox bridge then refuses an untrusted module's calls. The
  counters expire in Redis at most two windows after their first hit; the retention kind `request-protection` covers
  the idempotency keys only.
- **Tables** (`shade/kernel/protection/protection.sql.ts`): `idempotency_keys` (key, route, request_hash, status
  `processing`/`done`, response_status, response_body, created_at; primary key key + route), listed as a core table
  in `shade/modules/content/entries/shared/registry.ts` (with `rate_limits`, kept there so no collection takes the name).
- **HTTP**: `apps/api/src/http/middleware/protection.ts`: `applyRateLimit` / `rateLimit` (middleware),
  `withIdempotency`, `applyWebhook`, `withDelivery`. Used in `apps/api/src/routes/account.ts` (signed links, errors),
  `controllers/auth.ts` (sign-in), `routes/mcp.ts` and the module dispatcher `controllers/modules.ts`. It counts on
  the runtime's `redis.ports.counters`. The approval step's re-authentication (`packages.approve:<team member>`, 5 a
  quarter hour) counts on `ctx.counters`; the sandbox bridge's call limit (`sandbox.calls:<plugin>`, 600 a minute,
  `apps/api/src/sandbox/bridge.ts`) on the bridge context's counters, a fixed window from the module's first call.
- **Module routes** (`shade/kernel/modules/define.ts`, `ModuleRoute`): `rateLimit: { limit, windowMs, key }`,
  `idempotent: true`, `webhook: { scheme, secret, previousSecret? }` (`ModuleRouteWebhook`, checked by the loader's
  `webhookProblems` and the settings part), `rawBody: true`. The loader (`validateModule`,
  `rateLimitProblems`) checks the limit (decision 0009): public routes must set one, counted per `ip`; user routes
  count per `ip` or `user`; session and token routes per `ip` or `token`; `limit` a whole number of at least 1 and
  `windowMs` of at least 1000. User routes get `DEFAULT_USER_RATE_LIMIT` (60 a minute per
  user), counted per user (`applyRateLimit`'s `{ user: id }` key) after the session is read, and always
  `ACCOUNT_ROUTE_IP_LIMIT` (300 a minute per IP, named `<plugin>:<METHOD> <path>:ip`) before it. An idempotent
  user route keeps its keys per user (`withIdempotency(c, body, run, owner)`). See
  [Writing a module](https://docs.shadehq.dev/developers/modules).
- **App setup** (`apps/api/src/bootstrap/app.ts` and the route groups in `apps/api/src/routes/`): request id, logger, secure headers, body limit, CORS for
  `/api/v1/account/*`, role-based mounting (the `worker` container role mounts `/health` only). Config in `apps/api/src/config.ts` (`SHADE_API_ROLE`,
  `SHADE_API_URL`, `SHADE_ADMIN_URL`, `APP_SECRET`, `BODY_LIMIT_BYTES`; the site's origin is the Site URL setting, decision 0016). The `public` role's 404 for admin screens is
  `apps/api/src/bootstrap/app.ts` (route groups per role). Client IP: `requestMeta` in `apps/api/src/http/middleware/auth.ts`,
  with `clientIp` and `rateLimitSubject` in `apps/api/src/http/client-ip.ts`: per-IP limits count an IPv6 address by
  its /64 and an IPv4-mapped IPv6 address (`::ffff:203.0.113.7`, `::ffff:cb00:7107`) as its IPv4 address, which is
  also how `clientIp` tells our own proxies apart. Behind a static host's proxy, `proxiedClientIp` (same file) takes
  `X-Shade-Client-Ip` only when `X-Shade-Proxy-Secret` matches `SHADE_PROXY_SECRET` (`sameSecret`: SHA-256 digests
  compared with `timingSafeEqual`); a wrong secret falls back to `clientIp`, with one warning per process. The module
  dispatcher (`apps/api/src/http/controllers/modules.ts`) leaves the secret header out of a module's `request.headers`.
  Sign-in and sign-up are counted before Better Auth sees them
  (decision 0010); visitors' sign-in and email actions also per account (`ACCOUNT_LIMITS` in
  `apps/api/src/http/controllers/accounts.ts`, the body's `email` read from a copy of the request; sign-up and the
  confirmation again share `account.auth.email-account`, reset links have `account.auth.reset-account`).
- **Errors**: `RATE_LIMITED` maps to 429 in `apps/api/src/http/errors.ts`; Hono's own 413 passes through.
  `UNAVAILABLE` (a limit that cannot be counted) maps to 503 with `Retry-After: 5`, and the first of every five
  seconds goes to the error log.
- **Payment webhook**: the payments module's (`shadehq-dev/shade-plugin-payments`, `server/service.ts`), verified by
  fetching back (`verifyByFetchingBack`) with Mollie's id (`MOLLIE_WEBHOOK_ID` in its `server/mollie.ts`).
- **Spam checks**: `isSpam` (`shade/kernel/spam.ts`), used by the forms module's submit and by `book` in
  `modules/appointments/server/service.ts`.

## Tests

- **Secrets and `.env` files** (see the guide's *Secrets and `.env` files*):
  - `apps/api/test/sweep/secrets.test.ts`: a `.env` and a media-typed file next to the admin's built files and the
    uploads folder are never served, for fifteen ways of writing a path out of the folder (plain, `%2f`, `%5c`,
    `%2e%2e`, double-encoded, `....//`, `..;/`); an unexpected error answers a bare 500 without its message. Checked
    to fail when the admin's folder check is removed.
  - `test/scripts/secrets.test.ts`: git ignores `.env` and `.env.*` at every depth (not `.env.example`); `.dockerignore`
    leaves them out at every depth; a module made by `shade-module init` ignores them.
  - `shade-site`: `e2e/secrets.spec.ts`, the built site (pages and server bundle) holds neither the build token
    (`SITE_TOKEN_FILE` from `@shadestack/e2e/site-paths`) nor any `.env`, and answers none; `e2e/caddy.spec.ts` (with
    `SITE_IMAGES=1`), neither image carries a `.env` file (searched inside the container) or serves one.
  - `apps/api/test/sandbox/host.test.ts`: an untrusted module sees no environment variables and no server files.

- `shade/test/kernel/protection/webhooks.test.ts` (unit): plain HMAC in hex, prefixed hex and base64, refusing wrong
  bodies, secrets, garbage, empty secrets and a delivery id that can't be a key; Stripe's `t=,v1=` (several `v1`, the
  event id as the delivery id), the timestamp checked before the signature (stale either way, whatever the secret), a
  moved timestamp or a changed body refused; Standard Webhooks against the specification's example and SHADE's own
  outgoing signer, several signatures in the header, a replay outside the window stale, another id on a captured
  signature refused; the previous secret accepted while rotating, never a third; fetching back asks the provider only
  about an id of its shape, whole (no `../`, no prefix, no other field), and says `unknown` for one SHADE doesn't know.
- `shade/test/kernel/protection/protection.test.ts` (unit on the memory ports + Postgres): counting per client and a
  fresh count once the previous window has passed; no double burst at a window's edge; 20 concurrent hits never pass
  a limit of 5; each window's counter kept two windows; `UNAVAILABLE` without the counters or while they fail;
  idempotency claim, replay, mismatch, per-route keys, freeing after failure and expiry after a day; a row freed between
  the conflict and the read is claimed, not run without a claim; a claim left by a crash taken over after
  `IDEMPOTENCY_STALE_MS`, and the first request's late ending leaving the new claim alone; `purgeIdempotencyKeys`
  deleting every key stored before the period, whatever its route or state.
- `shade/test/kernel/scrub.test.ts` (unit): email addresses with letters beyond ASCII (umlauts, IDNs in Unicode and as
  `xn--`, Cyrillic and Greek) taken out whole, other words left alone, the length cut.
- `apps/api/test/http/middleware/protection.rate-limits.test.ts` (Valkey): two containers on one Valkey share every limit of the account API
  (`account.auth.read`, `account.confirm`, `account.data`, `links.view`, `errors.report`, `payments.webhook`), a
  token's (MCP) and a module route's declared limit, trusted or untrusted; 429 with the right `Retry-After` (the
  seconds until the aligned window ends, equal to `RateLimit-Reset`); keys under the instance's prefix, hashed, each
  expiring; another prefix has its own budgets; the refusal audited once. With Redis gone (the real driver at an
  address nothing listens on): signing in, for the team and accounts, gets 503 before Better Auth sees it, recorded in
  the error log, and every other limited route 503 at once.
- `apps/api/test/sandbox/bridge.test.ts` (Valkey): an untrusted module's 600 calls a minute shared by two containers,
  its egress in the same budget; 503 while the counters do not answer.
- `apps/api/test/http/middleware/protection.test.ts` (Valkey): 429 with `RateLimit-*` and `Retry-After` headers and
  a separate budget per IP; replay with `Idempotent-Replayed`, 422 for another body, a missing or short key; retry
  after a 5xx; only correctly signed webhooks pass; a delivery runs once (its retry replayed, a failed one run again,
  each call without an id); a captured Standard Webhooks request is a duplicate inside the window and stale after it;
  the previous secret accepted; refusals audited once a minute per route with why, still 401 when the audit fails.
- `apps/api/test/http/controllers/modules.webhooks.test.ts` (Postgres, the real app): core's `webhook-probe` fixture,
  written against the module SDK only, takes Stripe events and Standard Webhooks deliveries once each with its sealed
  secret settings; forged, changed, stale and unsigned calls 401 and audited; the previous secret only while it is
  set; every call refused while no secret is. `e2e/tests/incoming-webhooks.spec.ts`: an admin enters the secrets on the
  module's settings page, deliveries are taken once, a forged one shows in the audit log.
- `apps/api/test/http/csp.test.ts`, `apps/api/test/http/controllers/admin.test.ts`, shade-frontend's `packages/astro/test/integrations/content-security.test.ts`:
  inline scripts allowed by hash (JSON data left out), no `unsafe-inline` scripts, the media, preview and account API
  origins; on the site and the preview, `<style>` blocks and `style` attributes allowed by hash (the latter with
  `unsafe-hashes`, only on a page that has some) and no `unsafe-inline` styles; the site's policy goes right after
  `<meta charset>`, once; the preview's header policy with `frame-ancestors`; modules' outside
  hosts added, on the site read only from the head.
- `shade/test/modules/content/entries/shared/content-sources.test.ts` and `shade/test/kernel/modules/loader.test.ts`: only `https://` host names
  are accepted; the site gets the hosts of modules that are on, the admin those of every module.
- `apps/api/test/routes/user.test.ts` (Valkey): visitor sign-ins limited per IP across two containers, the burst
  audited once without the address; a visitor's own data only with a session.
- `apps/api/test/http/client-ip.test.ts`: the visitor's address read from the right past our proxies (also an internal
  proxy written as hex-mapped IPv6); an IPv6 address by its /64 however it is written (compressed, upper case, leading
  zeros, an IPv4 tail, a zone index); IPv4-mapped addresses, dotted and hex, as their IPv4 address; NAT64 by its /64;
  a static host's proxy trusted only with the right secret (compared whole, whatever its length), one valid address
  only, spoofed headers ignored without the setting or with a wrong secret, the warning said once.
- `apps/api/test/http/controllers/modules.account-routes.test.ts`: a module never gets the proxy secret header, and the visitor it
  names counts only with that secret.
- `apps/api/test/http/middleware/protection.auth-limits.test.ts` (Valkey, decision 0010; its assertions unchanged since the counters
  moved from Postgres): SHADE's limits in front of Better Auth for
  sign-in and sign-up, per IPv4 address, per IPv6 /64 and for mapped addresses, under a burst and for other spellings
  of the path; per user account: sign-in from 21 different /64s refused at the 21st, 3 sign-up and confirmation
  emails an hour together, 3 reset links an hour of their own, still sent once the sign-up budget is spent, 422
  without an address (see [Signing in](../../modules/team/team/README.md)).
- `apps/api/test/flows/account-confirm.test.ts` (Postgres): `POST /api/v1/account/confirm` limited to 10 a
  minute per address, the refusal audited.
- The forms module's and `shade-plugin-appointments`' `test/server/service.test.ts`: a submission
  or booking without `elapsedMs` is dropped quietly; `shade/test/kernel/spam.test.ts`: the check itself and its limit.
- `apps/api/test/bootstrap/app.test.ts`: the policy on API answers; 413 over `BODY_LIMIT_BYTES`; the `public` role does
  not serve admin routes, the data API or MCP, but serves the content API (without the build's route), and the `admin`
  role does not serve the account API; CORS preflight allowed only for the site
  origin.
- shade-plugin-payments `test/server/mollie.test.ts`: the webhook is verified by fetching back, asking Mollie only
  about a whole `tr_…` id.
- `e2e/tests/security.spec.ts` covers two-factor and passkey sign-in, and opens the main admin screens (page
  editor, media, theme, settings, accounts, tokens, account, modules, sign-in) without a single
  Content-Security-Policy violation, icons included. `site/e2e/site.spec.ts` fails any site test that
  causes a violation (shop, search, accounts, preview). No Playwright test
  covers rate limits or the 429 messages on the site.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Sign-in and every other change sent from another website are refused (403, `sameOrigin`), so another site cannot sign
  a visitor's browser in to an account here (login CSRF).
- Full table of rate-limited routes (limit / window / key): `POST /api/auth/login` 10/15 min/IP; `POST
  /api/auth/two-factor` 10/15 min/IP (separate budget from login); `/api/auth/passkey/generate-authenticate-options`
  and `/api/auth/passkey/verify-authentication` 10/15 min/IP, a budget each; `POST/GET /api/mcp` 120/1 min/API token;
  `POST /api/v1/account/analytics/hit` 120/1 min/IP; `GET
  /api/v1/account/appointments/slots` 120/10 min/IP; `POST /api/v1/account/appointments/book` 5/10 min/IP; `POST
  /api/v1/account/commerce/cart/checkout` 10/1 min/IP; `GET /api/v1/account/commerce/cart/view` 240/1 min/IP; `POST
  /api/v1/account/commerce/cart/add` 60/1 min/IP; `POST /api/v1/account/commerce/cart/set` 120/1 min/IP; `GET
  /api/v1/account/commerce/product` 240/1 min/IP; `GET /api/v1/account/commerce/order-status` 60/1 min/IP; accounts' sign-in routes (`POST
  /api/v1/account/sign-in`, `sign-up`, `sign-out`, `password-reset`, `password-reset/confirm`, `account/delete`) 10/1
  min/IP, a budget per action (`account.auth.sign-in`, …); `POST /api/v1/account/sign-in` on top 20/15 min per account (the
  address signed in with); `POST /api/v1/account/sign-up` on top 3/1 h per account (the address the email goes to);
  `POST /api/v1/account/password-reset` on top 3/1 h per account, own budget; `POST /api/v1/account/confirm` 10/1
  min/IP and on top 10/15 min per confirmation link; `GET /api/v1/account/session` 120/1 min/IP; `GET
  /api/v1/account/data` 10/1 h/IP; `POST /api/v1/account/payments/webhook` 300/1 min/IP; plugin user route (`auth:
  'user'`) default 60/1 min per user; every plugin user route before the session is read 300/1 min/IP; `POST
  /api/v1/account/errors` 30/10 min/IP (site origin only, 16 KB). Budget names such as `links.view` or `commerce:POST
  /checkout`. A user's sign-in/email request without an email address is refused (422) before Better Auth sees it.
- The client key is an HMAC (keyed hash) of the IP or token with `APP_SECRET`, cut to 32 characters; the IP or token is
  never stored.
- Every limited response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds until the
  window ends); a refused one also `Retry-After`. The 429 body is `{ error: { code: 'RATE_LIMITED', message: 'Too many
  requests. Try again later.' } }`; the admin's Dutch text comes from the admin's message dictionary. With Redis down:
  503 "Requests cannot be counted just now. Try again shortly." with `Retry-After: 5`. Counting is one atomic step in
  Redis shared by every container, so parallel requests never slip past and more containers never mean more requests; a
  Redis restart starts counts again.
- Editor sign-in is counted after the input is parsed: malformed requests are refused (422) without counting. The MCP
  limit is applied after the token check, so requests with an invalid token get 401 and are not counted. Every other
  route (the admin API, the content API for the site build, uploads) has no rate limit. Rate limits on module routes
  run before authentication, so floods are refused cheaply. A module with a public route counted per token, or a limit
  below one request or a window under a second, is refused by the loader (decision 0009).
- Accounts use SHADE's limiter: Better Auth's own is off, because it keeps its counts in each process's memory and
  cannot see the visitor's address behind the proxy. SHADE counts sign-in and sign-up before Better Auth (decision
  0010), so a flaw in Better Auth's own limiter (it once counted IPv6 addresses one by one) never opens sign-in. The
  path is read as a router would match it: `//sign-in/email` or `/SIGN-IN/email` counts against the same budget as
  `/sign-in/email`. A /48 network (cheap from tunnel brokers and many hosts) holds 65,536 /64s, hence the per-account
  limits.
- Client IP: `X-Forwarded-For` plus the connection's address, read from the right past SHADE's own proxies on the
  internal network (10/8, 172.16/12, 192.168/16, loopback, link-local, IPv6 ULA; `shade/kernel/internal-networks.ts`);
  what a visitor writes in the header ends up further left and is ignored. Better Auth reads it the same way
  (`trustedProxies`), and the site's Caddy keeps the visitor's address in the header (`trusted_proxies static
  private_ranges`). The token key is the bearer token from the `Authorization` header. One connection usually holds a
  whole IPv6 /64, so a fresh address inside it gets no new budget.
- The `protection.rate-limited` audit entry has target type `route` (the limit's name) and meta the client's hashed
  key, never the IP. It is written by `recordRefusal` (`modules/audit/audit/server/refusals.ts`, plan F2a) once per client
  and window, also while refusals go on into later windows: its marker is a fixed window of its own on the counters
  port (`refusal:rate-limit:<name>:<client>:<window>`), not the limit's sliding estimate. An audit that cannot be
  written is reported to the error log and the answer stays 429.
- Idempotency rules: only module routes marked `idempotent` require a key (today only `POST
  /api/v1/account/commerce/cart/checkout`); header `Idempotency-Key`, 8–128 printable ASCII characters, no spaces; a key
  belongs to one route (`<METHOD> <path>`), the same key on another route is a separate request; the body is
  fingerprinted (SHA-256) to spot reuse; successful and 4xx answers are stored and replayed with header
  `Idempotent-Replayed: true`; a 5xx or an exception frees the key; a request that never ended (its container crashed
  or restarted) holds it for 5 minutes (`IDEMPOTENCY_STALE_MS`, Node's request timeout, past which no client still
  waits), and the same request then takes it over, so a retry gets 409 until then; kept 24 hours
  (`IDEMPOTENCY_TTL_MS`), then the key counts as new; the commerce checkout also refuses a second order for the same
  key in its own table. Answers: missing/malformed key 422 VALIDATION (issue on `Idempotency-Key`); same key other
  body 422 "This Idempotency-Key was used for a different request"; same key while running 409 CONFLICT "A request
  with this Idempotency-Key is still running". The site's cart (`modules/commerce/site/Cart.astro`) sends the key with
  each checkout attempt and keeps it for retries of that attempt.
- An idempotent request first deletes its own key when it is older than 24 hours; the hourly retention kind
  `request-protection` removes the other keys older than a day using the `created_at` index. A key's `created_at` is
  when its current claim was made. Rate-limit counts expire at most two windows after their first request.
- Module webhooks (decision 0002 point 9.9, batch C1; experimental): a route declaring `webhook: { scheme, secret,
  previousSecret? }` is checked before its handler, over the raw body as it arrived, in this order:
  1. The timestamp, for `stripe` (`t=` in `Stripe-Signature`) and `standard` (`webhook-timestamp`): within five
     minutes either way (`WEBHOOK_TOLERANCE_MS`), else refused before any signature is computed.
  2. The signature, with the current secret setting and, while the provider rotates, the previous one (both sealed in
     the vault, `settings.secrets`; at most two), every candidate compared in constant time: `hmac` signs the raw body
     (hex, base64 or `sha256=`-prefixed, in its `header`), `stripe` `<t>.<body>` (hex `v1=`, the secret as text) and
     `standard` `<id>.<timestamp>.<body>` (base64 `v1,`, the bytes of the `whsec_` secret).
  3. The delivery id (`hmac`: `deliveryIdHeader`, if declared; `stripe`: the event's `id`; `standard`: `webhook-id`,
     which is signed) is an idempotency key of the route (`webhook <plugin>:<METHOD> <path>`, kept a day): a delivery
     handled before gets its first answer again (`Idempotent-Replayed: true`) without the handler, one still running
     409, and a failed one (an exception or a 5xx) frees its id for the provider's retry.

  Every refusal (`no-secret`, `no-signature`, `stale`, `bad-signature`, `bad-delivery-id`) is 401 UNAUTHORIZED
  "Invalid signature", never saying why. Why is audited as `protection.webhook-refused` (target type `route`, meta
  `reason`) by `recordRefusal`, once per route a minute on the counters port (`refusal:webhook:<name>:<window>`), so a
  flood of forgeries is one entry; an audit that cannot be written goes to the error log and the answer stays 401. Webhook routes are trusted modules' (a sandbox package's
  routes have no `webhook`), never user routes and never `idempotent`. Core's fixture `webhook-probe` receives Stripe
  and Standard Webhooks; no catalog module receives webhooks yet. The `hmac` scheme signs no timestamp, so a replay
  is stopped only by its delivery id, for a day: prefer a provider's timestamped scheme where it has one.
- Verifying by fetching back: a provider that signs nothing (Mollie) is verified with `verifyByFetchingBack(rawBody,
  { field, pattern, fetch })`. The body's form field or JSON key must hold an id that is the provider's `pattern`
  whole (at most 128 characters), or nothing is asked (`no-id`); the resource's state is what the provider's API
  answers with SHADE's own credentials, never what the request says (`unknown` when SHADE doesn't know it). The
  Mollie webhook `POST /api/v1/account/payments/webhook` works so (`webhookId` on the payment provider port), and is
  limited to 300 a minute per IP so nobody can make the API call Mollie endlessly; its body only names a payment
  (`id=tr_…`).
- Request size: `BODY_LIMIT_BYTES` (default 1 MiB, at least 1024) caps every request under `/api`, including the user
  API and webhooks; over it Hono answers 413 plain text "Payload Too Large". The exceptions are the media uploads:
  `POST /api/media` allows ten times the per-file limit (10 × 20 MB, so one video of 100 MB fits) per request, and
  `POST /api/media/:id/replace` one file of 100 MB, both refusing more with 422 VALIDATION "Upload too large"; the
  service refuses each file over its type's limit (`maxUploadBytes`: 100 MB for video and audio,
  `MAX_PLAYABLE_UPLOAD_BYTES`, 20 MB for everything else, `MAX_UPLOAD_BYTES`).
- CORS: the account API (`/api/v1/account/*`) allows only the site's origin, from the Site URL setting (and the frontends');
  methods GET and POST; preflight cached 10 minutes; no cookies except to the accounts' sign-in routes
  (`/api/v1/account/session`, `sign-in`, `sign-up`, `sign-out`, `password-reset`) and `/api/v1/account/*`, which
  allow credentials for that origin and refuse a request from another site.
  Admin routes have no CORS headers. The team's session cookie is httpOnly and `SameSite=Lax` (blocks cross-site POSTs,
  CSRF). Editor auth (passkeys) is bound to the admin's address (`SHADE_ADMIN_URL`, else `SHADE_API_URL`): host and
  origin. `sameOrigin` (`apps/api/src/http/middleware/origin.ts`): every POST, PUT, PATCH or DELETE to the admin's
  session routes (sign-in and module routes included) is refused 403 FORBIDDEN "Requests from other sites are refused"
  when `Origin` is not the admin's origin or `Sec-Fetch-Site: cross-site`; requests without those headers (scripts, CLI
  tools) pass; token routes (`/api/v1/content`, `/api/mcp`) and the account API have their own rules. Page-view hits are
  sent with `sendBeacon` as text, so no preflight.
- Content-Security-Policy. Admin screens (served by the API from the admin's built files,
  `apps/api/src/http/controllers/admin.ts`, policy in `apps/api/src/http/csp.ts`): scripts only from the admin plus the
  page's three inline scripts by hash (import map, color mode, runtime config), computed as the page is sent; inline
  styles allowed (Nuxt UI writes theme colors at runtime); images and media from the admin and the media storage;
  frames only from the Preview address (the page editor's preview; read per request, no restart needed) and the hosts
  modules declare, never any other `https:` page; the admin can't be framed (`frame-ancestors 'none'`,
  `X-Frame-Options: DENY`); plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. Icons served by
  the API (`/_nuxt_icon`, installed Lucide set), never the Iconify API. Site
  (shade-frontend's `packages/astro/src/integrations/content-security.ts`): after the build every page gets a `<meta
  http-equiv="content-security-policy">` with the hashes of its own inline scripts (modules' head parts, small module
  scripts; structured data is not run), `wasm-unsafe-eval` for Pagefind, its `<style>` blocks by hash, calls to the site and SHADE's
  account API (`SHADE_ACCOUNT_URL`, else `SHADE_API_URL`), images also from SHADE's media origin, fonts from the site and the
  media origin (the build copies the theme's web fonts, the preview loads them from SHADE), everything else from the
  site only; a meta policy can't limit framing, Caddy's `X-Frame-Options: SAMEORIGIN` does. The site's `/preview`
  (server-rendered): the middleware (`site/src/middleware.ts`) sends the same policy as a header with the hashes of the
  inline scripts it rendered, plus `frame-ancestors 'self'` and the admin (only the admin may frame drafts); not in
  `astro dev`. The site's styles are its own files and its pages' `<style>` blocks, by hash (the theme's variables and
  web fonts, the site's styles): no `unsafe-inline`. A page's `style` attributes (an image's focal point from `Image`;
  the renderer and the HTML sanitizer write none) are allowed by the hashes of their values with `unsafe-hashes`, only
  on a page that has some. The preview has the same styles policy: the editor's canvas writes the styles it changes
  into constructed style sheets (`document.adoptedStyleSheets`), which `style-src` doesn't restrict. The admin allows them by design: Nuxt UI writes theme
  colors at runtime; CSS cannot run script, and escaping and the HTML sanitizer prevent injected CSS. Modules' outside hosts: `allowedSources: { site?, admin? }` by kind (`img`, `media`,
  `frame`, `connect`, `script`, `style`, `font`), `https://` host names only (optionally a port, or `*.` for
  subdomains; the loader refuses anything else, `shade/modules/content/entries/shared/content-sources.ts`); the admin adds every catalog
  module's `admin` hosts (the admin is one app); the site adds the `site` hosts of modules that are on, written by the
  layout into `<meta name="shade-content-sources">` in `<head>` and read only from there, so content in the page body
  can never widen it.
- Form spam: the honeypot field is named `website` (labelled "Website", hidden from screen readers, skipped by Tab);
  the site sends `elapsedMs`; minimum fill time `SPAM_MIN_FILL_MS` (3 seconds). One check for every public form,
  `kernel/spam.ts` (batch C7): the fields `SpamCheckFields`, the check `isSpam` and the route limit
  `SPAM_CHECK_RATE_LIMIT` (5 per IP in 10 minutes), used, through the module SDK, by the forms module and by
  appointments; a request without `elapsedMs` counts as too fast since the site always sends it; the bot
  answer is 200 `{ ok: true }`. The site's scripts show their own "too many" text on a 429. The forms module stores
  only a keyed hash of the IP.
