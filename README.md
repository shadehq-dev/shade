# SHADE

A self-hosted, block-based CMS: a standalone TypeScript API, a Nuxt admin for editing, and a static
Astro site for visitors. One server per client.

```sh
cp .env.example .env
pnpm install
pnpm dev          # Postgres (Docker) + API on :4000 + admin on :3000 (proxies /api) + site on :4321
pnpm db:migrate   # apply migrations
pnpm typecheck
pnpm test         # CI runs typecheck + test on every PR (.github/workflows/ci.yml)
```

| App | What it is |
| --- | --- |
| `apps/api` | Hono backend. Roles `admin` (editors, admin SPA, site-build API, MCP) and `public` (visitor routes). |
| `apps/cms` | Nuxt admin, built as static files and served by the API. |
| `apps/site` | Astro site: static pages and media served by Caddy; a small Node server for `/preview`. |

- `CLAUDE.md` — working rules and stack.
- `docs/architecture.md` — runtime picture, packages, dependency rules, request flow.
- `docs/decisions/` — why it is built this way (language, API split, tables, static delivery, hosting, payments).
- `docs/collections.md` — defining content types and how they become tables.
- `docs/deployment.md` — Coolify setup. `docs/mcp.md` — connecting an AI assistant. `docs/modules.md` — writing a module.
- `docs/todo/` — per-phase checklist of stubs to implement.
- `docs/prompts/` — the scaffolding prompts each phase was generated from.
