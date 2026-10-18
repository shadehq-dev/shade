# 0039 — The versioned API and its OpenAPI document

**Status: Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md)**

**Amended by** [0053](0053-plugin-routes-for-signed-in-visitors.md) (the plugins' visitor routes are in the OpenAPI document, under `visitorSession`). Its own *Amended* section below (architecture cleanup step 7) stays as written.

**Since then** (18 October 2026): `routes/public.ts` → `routes/content.ts`.

Point 2 of [0032](0032-headless-use.md), which Dimitri chose to start in October 2026 ("Start:
versioned API + OpenAPI"). The rest of 0032 stays proposed.

## Decision
- **`/api/v1`.** The public read API is served at `/api/v1/public/…` and the visitor API at `/api/v1/visitor/…`.
  These paths are a promise: a breaking change comes as `/api/v2`, next to v1. The SDK, the site, the blocks, the
  plugins' site parts and the payment webhook use v1.
- **The old paths stay** (`/api/public`, `/api/visitor`) as aliases of v1, so sites built before and links already
  sent (appointment cancel links, payment webhooks) keep working. They are not described.
- **Visitor sign-in stays at `/api/visitor/auth/*`.** Those paths are Better Auth's protocol, not SHADE's API.
- **The OpenAPI 3.1 document** is served at `/api/v1/openapi.json` by every role, without a token (it describes routes
  that are public anyway). It is built from the routes themselves: each route in `routes/public.ts` and
  `routes/visitor.ts` carries `doc({ summary, query, body })`, with the same Zod schemas its controller parses with,
  turned into JSON Schema by Zod itself (`z.toJSONSchema`). **No new dependency**, and a route cannot drift from
  its description.
- Responses are described in words for now; their shapes are the types in `@shadecms/shade/schema`. Describing them
  as schemas comes with turning those interfaces into Zod schemas.
- The plugins' own visitor routes (`/api/v1/visitor/<plugin>/…`) are not in the document yet.
- The admin API (`/api/…` for the admin screens) is not part of the contract: it changes with the admin.

## Consequences
- Proxies send `/api/v1/visitor/*` to the public role (amended below; before, also `/api/visitor/*`): the Caddyfiles
  do, and the deployment guide says so for Coolify.
- `RouteGroup` can record described routes (`document` option); `http/openapi.ts` builds the document.

## Amended (October 2026, architecture cleanup step 7)
Before launch, while no site or link depends on them, the paths were made one set:
- **The aliases are gone.** `/api/public` and `/api/visitor` answer 404; everything uses v1.
- **Visitor sign-in moved to `/api/v1/visitor/auth/*`**, so a proxy passes one prefix for visitors. It stays out of
  the document: its paths are still Better Auth's protocol.
- **The read API is `/api/v1/content/…`** (was `/api/v1/public/…`, tag `Content`). "Public" also named the API role
  that serves visitors, while this API needs a token and runs on the admin role; "content" says what it gives.
- From here on the promise above holds: a change that breaks these paths comes as `/api/v2`.
