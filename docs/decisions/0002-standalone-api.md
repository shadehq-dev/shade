# 0002 — Standalone API with `admin` and `public` roles

## Context
The API first lived inside Nuxt as Nitro routes: the backend shipped with the admin frontend, could not be
run or scaled on its own, and visitor traffic (forms, later checkout) would share a process with editors.

## Decision
- `apps/api` is a standalone Hono server. Business logic stays in `packages/core`; routes stay thin.
- One image, role chosen by `SHADE_API_ROLE`:
  - `admin`: editors (session cookie), the admin SPA, the read API for the site build, MCP, uploads.
  - `public`: visitor-facing module routes only (forms, checkout, webhooks) under `/api/visitor/*`, so a
    proxy can route them by path; CORS for the site origin.
  - `all`: both, for development and small sites.
- The admin (`apps/cms`) is a static SPA served by the admin role, so admin and API share one origin
  (SameSite session cookie, no CORS).

## Consequences
- A traffic spike on public routes cannot slow down editors; the public role can run as several replicas.
- Public routes get rate limiting, idempotency keys and webhook signature verification as middleware.
- Production is one image, two containers (admin + public); small sites can run a single `all` container.
