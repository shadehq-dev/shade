# Phase 08 — Standalone API and static delivery: todo

Implemented already: `apps/api` (Hono) with config parsing, runtime singletons, roles, every route moved
from the old Nitro server (same URLs), session/token auth, error mapping, body limits, request ids,
logging, CORS for visitor routes, admin SPA and `/uploads` serving, MCP over the Node bindings, the module
dispatcher (`/api/modules/*` for editors, `/api/visitor/*` for visitors), graceful shutdown, the esbuild
bundle (`dist/server.mjs`, `dist/create-admin.mjs`), Dockerfiles, the Caddy config, ADRs and docs.
`apps/cms` is now a static SPA (`nuxt generate`) with a dev proxy. Added dependencies: `hono`,
`@hono/node-server`, `tsx`, `esbuild`.

## 1. Before you start
- [ ] `pnpm dev` runs Postgres, the API (:4000), the admin (:3000, proxying /api) and the site (:4321).
- [ ] Try `pnpm --filter @shadecms/api build && node apps/api/dist/server.mjs` with a `.env` loaded.

## 2. Protection middleware — `apps/api/src/http/protection.ts`
- [ ] `rateLimit` (Postgres-backed counters, headers, 429) — add the `rate_limits` table to `packages/db`
- [ ] `idempotency` — add the `idempotency_keys` table; replay, conflict and mismatch rules from the JSDoc
- [ ] `verifyWebhookSignature`
- [ ] Wire them per route in `apps/api/src/routes/modules.ts` from `ModuleRoute.rateLimit / idempotent / webhook`
- [ ] Login rate limit in `apps/api/src/routes/admin/auth.ts`
- [ ] Tests with `app.request()` (Hono's in-process client): 429 after the limit, idempotent replay

## 3. Static media — `apps/site/src/integrations/static-media.ts`
- [ ] `copyMediaIntoBuild` (collect, download, rewrite, fail on missing media)

## 4. Deployment
- [ ] `docker build` both Dockerfiles (`apps/api/Dockerfile`; `apps/site/Dockerfile` targets `static` and `preview`)
- [ ] Follow docs/deployment.md on a test server; measure memory against docs/decisions/0005
- [ ] Optional: build the site in CI and deploy only the static image on small servers

## Notes
- The read API for the site build (`/api/public/*`) stays on the admin role: it is build traffic.
- The contact form now posts to `/api/visitor/contact-form/submit`.
