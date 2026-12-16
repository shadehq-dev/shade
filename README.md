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
team works in an admin app, modules add what the business needs (appointments, a shop, forms, its own records), and
frontends in any framework (Astro, Next.js, Nuxt, SvelteKit, or plain HTTP) read it over the API. Anyone may host it,
run it and change it, and nothing ties a business to RG Digital, which built SHADE, or to any other provider. We're
open about [how SHADE is built with AI](AI_USE.md).

> **Status: pre-release.** SHADE is under active development and not ready for production use yet. Data formats,
> APIs and the module SDK may still change between versions.

## Help

For help with SHADE itself, go to the project: the documentation, and
[GitHub Discussions](https://github.com/shadehq-dev/shade/discussions) on this repository. Report a vulnerability
privately: see [SECURITY.md](SECURITY.md).

## Documentation

The documentation lives in its own repository, [`shadehq-dev/shade-docs`](https://github.com/shadehq-dev/shade-docs)
(Markdown in `content/`): getting started and setting SHADE up, the guide (every feature: what users can do, who
may do it, the rules), the developer pages (architecture, collections, modules, frameworks, reading the code) and the
roadmap and known issues.

Why SHADE is built the way it is: the decision records in [`docs/decisions/`](docs/decisions/index.md), next to the
code.

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/api` | The API (Hono, decision 0003); serves the admin's built files too. One image, roles `admin` (editors, content and data API, MCP) and `public` (account API, and the content API to read tokens). |
| `apps/admin` | Nuxt app: the admin screens, a single-page app built to static files. |
| `shade/` | `@shadestack/core`: everything shared, by feature (services, tables, admin screens, blocks, the module SDK). |
| `packages/` | `@shadestack/svg`, the SVG allow-list core's media library checks uploads against. |
| `e2e/` | `@shadestack/e2e`: the browser tests, and the test instance that SHADE's own site and the modules' site tests run against. |
| `docs/decisions/` | Why it is built this way and where it is going (`docs/decisions/index.md` lists them). |

`@shadestack/core`'s entry points (`/services`, `/schema`, `/tables` and the others in `shade/package.json`) are named
lists, never `export *`; names only tests use are in `/testing` (and `/db/testing`), and the full sets core's own
tests need stay internal (decision 0002 point 11).

The packages for frontends (`@shadestack/client`, `astro`, `next`, `nuxt`, `sveltekit`, the website editor's packages)
and the starters are the frontend kit, in its own repository,
[`shadehq-dev/shade-frontend`](https://github.com/shadehq-dev/shade-frontend) (decision 0016 point 12). SHADE's own
website is a frontend in its own repository (decision 0016), and the official modules live in theirs.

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

## Releasing

Decision 0005 point 1. Nothing is published by hand: pushing a version tag starts the release job on GitHub Actions.
Release tags can't be moved or deleted.

**Packages.** Every package whose `package.json` has `publishConfig` goes to npm under `@shadestack`: the module SDK,
`@shadestack/core` and `@shadestack/svg`, all at SHADE's version. The frontend kit (`@shadestack/client`, `astro`,
`next`, `nuxt`, `sveltekit`, `cloudflare`, `render`, `tree`, `expressions`, `styles`, `interactions`, `a11y`) is
published from `shade-frontend` with its own copy of the script. In the workspace the packages stay `private`. 0.1.0
isn't out: the pre-release 0.1.0-next.2 of the module SDK, core, svg and the kit is on npm under the `next` tag
(`npm install @shadestack/module-sdk@next`); the framework adapters (`next`, `nuxt`, `sveltekit`) aren't published
yet.

`pnpm release:packages` (`scripts/release-packages.mjs`) stages each package as its folder with exactly the files its
entry points reach and its dependencies at their versions (`workspace:` becomes that package's version), packs it
with pnpm and checks the tarball: the repository's version (SHADE's here; in `shade-frontend` the kit's, or an
adapter's own with a range of kit versions that holds the kit's and a changelog section for it), no `workspace:` left,
every relative import inside the package, every other import declared, and the licence. The SDK depends on
`@shadestack/core` at SHADE's exact version and imports core through it (`@shadestack/core/internal/<path>`, which
core has only as published). Every package must be `publishConfig.access: 'public'`. The registry is npm's public one
unless `--registry` names another (https only), and the token comes from the release runner's npm configuration. It is
a dry run unless given `--publish`; in `shade-frontend`, `--publish --adapter <name>` publishes only that adapter.

Each package is built where it is staged: one TypeScript program per package with its own compiler options, relative
imports ending in `.js`, `exports` giving `{ types, default }` and no TypeScript source left, since Node refuses to
strip types under `node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). Every run unpacks the packed
packages into a scratch project, imports every entry and runs every bin on plain Node (components, CSS and framework
modules are left to the bundler). `shade-module init` writes a module depending on `@shadestack/module-sdk` in SHADE's
range (`^0.1.0-next.2` today) from npm with no `.npmrc`; inside the workspace a module switches it to `workspace:^`.

**Workflows** (`.github/workflows`; `pnpm ci:check` in the workspace fails on a workflow that breaks these rules):
- `ci.yml`, on pull requests (drafts skipped) and pushes to `main`: lint, the typecheck, the security checks and
  `pnpm test:affected` (each package's own `test` script under pnpm's filter `...[origin/main]`, no other tool; a
  change at the root runs everything).
- `full.yml`, weekly, by hand and before a release: the browser tests by area side by side, the image scan and Better
  Auth's advisories (`pnpm advisories:better-auth`, see `shade/modules/team/team/README.md`; the release notes record the
  date, the version and why each advisory does or doesn't touch SHADE).
- `release.yml`, on a version tag (`v1.4.0`): the full run, then `pnpm release:packages --publish` with npm
  provenance (`id-token: write`, `NPM_CONFIG_PROVENANCE`, the token as the secret `NPM_TOKEN`), then the image to
  GitHub Container Registry, scanned and started before the push, tagged by version (`1.4.0`) and channel (`stable`,
  or `next` for a prerelease).

Every workflow has `paths` filters, a `concurrency` group that cancels a superseded run (a release never cancels), a
`timeout-minutes` on every job, Ubuntu runners (the desktop app's installers aside) and a pnpm store cache; Dependabot
is weekly and grouped. Every job checks `!github.event.repository.private`, so a private repository runs none. The
site, the official modules, the workspace and the docs check out the SHADE workspace with their own commit in it,
using the secret `SHADE_WORKSPACE_TOKEN` (a token that may read the `shadehq-dev` repositories), since the workspace
is private, and install with `--frozen-lockfile` from the workspace's `pnpm-lock.yaml`.

Where Nix is available (Linux or WSL2) the release also builds the native package and runs its VM test, and says when
it skipped them (`pnpm release:gates`, gate `nix`).

## Running natively on NixOS

Experimental in 0.1 (decision 0005 points 3 to 11); the image stays the reference way to run SHADE. `flake.nix` gives
`packages.<system>.shade` (`nix/package.nix`, for `x86_64-linux` and `aarch64-linux`), `nixosModules.shade`
(`nix/module.nix`), `checks.<system>.nixos` (the VM test, `nix/test.nix`) and `checks.<system>.module` (the module's
refusals, `nix/module-check.nix`).

What the image assumes, and the package reproduces (read in the code on 15 November 2026): one writable folder,
`/app/data` (uploads, module packages, backups); port 4000; `node server.mjs` as `USER node`; the Postgres client of the
server's major version (18) for backups and restore (`bootstrap/backups.ts`, `console/restore.ts`); `sharp` and
`workerd` as native npm packages beside the bundle, `workerd` started by `require('workerd')` and `spawn`
(`sandbox/host.ts`), on glibc (the reason the image is Debian, not Alpine). Everything else comes from the environment
(`apps/api/src/config.ts`).

The package: the pnpm dependencies are one fixed-output download (`fetchPnpmDeps`) pinned by its hash, which changes
with `pnpm-lock.yaml`; Node is nixpkgs' `nodejs_26`; `workerd` and `sharp` are the npm binaries SHADE pins, patched to
the Nix store's glibc with `autoPatchelfHook`; the Postgres client is `postgresql_18`; the admin's typefaces, Geist and
Geist Mono, come from `geist-font`. The output holds `server.mjs`, `console/`, `admin/` and the two native packages, as
`/app` does in the image (without `console/install`, which sets up Docker Compose); `SHADE_WORKERD_PATH` names the
patched `workerd`.

The module, `services.shade.instances.<name>`, per instance: `roles` (`admin`, `public` and `worker` as systemd
services `shade-<name>-<role>`, or `[ "all" ]`; `admin` alone migrates, as `MIGRATE_ON_START` does); its own system
user, state folder `/var/lib/shade/<name>` in place of `/app/data`, Postgres database (`services.postgresql`, made
with its three roles by the oneshot `shade-<name>-database` (decision 0007 point 9): SHADE runs as `shade-<name>` over
the local socket, so no password, and owns nothing; the owner `shade-<name>-owner` (the admin and the console) and the
backup role `shade-<name>-backup` (the worker) connect over the loopback address with the passwords in
`database.ownerPasswordFile` and `database.backupPasswordFile`, each loaded only where it is used) and Redis server (`services.redis.servers.<name>`,
Valkey as package); `apiUrl`, `adminUrl` and `settings` (any further environment variable, as in `config.ts`; a
secret's name is refused); `environmentFile` for secrets (`APP_SECRET` and the backup and provider secrets) and
`redis.passwordFile`, which the Redis server reads too, both read at start; an optional `proxy = "caddy"` with the
template's routing (`/api/v1/account` to `public`, the rest to `admin`, as `deploy/compose.yml` says). Every service is
hardened: `ProtectSystem=strict` with only the state folder writable, `PrivateTmp`, `NoNewPrivileges`, no
capabilities, memory limits from the small-server budget, never `MemoryDenyWriteExecute`. Readiness and shutdown are
the image's: `/health` answers the same and `SIGTERM` drains the same.

## Contributing and security

Issues, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report a vulnerability
privately, never in a public issue: see [SECURITY.md](SECURITY.md).

## Forks and contributions

Most changes don't need a fork. When SHADE doesn't do what a business needs, a module can usually add it, and when a
module can't, an issue shows where SHADE falls short, which is something we want to hear about.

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
