# SHADE

SHADE (Self-Hosted Adaptive Data Engine) is a self-hosted, block-based CMS: a Nuxt admin app (admin screens and the API in one app) and a static
Astro site for visitors. One server per client.

```sh
cp .env.example .env
pnpm install
pnpm dev          # Postgres (Docker) + admin and API on :3000 + site on :4321
pnpm db:migrate   # apply migrations
pnpm typecheck
pnpm test         # CI runs typecheck + test on every PR (.github/workflows/ci.yml)
pnpm test:e2e     # builds the admin, then runs the Playwright tests in e2e/ on a fresh `shade_e2e` database
```

On Windows, `./scripts/start.ps1` does the setup and starts everything in one terminal: Postgres, `.env`, install,
migrations, the first admin if there is none, then the admin (:3000) and the site (:4321).

| App | What it is |
| --- | --- |
| `apps/admin` | Nuxt app: the admin screens and the API (Hono, in `server/app`). Roles `admin` (editors, site-build API, MCP) and `public` (visitor routes). |
| `apps/site` | Astro site: static pages and media served by Caddy; a small Node server for `/preview`. |
| `apps/docs` | Docs site: the Markdown in `docs/`, published at shade-docs.rg-digital.dev (`docs/docs-site.md`). |

- `CLAUDE.md` — working rules and stack.
- `docs/architecture.md` — runtime picture, packages, dependency rules, request flow.
- `docs/decisions/` — why it is built this way and where it is going (`docs/decisions/index.md` lists them).
- `docs/collections.md` — defining content types and how they become tables.
- `docs/deployment.md` — Coolify setup. `docs/mcp.md` — connecting an AI assistant. `docs/plugins.md` — writing a module.
- `docs/roadmap.md` — the steps left before launch, in order.
- `docs/docs-site.md` — how these docs are published, and how to write them.
- `docs/archive/` — the original per-phase checklists and scaffold prompts (history only).
