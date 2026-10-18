# 0001 — The backend stays TypeScript (Node)

**Status: Accepted**

**Since then** (18 October 2026): `packages/schema` → `@shadecms/shade` (folder `shade/`, [0009](0009-feature-folders.md)); the API's bundle is `apps/api`'s ([0033](0033-api-app.md)).

## Context
Go or Rust would use less memory and CPU per request, which matters on small 1–2 vCPU servers.

## Decision
Keep the backend in TypeScript on Node, bundled with esbuild and run without `node_modules`.

## Reasons
- **Visitors don't hit the backend** (see 0004). It serves a few editors, one site build per publish,
  previews and MCP calls, plus visitor-facing module routes (forms, checkout) that are a small fraction of page views.
- **The database and payment providers dominate latency**, not the runtime.
- **One language end to end.** The Zod schemas in `packages/schema` validate the admin forms, the API, the
  site build types and AI input; block definitions are one file read by the API, the admin and the Astro
  components. A second backend language would need generated types and duplicated validation.
- **Takeover:** any developer who can work on the admin and site can work on the backend.

## Measured
The bundled API (`node dist/server.mjs`, no database traffic) uses ~85 MB RSS after 1,500 requests.
A Go equivalent would be ~20–30 MB. On a 2 GB server running Coolify (~0.5–1 GB), Postgres (~100–250 MB)
and site builds (~300–800 MB peaks), the difference is ~50–60 MB.

## Revisit when
- Many client instances must share one server (rejected by 0005), or
- profiling shows the API process, not the database, limits a real client.
