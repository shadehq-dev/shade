# Phase 08: Standalone API and static delivery

Read CLAUDE.md and docs/ first. Scaffolding mode. Approved dependencies: `hono`, `@hono/node-server`. Ask before adding anything else.

## Why
The API currently lives inside Nuxt as Nitro routes. Move it into a standalone TypeScript backend that can be run, tested and scaled on its own, and keep visitor traffic away from both the backend and the editors.

## apps/api (Hono on Node)
- One codebase, one image, role chosen by `SHADE_API_ROLE`: `admin`, `public` or `all` (development and small sites).
- `src/config.ts`: parse every environment variable once with Zod (implement — it's config).
- Admin app: every route now in apps/cms/server (auth, users, tokens, pages, globals, media, theme, settings, deploys, AI changes, blocks, the read API used by the site build, preview links, MCP, module routes with `session`/`token` auth). Serves the built admin SPA and `/uploads` (editors only).
- Public app: visitor-facing routes only (module routes with `auth: 'public'`), CORS limited to the site origin, `/health`. Nothing that reads or writes admin data.
- Middleware: context builder, session cookie and API token auth, `ShadeError` → HTTP, request id + structured logging, body size limit (implement these, they're glue); rate limiting, idempotency keys and webhook signature verification (stubs with JSDoc).
- Graceful shutdown: flush the deploy trigger, close the database pool.
- Core, db, schema, blocks, mcp and modules stay as they are; only the HTTP layer moves.

## apps/cms
- Pure static SPA (`nuxt generate`); delete `apps/cms/server`. Development proxies `/api` to apps/api.
- The module admin-pages Nuxt module stays.

## Site and media
- Every image a published page uses is copied into the static build; visitors never request the CMS. Stub the copy step with JSDoc.
- Docker targets: `static` (Caddy serving the built files) and `preview` (Node, only `/preview`, editors only).
- Document an optional CDN in the client's own account, and running the site on a separate server.

## Small servers
- One server per client (never mix clients' data). Document a memory budget for a 1–2 vCPU / 2 GB server and the knobs: `NODE_OPTIONS=--max-old-space-size` per role, Alpine images, optionally building the site in CI.

## Docs
- `docs/decisions/` with short ADRs for every decision taken: TypeScript backend, standalone API with admin/public split, collections as real tables, static site and media, one server per client.
- Update architecture.md, deployment.md and the README.

## Done when
- Typechecks, tests pass; `docs/todo/08-standalone-api.md` exists.
