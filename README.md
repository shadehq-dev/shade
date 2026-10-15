# SHADE

SHADE (Self-Hostable Adaptive Data Engine) is a self-hosted, block-based CMS: an API (Hono), a Nuxt admin app the API
serves, and a static Astro site for visitors. One server per client.

```sh
cp .env.example .env
pnpm install
pnpm dev          # Postgres (Docker) + API on :4000 + admin on :3000 (forwards /api to it) + site on :4321
pnpm dev:check    # checks that pnpm dev starts every app, then stops them
pnpm db:migrate   # apply migrations
pnpm create-admin # the first admin (asks for the password)
pnpm typecheck
pnpm test         # CI runs typecheck + test on every PR (.github/workflows/ci.yml)
pnpm test:e2e     # builds the admin and the API, then runs the Playwright tests in e2e/ on a fresh `shade_e2e` database
```

| App | What it is |
| --- | --- |
| `apps/api` | The API (Hono, decision 0033); serves the admin's built files too. One image, roles `admin` (editors, site-build API, MCP) and `public` (visitor routes). |
| `apps/admin` | Nuxt app: the admin screens, a single-page app built to static files. |
| `apps/site` | Astro site: static pages and media served by Caddy; a small Node server for `/preview`. |
| `shade/` | `@shadecms/shade`: everything shared, by feature (services, tables, admin screens, blocks, plugins). |
| `packages/` | Sites in other frameworks (decision 0042): `@shadecms/client`, `astro`, `next`, `sveltekit`, `nuxt`. |
| `apps/docs` | Docs site: the Markdown in `docs/`, published at shade-docs.rg-digital.dev (`docs/3.developers/4.docs-site.md`). |

- `CLAUDE.md` — working rules and stack.
- `docs/1.getting-started/` — introduction and Coolify setup.
- `docs/2.guide/` — every feature: what users can do, who may do it, the rules, code and tests.
- `docs/3.developers/8.reading-the-code.md` — where to start reading, and how a change travels through the code.
- `docs/3.developers/` — architecture, defining collections, writing plugins, the docs site, and per feature its
  code and tests (`5.features/`).
- `docs/4.project/` — the roadmap to launch and the known issues.
- `docs/decisions/` — why it is built this way and where it is going (`docs/decisions/index.md` lists them; not
  published on the docs site).
- `docs/archive/` — the original per-phase checklists and scaffold prompts (history only).
