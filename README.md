<picture><source media="(prefers-color-scheme: dark)" srcset="apps/admin/public/brand/shade-logo-white.svg"><img src="apps/admin/public/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# SHADE

**Hosted by you or for you, shaped to fit, and always yours.** Start with a website, a shop or bookings, and add what
you need as you go.

SHADE is the system a business or organisation runs on: its website, its shop, its bookings and the admin behind them,
in one place. Usually a developer or a host sets it up, but it's the business's from the first day. Its data lives in
its own setup, on a server it chooses, and if it ever switches developer or host, it takes everything with it. SHADE
is open source under the Apache License 2.0, built in the Netherlands with European rules in mind, and it works
wherever you are.

For the people who set it up: SHADE is self-hosted. Each instance runs on its own server with its own database. The
team works in an admin app, plugins add what the business needs (appointments, a shop, forms, its own records), and
frontends in any framework (Astro, Next.js, Nuxt, SvelteKit, or plain HTTP) read it over the API. Anyone may host it,
run it and change it, and nothing ties a business to RG Digital, which built SHADE, or to any other provider. We're
open about [how SHADE is built with AI](AI_USE.md).

> **Status: pre-release.** SHADE is under active development and not ready for production use yet. Data formats,
> APIs and the plugin SDK may still change between versions.

## Help

For help with SHADE itself, go to the project: the documentation, and GitHub Discussions on this repository
(turned on when the repositories go public). Report a vulnerability privately: see [SECURITY.md](SECURITY.md).

## Documentation

The documentation lives in its own repository, [`shadehq-dev/shade-docs`](https://github.com/shadehq-dev/shade-docs)
(Markdown in `content/`): getting started and setting SHADE up, the guide (every feature: what users can do, who
may do it, the rules), the developer pages (architecture, collections, plugins, frameworks, reading the code) and the
roadmap and known issues.

Why SHADE is built the way it is: the decision records in [`docs/decisions/`](docs/decisions/index.md), next to the
code.

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/api` | The API (Hono, decision 0003); serves the admin's built files too. One image, roles `admin` (editors, content and data API, MCP) and `public` (account API, and the content API to read tokens). |
| `apps/admin` | Nuxt app: the admin screens, a single-page app built to static files. |
| `shade/` | `@shadestack/core`: everything shared, by feature (services, tables, admin screens, blocks, the plugin SDK). |
| `packages/` | `@shadestack/svg`, the SVG allow-list core's media library checks uploads against. |
| `e2e/` | `@shadestack/e2e`: the browser tests, and the test instance that SHADE's own site and the plugins' site tests run against. |
| `docs/decisions/` | Why it is built this way and where it is going (`docs/decisions/index.md` lists them). |

The packages for frontends (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, the website editor's packages)
and the starters are the frontend kit, in its own repository,
[`shadehq-dev/shade-frontend`](https://github.com/shadehq-dev/shade-frontend) (decision 0016 point 12). SHADE's own
website is a frontend in its own repository (decision 0016), and the official plugins live in theirs.

## Developing

Node 26 or later, pnpm (the version in `package.json`'s `packageManager`; `npm install -g pnpm@<version>`) and Docker
(for Postgres).

```sh
cp .env.example .env
pnpm install
pnpm dev          # Postgres (Docker) + API on :4000 + admin on :3000 (forwards /api to it)
pnpm dev:check    # checks that pnpm dev starts every app, then stops them
pnpm db:migrate   # apply migrations
pnpm create-admin # the first admin (asks for the password)
```

In the SHADE workspace, where this folder is its `shade/` submodule, install from the workspace's root instead:
`pnpm install` here is refused (`scripts/install-guard.mjs`), since it would add a second `node_modules`.

Checks:

```sh
pnpm typecheck
pnpm lint         # style and the folder rules (no server code in shared/admin parts, core never names a plugin)
pnpm test         # unit and Postgres tests (on a test Postgres container it starts itself)
pnpm test:unit    # only the tests without a database, in seconds; test:db the Postgres ones; test:changed since main
pnpm coverage     # the full run, with a coverage report in coverage/ (reported, not enforced)
pnpm --filter @shadestack/svg test   # one package's own tests; pnpm test:affected those a branch changed and their dependents
pnpm test:e2e     # builds the admin and the API when they changed, then runs the Playwright tests in e2e/ on fresh `shade_e2e` databases
pnpm test:e2e:run tests/pages.spec.ts   # one spec (or --last-failed, -g "name") without rebuilding
```

`AGENTS.md` has the working rules and the stack in more detail.

### Docs and code together

A change to what users can do, or to a feature's code or tests, comes with a pull request in `shade-docs`; the two link
each other and are merged together. Check `shade-docs` out next to this repository, as `../shade-docs`.

## Contributing and security

Issues, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report a vulnerability
privately, never in a public issue: see [SECURITY.md](SECURITY.md).

## Forks and contributions

Most changes don't need a fork. When SHADE doesn't do what a business needs, a plugin can usually add it, and when a
plugin can't, an issue shows where SHADE falls short, which is something we want to hear about.

If you do change SHADE itself, please send the change back as a pull request. Everyone who runs SHADE gains from it, and
so do you: a change that lives in SHADE is one you no longer carry along through every update.

You may fork SHADE, commercially too. The one request is in [BRAND.md](BRAND.md): please don't rebrand it and sell it
as your own product.

## Licence

SHADE is under the Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). You may use, change and host it,
also commercially.

RG Digital made the name SHADE and its logo. See [BRAND.md](BRAND.md).

How the licence is kept (decision 0001 point 26): `package.json` `license` is `Apache-2.0` everywhere, and each
repository has the Apache License as `LICENSE` and SHADE's `NOTICE`. `pnpm release:packages` refuses a package with
another `license` or a licence file of its own, and checks that every packed tarball carries `LICENSE` and `NOTICE`.
`apps/admin/LICENSE` (the MIT notice of the Nuxt UI dashboard template) stays, and `NOTICE` names it. The admin's About
screen shows the `NOTICE` text read from the built image (`apps/api/src/http/controllers/about.ts`). Contributions are
signed off under the Developer Certificate of Origin (`git commit -s`, [CONTRIBUTING.md](CONTRIBUTING.md)). Before a
repository goes public its whole history is scanned for secrets: `shade` on 19 October 2026 with gitleaks, with no real
secrets and four test fixtures allow-listed in `.gitleaks.toml`.
