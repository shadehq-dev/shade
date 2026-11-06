# Request protection

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Request protection](https://docs.shadehq.dev/guide/users-and-security/protection) in the docs is made of in the code, and its tests.

## Code

- **Services**: `shade/kernel/protection/protection.ts`: `hitRateLimit`, `RATE_LIMIT_UNAVAILABLE`,
  `startIdempotent`, `finishIdempotent`, `abandonIdempotent`, `verifyHmacSignature`, `clientKey`,
  `IDEMPOTENCY_TTL_MS`. Exported from `@shadestack/core/services`. They take the counters port (`hitRateLimit`) or a
  database, not a `ServiceContext`: they are infrastructure, with no actor, permission check or audit entry.
- **Counters** (decision 0003 point 3; [Redis and the ports](https://docs.shadehq.dev/developers/redis#counters)): `hitRateLimit(counters,
  key, limit, windowMs)` counts on the counters port, in Redis, so every container of an instance shares each budget.
  A sliding window from two clock-aligned fixed windows: this window's counter is hit (`<key>:<window>`, kept two
  windows) and the previous one read with `peek`, weighted by how much of it still lies in the last `windowMs`. The
  keys are `<REDIS_PREFIX>counter:<limit name>:<client>:<window>`, the client an HMAC of the address, token, account
  or user with `APP_SECRET`. Without the port, or when Redis does not answer, it throws `UNAVAILABLE` (503): a limit
  never lets a request through uncounted. Until 23 October 2026 the counts were in Postgres (`rate_limits`, dropped
  by migration `0014_protection_rate_limits_to_redis`).
- **Tables** (`shade/kernel/protection/protection.sql.ts`): `idempotency_keys` (key, route, request_hash, status
  `processing`/`done`, response_status, response_body, created_at; primary key key + route), listed as a core table
  in `shade/features/entries/shared/registry.ts` (with `rate_limits`, kept there so no collection takes the name).
- **HTTP**: `apps/api/src/http/middleware/protection.ts`: `applyRateLimit` / `rateLimit` (middleware),
  `withIdempotency`, `applyWebhookSignature`. Used in `apps/api/src/routes/user.ts` (forms),
  `controllers/auth.ts` (sign-in), `routes/mcp.ts` and the plugin dispatcher `controllers/plugins.ts`. It counts on
  the runtime's `redis.ports.counters`. The approval step's re-authentication (`plugins.approve:<team member>`, 5 a
  quarter hour) counts on `ctx.counters`; the sandbox bridge's call limit (`sandbox.calls:<plugin>`, 600 a minute,
  `apps/api/src/sandbox/bridge.ts`) on the bridge context's counters, a fixed window from the plugin's first call.
- **Plugin routes** (`shade/kernel/plugins/define.ts`, `PluginRoute`): `rateLimit: { limit, windowMs, key }`,
  `idempotent: true`, `webhook: { header, secret }`, `rawBody: true`. The loader (`validatePlugin`,
  `rateLimitProblems`) checks the limit (decision 0011): public routes must set one, counted per `ip`; user routes
  count per `ip` or `user`; session and token routes per `ip` or `token`; `limit` a whole number of at least 1 and
  `windowMs` of at least 1000. User routes get `DEFAULT_USER_RATE_LIMIT` (60 a minute per
  user), counted per user (`applyRateLimit`'s `{ user: id }` key) after the session is read, and always
  `USER_ROUTE_IP_LIMIT` (300 a minute per IP, named `<plugin>:<METHOD> <path>:ip`) before it. An idempotent
  user route keeps its keys per user (`withIdempotency(c, body, run, owner)`). See
  [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- **App setup** (`apps/api/src/bootstrap/app.ts` and the route groups in `apps/api/src/routes/`): request id, logger, secure headers, body limit, CORS for
  `/api/v1/user/*`, role-based mounting (the `worker` container role mounts `/health` only). Config in `apps/api/src/config.ts` (`SHADE_API_ROLE`,
  `SHADE_API_URL`, `SHADE_ADMIN_URL`, `APP_SECRET`, `BODY_LIMIT_BYTES`; the site's origin is the Site URL setting, decision 0017). The `public` role's 404 for admin screens is
  `apps/api/src/bootstrap/app.ts` (route groups per role). Client IP: `requestMeta` in `apps/api/src/http/middleware/auth.ts`,
  with `clientIp` and `rateLimitSubject` in `apps/api/src/http/client-ip.ts`: per-IP limits count an IPv6 address by
  its /64 and an IPv4-mapped IPv6 address (`::ffff:203.0.113.7`, `::ffff:cb00:7107`) as its IPv4 address, which is
  also how `clientIp` tells our own proxies apart. Behind a static host's proxy, `proxiedClientIp` (same file) takes
  `X-Shade-Client-Ip` only when `X-Shade-Proxy-Secret` matches `SHADE_PROXY_SECRET` (`sameSecret`: SHA-256 digests
  compared with `timingSafeEqual`); a wrong secret falls back to `clientIp`, with one warning per process. The plugin
  dispatcher (`apps/api/src/http/controllers/plugins.ts`) leaves the secret header out of a plugin's `request.headers`.
  Sign-in and sign-up are counted before Better Auth sees them
  (decision 0006); visitors' sign-in and email actions also per account (`ACCOUNT_LIMITS` in
  `apps/api/src/http/controllers/users.ts`, the body's `email` read from a copy of the request; sign-up and the
  confirmation again share `user.auth.email-account`, reset links have `user.auth.reset-account`).
- **Errors**: `RATE_LIMITED` maps to 429 in `apps/api/src/http/errors.ts`; Hono's own 413 passes through.
  `UNAVAILABLE` (a limit that cannot be counted) maps to 503 with `Retry-After: 5`, and the first of every five
  seconds goes to the error log.
- **Payment webhook**: `handlePaymentWebhook` in `shade/features/payments/server/payments.ts`;
  `parseWebhook` in `shade/features/payments/server/providers/mollie.ts`.
- **Spam checks**: `submitForm` in `shade/features/forms/server/forms.ts`, `submit` in
  `book` in `plugins/appointments/server/service.ts`.

## Tests

- **Secrets and `.env` files** (see the guide's *Secrets and `.env` files*):
  - `apps/api/src/routes/secrets.test.ts`: a `.env` and a media-typed file next to the admin's built files and the
    uploads folder are never served, for fifteen ways of writing a path out of the folder (plain, `%2f`, `%5c`,
    `%2e%2e`, double-encoded, `....//`, `..;/`); an unexpected error answers a bare 500 without its message. Checked
    to fail when the admin's folder check is removed.
  - `scripts/secrets.test.ts`: git ignores `.env` and `.env.*` at every depth (not `.env.example`); `.dockerignore`
    leaves them out at every depth; a plugin made by `shade-plugin init` ignores them.
  - `shade-site`: `e2e/secrets.spec.ts`, the built site (pages and server bundle) holds neither the build token
    (`SITE_TOKEN_FILE` from `@shadestack/e2e/site-paths`) nor any `.env`, and answers none; `e2e/caddy.spec.ts` (with
    `SITE_IMAGES=1`), neither image carries a `.env` file (searched inside the container) or serves one.
  - `apps/api/src/sandbox/host.test.ts`: an untrusted plugin sees no environment variables and no server files.

- `shade/kernel/protection/protection.test.ts` (unit on the memory ports + Postgres): HMAC signatures in hex,
  prefixed hex and base64, and refusal of wrong bodies, secrets, garbage and empty secrets; counting per client and a
  fresh count once the previous window has passed; no double burst at a window's edge; 20 concurrent hits never pass
  a limit of 5; each window's counter kept two windows; `UNAVAILABLE` without the counters or while they fail;
  idempotency claim, replay, mismatch, per-route keys, freeing after failure and expiry after a day.
- `apps/api/src/routes/rate-limits.test.ts` (Valkey): two containers on one Valkey share every limit of the user API
  (`user.auth.read`, `user.account.confirm`, `user.data`, `forms.submit`, `errors.report`, `payments.webhook`), a
  token's (MCP) and a plugin route's declared limit, trusted or untrusted; 429 with the right `Retry-After` (the
  seconds until the aligned window ends, equal to `RateLimit-Reset`); keys under the instance's prefix, hashed, each
  expiring; another prefix has its own budgets; the refusal audited once. With Redis gone (the real driver at an
  address nothing listens on): signing in, for the team and users, gets 503 before Better Auth sees it, recorded in
  the error log, and every other limited route 503 at once.
- `apps/api/src/sandbox/bridge.test.ts` (Valkey): an untrusted plugin's 600 calls a minute shared by two containers,
  its egress in the same budget; 503 while the counters do not answer.
- `apps/api/src/http/middleware/protection.test.ts` (Valkey): 429 with `RateLimit-*` and `Retry-After` headers and
  a separate budget per IP; replay with `Idempotent-Replayed`, 422 for another body, a missing or short key; retry
  after a 5xx; only correctly signed webhooks pass.
- `apps/api/src/http/csp.test.ts`, `apps/api/src/routes/admin.test.ts`, `packages/astro/src/integrations/content-security.test.ts`: inline
  scripts allowed by hash (JSON data left out), no `unsafe-inline` scripts, the media, preview and user API
  origins; the site's policy goes right after `<meta charset>`, once; the preview's header policy with
  `frame-ancestors`; plugins' outside hosts added, on the site read only from the head.
- `shade/kernel/content-sources.test.ts` and `shade/kernel/plugins/loader.test.ts`: only `https://` host names
  are accepted; the site gets the hosts of plugins that are on, the admin those of every plugin.
- `apps/api/src/routes/user.test.ts` (Valkey): visitor sign-ins limited per IP across two containers, the burst
  audited once without the address; a visitor's own data only with a session.
- `apps/api/src/http/client-ip.test.ts`: the visitor's address read from the right past our proxies (also an internal
  proxy written as hex-mapped IPv6); an IPv6 address by its /64 however it is written (compressed, upper case, leading
  zeros, an IPv4 tail, a zone index); IPv4-mapped addresses, dotted and hex, as their IPv4 address; NAT64 by its /64;
  a static host's proxy trusted only with the right secret (compared whole, whatever its length), one valid address
  only, spoofed headers ignored without the setting or with a wrong secret, the warning said once.
- `apps/api/src/routes/plugin-user-routes.test.ts`: a plugin never gets the proxy secret header, and the visitor it
  names counts only with that secret.
- `apps/api/src/routes/auth-limits.test.ts` (Valkey, decision 0006; its assertions unchanged since the counters
  moved from Postgres): SHADE's limits in front of Better Auth for
  sign-in and sign-up, per IPv4 address, per IPv6 /64 and for mapped addresses, under a burst and for other spellings
  of the path; per user account: sign-in from 21 different /64s refused at the 21st, 3 sign-up and confirmation
  emails an hour together, 3 reset links an hour of their own, still sent once the sign-up budget is spent, 422
  without an address (see [Signing in](../../features/team/README.md)).
- `apps/api/src/routes/user-confirm.test.ts` (Postgres): `POST /api/v1/user/account/confirm` limited to 10 a
  minute per address, the refusal audited.
- `shade/features/forms/server/forms.test.ts`, `plugins/appointments/server/service.test.ts`: a submission
  or booking without `elapsedMs` is dropped quietly.
- `apps/api/src/bootstrap/app.test.ts`: the policy on API answers; 413 over `BODY_LIMIT_BYTES`; the `public` role does
  not serve admin routes and the `admin` role does not serve the user API; CORS preflight allowed only for the site
  origin.
- `shade/features/payments/server/providers/mollie.test.ts`: the webhook body parser accepts only `tr_…` ids.
- `e2e/tests/security.spec.ts` covers two-factor and passkey sign-in, and opens the main admin screens (page
  editor, media, theme, settings, users, tokens, account, plugins, sign-in) without a single
  Content-Security-Policy violation, icons included. `site/e2e/site.spec.ts` fails any site test that
  causes a violation (forms, shop, search, user accounts, preview). No Playwright test
  covers rate limits or the 429 messages on the site.
