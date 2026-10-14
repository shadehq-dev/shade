# 0039 — The versioned API and its OpenAPI document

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
- Proxies send both `/api/v1/visitor/*` and `/api/visitor/*` to the public role (the Caddyfiles do; the deployment
  guide says so for Coolify).
- `RouteGroup` can record described routes (`document` option); `http/openapi.ts` builds the document.
