# 0010 — Admin and API in one app

**Status: Replaced by [0033](0033-api-app.md)**

**Replaced by** [0033](0033-api-app.md): the API is its own Hono app again, `apps/api`; the roles of 0002 stay.

**Since then** (18 October 2026): `/api/visitor/*` → `/api/v1/visitor/*` ([0039](0039-versioned-api.md)).

Supersedes the "standalone API" part of [0002](0002-standalone-api.md). The `admin` and `public` roles stay.

## Context
0002 moved the API out of Nuxt into its own Hono app so editors and visitors run in separate processes and the
backend does not depend on Nuxt. In production the two were already one container: the API served the built
admin. The split cost two dev servers, a proxy between them, an extra app with its own config, and stale dev
processes. Plugins (0011) also have an admin half and a server half, which would need two loaders.

## Decision
- The Hono API runs inside the Nuxt app's server: one catch-all server route passes `/api/*` to the existing
  Hono app. Routes, middleware and tests keep their shape.
- One app (`apps/admin`), one dev server, no proxy.
- The roles from 0002 stay: the same image starts as `admin` (editors, admin screens, read API, MCP),
  `public` (visitor routes only, `/api/visitor/*`, several copies if needed) or `all`.
- The admin screens stay a single-page app; only the server part is new.

## Reasons
- Fewer moving parts in development and in the repository.
- One loader mounts both halves of a feature or plugin.
- Payload made the same move in version 3 (its API inside the Next.js admin app).

## Consequences
- Nuxt upgrades also touch the backend runtime.
- The image includes Nuxt's server runtime. Memory is measured before and after the move against the
  ~85 MB of 0001; if the difference threatens the small-server budget in 0005, this is reconsidered.

## Measured (October 2026)
Same database and requests (1,400 requests over 7 admin endpoints), Windows, Node 24, after 10 s settling:

| | Working set idle | Private idle | Working set after load | Private after load |
| --- | --- | --- | --- | --- |
| Standalone API (esbuild bundle) | 77 MB | 39 MB | 81 MB | 76 MB |
| One app (Nuxt server + Hono) | 84 MB | 47 MB | 92 MB | 88 MB |

About +7 MB idle and +12 MB under load. The Docker image (`node:22-alpine`) used 70 MiB after start-up and a
few requests. Within the 0005 budget.

## Revisit when
The measured memory or startup cost is too high for 0005, or Nuxt's server stops fitting the visitor role.
