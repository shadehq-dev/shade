# SHADE

SHADE (Self-Hostable Adaptive Data Engine) is a self-hosted, block-based CMS: an API (Hono) and a Nuxt admin app the
API serves. Sites read it over HTTP: SHADE's own static Astro site is `shadecms/shade-site` (decision 0047), and sites
in other frameworks use the packages here. One server per client.

```sh
cp .env.example .env
pnpm install
pnpm dev          # Postgres (Docker) + API on :4000 + admin on :3000 (forwards /api to it); the SHADE workspace adds the site
pnpm dev:check    # checks that pnpm dev starts every app, then stops them
pnpm db:migrate   # apply migrations
pnpm create-admin # the first admin (asks for the password)
pnpm typecheck
pnpm test         # unit and Postgres tests (on a test Postgres container it starts itself); CI runs typecheck + test
pnpm test:unit    # only the tests without a database, in seconds; test:db the Postgres ones; test:changed since main
pnpm test:e2e     # builds the admin and the API, then runs the Playwright tests in e2e/ on a fresh `shade_e2e` database
pnpm test:e2e:run tests/pages.spec.ts   # one spec (or --last-failed, -g "name") without rebuilding
```

| App | What it is |
| --- | --- |
| `apps/api` | The API (Hono, decision 0033); serves the admin's built files too. One image, roles `admin` (editors, site-build API, MCP) and `public` (visitor routes). |
| `apps/admin` | Nuxt app: the admin screens, a single-page app built to static files. |
| `shade/` | `@shadecms/shade`: everything shared, by feature (services, tables, admin screens, blocks, plugins). |
| `packages/` | Sites (decision 0042): `@shadecms/client`, `astro` (with the block components and site parts SHADE's own site renders), `next`, `sveltekit`, `nuxt`. |
| `e2e/` | `@shadecms/e2e`: the browser tests, and the test CMS that `shade-site`'s and the plugins' site tests run against. |

- `CLAUDE.md` — working rules and stack.
- `docs/decisions/` — why it is built this way and where it is going (`docs/decisions/index.md` lists them; not
  published on the docs site).
- `docs/archive/` — the original per-phase checklists and scaffold prompts (history only).

## Documentation

The docs live in their own private repository, `shadecms/shade-docs`, published at shade-docs.rg-digital.dev:
getting started and Coolify setup, the guide (every feature: what users can do, who may do it, the rules), the
developer pages (architecture, collections, plugins, reading the code, and per feature its code and tests), and the
roadmap and known issues. Check it out next to this repository, as `../shade-docs`.

A change to what users can do, or to a feature's code or tests, comes with a pull request in `shade-docs`; the two
link each other and are merged together. Ticking a roadmap step off is part of that step's docs PR.

## Licence

SHADE is licensed under the [Functional Source License 1.1, Apache-2.0 future licence](LICENSE.md) (FSL-1.1-ALv2):
any use except offering it as a competing product or service, and each release becomes Apache-2.0 two years after it
is published. "SHADE" is RG Digital's trademark. See `docs/decisions/0023-licence-and-ownership.md`.
