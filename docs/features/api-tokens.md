# API tokens

An API token is a secret key that lets a program, rather than a person in a browser, talk to the CMS. SHADE has
two kinds: a **read** token, which the website build uses to fetch published content, and an **MCP** token, which
connects an AI assistant (such as Claude Desktop) as an AI user. Every token acts as one user of the CMS and can do
no more than that user may. Admins create and revoke tokens on the API tokens screen. Tokens are SHADE's own, not
Better Auth's (decision [0016](../decisions/0016-better-auth.md)).

## What users can do

Admins:

- See every token of the instance (not only their own): name, scope, the first characters of the token, which user
  it acts as, when it was last used and when it expires.
- Create a token with a name, a scope (`read` or `mcp`), the user it acts as and an expiry (never, in 30 days, in
  90 days, in a year).
- Copy the new token's value once, right after creating it. It is never shown again.
- Revoke a token. Whatever uses it stops working immediately.

Programs holding a token:

- A **read** token: call the read API under `/api/public/*` (the site build and the `/preview` server), and plugin
  routes that ask for token authentication.
- An **MCP** token: call the MCP endpoint `/api/mcp` as an AI user. See [../mcp.md](../mcp.md) for connecting a
  client.

Editors and AI users cannot see or manage tokens.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the token list (sidebar entry **API tokens**) | `tokens.read` | admin |
| Create a token, revoke a token | `tokens.manage` | admin |
| Use a read token | the owner's own permissions (e.g. `pages.read`, `media.read`, `collections.<slug>.read`) | any active user |
| Use an MCP token | owner must have role `ai` | ai only |

The permissions are in `shade/platform/permissions.ts`: `tokens.*` are not granted to editor or ai, so only admins
have them.

## In the admin

**API tokens** (route `/tokens`, icon a key) sits in the admin part of the sidebar, next to **Users**. It is only
shown to roles with `tokens.read`. The admin is also available in Dutch.

- A note at the top explains the two kinds: read tokens let the website build fetch published content; MCP tokens
  connect an AI assistant as an AI user that can read and edit drafts, never publish or delete.
- The table has the columns **Name**, **Scope** (a badge `read` or `mcp`), **Token** (the stored prefix followed by
  `…`, e.g. `shd_3fa9c1…`), **Acts as user** (with **User deactivated** when that user is deactivated: the token
  is refused), **Last used** ("Never" or a relative time) and **Expires** ("Never" or a date, with **Expired** once
  it has passed). Each row has a **Revoke** button for roles with `tokens.manage`. Empty state: "No tokens yet."
- **New token** opens the **New API token** dialog:
  - **Name** (required, 1–80 characters), with the hint "Where it is used, e.g. “Website build” or “Claude Desktop –
    Anna”."
  - **Scope**: **Read (website build)** or **MCP (AI assistant)**. Default: Read.
  - **Acts as user**: a list of every active user (loaded page by page) as "Name (role)". Empty means **Me** (the
    admin creating it). With scope MCP
    the list only shows AI users, and a non-AI choice is cleared when switching to MCP. Hint: "MCP tokens must
    belong to an AI user."
  - **Expires**: Never, In 30 days, In 90 days, In a year. The date is computed in the browser from today.
  - **Create token**. On failure a toast "Could not create the token" shows the server's message.
- After creation the same dialog shows a warning "Copy this token now / It will not be shown again.", the token in
  a read-only field with a **Copy** button (toast "Token copied"), and **Done**. Closing the dialog forgets the
  value and resets the form.
- **Revoke** asks "Revoke <name>?" with "Sites and AI clients using it stop working immediately." and deletes the
  token.

There is no way to rename a token, change its scope, owner or expiry, or show its value again: revoke it and create
a new one.

## On the website

Nothing directly. The site build uses a read token: the Astro site reads `SHADE_API_URL` and `SHADE_API_TOKEN`
(`apps/site/src/lib/shade.ts`, declared as a server secret in `apps/site/astro.config.mjs`) and sends the token as
`Authorization: Bearer …` to `/api/public/*`. The same token is used by the server-rendered `/preview`. Setting it
up is described in `docs/deployment.md`, which advises a dedicated user "Site build" (role editor, no password)
with a read token. See [publishing.md](publishing.md) and [website.md](website.md) for what the build does with it.

## Rules and limits

- **Expired tokens** are refused at once and listed as **Expired**; 90 days after expiring they are deleted by the
  retention job (kind `expired-tokens`, adjustable on the Settings page, see [Retention](retention.md)).
- **No rate limit on `/api/public/*`**: it needs a read token, and a site build makes bursts of requests. Only
  `/api/mcp` is limited.
- **Using a token is not audited** (it would flood the log); **Last used** shows activity.

**Format and storage**

- A token is `shd_` followed by 32 random bytes in base64url (`generateToken` in
  `shade/features/users/server/crypto.ts`). The `shd_` prefix lets secret scanners recognise leaked tokens.
- Only a SHA-256 hash of the token is stored (`token_hash`, unique), so a database leak does not leak usable
  tokens. A fast hash is enough because the tokens are long and random.
- The first 10 characters (`shd_` plus 6) are stored as `prefix` for display. The list API never returns the hash.
- The raw value is returned once, in the create response (`{ token, raw }`).

**Creating**

- The owner defaults to the admin creating it. An unknown user is NOT_FOUND; an inactive user is refused
  ("User is inactive").
- An `mcp` token must belong to an `ai` user ("MCP tokens must belong to an AI user"). This keeps an AI client from
  ever getting a human's permissions.
- A `read` token may belong to any active user, including an admin or an AI user.
- An expiry, when set, must be in the future ("Must be in the future"). `null` means it never expires.

**Using**

- Requests send `Authorization: Bearer <token>`. A token is accepted only when it starts with `shd_`, its hash is
  known, it has not expired, its owner is active, and its scope is exactly the scope the route requires. An `mcp`
  token is also refused when its owner is no longer an `ai` user. Anything else is 401 "A valid API token is
  required".
- Scopes do not overlap: a read token does not work on `/api/mcp` and an MCP token does not work on
  `/api/public/*`.
- A token carries its owner's role. The read API services still check permissions (`pages.read`, `media.read`,
  and `collections.<slug>.read` for public collections), so a read token whose owner lacks read access to a
  collection gets FORBIDDEN for it.
- A read token only reads: it gets the `….read` actions of its owner's role and nothing else (`readOnly` on the
  actor, checked in `can`), so an admin's read token is not an admin on plugin routes with `auth: 'token'`. The
  builder's report (`POST /api/public/deploys/report`) needs only `deploy.read`.
- Requests made with a read token are recorded as coming `via: 'api'`, with an MCP token `via: 'mcp'`. Anything
  they change shows up in the audit log under the owning user (see [audit.md](audit.md)).
- **Last used** is updated at most once a minute per token, to avoid a database write on every request.

**When the owner changes**

| Change | Effect on tokens |
| --- | --- |
| Deactivated | Tokens stay in the list but stop working. Reactivating the user makes them work again. |
| Changes role away from `ai` | Their `mcp` tokens are deleted in the same transaction. Read tokens stay. |
| Becomes `ai` | Existing tokens stay; read tokens now act with the ai role. |
| Removed from the database | Tokens are deleted with the user (`on delete cascade`). The admin has no "delete user" action; see [users.md](users.md). |

**Rate limits** (see [protection.md](protection.md))

- `/api/mcp`: 120 calls a minute per token (keyed by an HMAC of the token, so the token itself is not stored).
  Over the limit: 429 `RATE_LIMITED` with `Retry-After`.
- `/api/public/*` has no rate limit of its own. Plugin token routes have one only if the plugin route declares it.

**Audit** (see [audit.md](audit.md))

- Creating: action `tokens.manage`, target `api_token`, "Created <scope> token <name> for <owner email>", with the
  owner id, scope, prefix and expiry in the details. Never the token itself.
- Revoking: action `tokens.manage`, "Revoked token <name>", with owner id, scope and prefix.
- Using a token is not audited (only Last used is updated).

## For developers

- **Service**: `shade/features/users/server/users.ts`
  - `listApiTokens(ctx)` — `tokens.read`; every token, newest first, without hashes.
  - `createApiToken(ctx, input)` — `tokens.manage`; validates `CreateApiTokenInput`, checks owner and scope, stores
    hash and prefix, audits, returns `{ token, raw }`.
  - `revokeApiToken(ctx, id)` — `tokens.manage`; deletes the row (NOT_FOUND for unknown or malformed ids), audits.
  - `resolveApiToken(ctx, raw, scope)` — turns a bearer token into an actor or `null`; touches `last_used_at`.
  - `updateUser` deletes a user's `mcp` tokens when they stop being `ai`.
- **Hashing**: `generateToken`, `hashToken` in `shade/features/users/server/crypto.ts`.
- **Schemas**: `ApiTokenScope`, `ApiToken`, `CreateApiTokenInput`, `CreatedApiToken` in
  `shade/features/users/shared/auth.ts`.
- **Table**: `api_tokens` in `shade/features/users/server/users.sql.ts` — `id`, `user_id` (cascade), `name`,
  `token_hash` (unique), `prefix`, `scope` (enum `read`/`mcp`), `last_used_at`, `expires_at`, `created_at`; index on
  `user_id`.
- **Admin screen**: `shade/features/users/admin/pages/tokens.vue`; texts under `users.tokens.*` in
  `shade/features/users/admin/locales/{en,nl}.json`; sidebar entry in `apps/admin/app/layouts/default.vue`.
- **API routes** (`apps/admin/server/app/routes/admin/users.ts`, session cookie):
  - `GET /api/tokens` — the list.
  - `POST /api/tokens` — create; 201 with `{ token, raw }`.
  - `DELETE /api/tokens/:id` — revoke; 204.
- **Token authentication** (`apps/admin/server/app/http/auth.ts`): `contextFromToken(c, scope)` and the middleware
  `withToken(scope)`. In `apps/admin/server/app/app.ts`, `withSession` skips `/api/public`, `/api/mcp`,
  `/api/plugins` and `/api/visitor`; then:
  - `/api/public/*` → `withToken('read')` (`routes/admin/read-api.ts`).
  - `/api/mcp` → `withToken('mcp')`; `routes/admin/mcp.ts` also refuses any actor that is not `ai` and applies the
    rate limit, then hands over to `handleMcpHttpRequest` in `shade/features/ai/server/mcp/http.ts` (stateless
    Streamable HTTP).
  - `/api/plugins/<plugin>/*` routes with `auth: 'token'` → `contextFromToken(c, 'read')`
    (`apps/admin/server/app/routes/plugins.ts`). See [../plugins.md](../plugins.md).
- **Site**: `SHADE_API_TOKEN` in `.env.example`, `apps/site/astro.config.mjs`, `apps/site/src/lib/shade.ts`.

## Tests

- `shade/features/users/server/users.test.ts` (Postgres integration):
  - "creates, scopes, expires and revokes API tokens": prefix equals the first 10 characters; the owner defaults to
    the creator; a read token does not resolve as `mcp`; an `mcp` token for a non-ai user is refused; an `mcp`
    token for an ai user resolves to the ai actor; a past expiry is refused and an expired token no longer
    resolves; the list is newest first, records last use and never contains the hash; revoked tokens stop working;
    revoking twice or with a malformed id is NOT_FOUND.
  - "ends sessions and removes the password when becoming ai, revokes mcp tokens when leaving it": an `mcp` token
    stops resolving after its owner becomes an editor.
- `e2e/tests/tokens.spec.ts` (Playwright): creates a read token on the screen, checks the value is shown once and
  works on `/api/public/pages`, that the row does not contain the value, and that after **Revoke** the read API
  answers 401.
- `e2e/tests/ai-changes.spec.ts` (Playwright): creates an AI user and an `mcp` token through the API and makes an
  MCP tool call with it.
- `e2e/site-server.ts` creates a read token for the e2e site build.
- `retention.test.ts`: tokens go 90 days after they expired, never tokens without an expiry.
- `e2e/tests/tokens.spec.ts` also: a deactivated user's token is marked, and that user is not offered.

## Open points

None known.
