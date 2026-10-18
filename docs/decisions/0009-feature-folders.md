# 0009 — One `shade` package, organised by feature

**Status: Accepted, amended by [0033](0033-api-app.md), [0047](0047-site-as-a-frontend.md), [0048](0048-layers-and-front-doors.md)**

**Amended by** [0033](0033-api-app.md) (the API is its own app, `apps/api`; `apps/admin` is the admin screens only), [0047](0047-site-as-a-frontend.md) (SHADE's site and the features' `site/` parts left core) and [0048](0048-layers-and-front-doors.md) (layers and front doors, checked by the architecture test).

**Since then** (18 October 2026): `apps/site` → the shade-site repository; the Astro components of `shade/blocks/` and the features' `site/` parts → `@shadecms/astro` (`packages/astro`, [0047](0047-site-as-a-frontend.md)).

## Context
The code was split into nine shared packages by layer: types (`schema`), content model (`collections`),
blocks, tables (`db`), logic (`core`), AI tools (`mcp`), module loader (`modules`), read client (`sdk`) and
instance config (`config`). Four of them were under 350 lines. One feature was spread over many places: media
lived in 15 files across 7 packages and apps, and adding a field type meant about 12 edits in 4 places, because
each of the 9 steps of the content engine had its own `switch` over all 17 field types. Every package also
carried its own `package.json`, tsconfig and re-export `index.ts`.

The comparison with Payload, Directus, Strapi and Keystone (October 2026) showed that none of them puts each
layer of one server in its own package, that separate database packages exist only to support several
databases, and that recent restructurings in those projects merged packages rather than split them.

## Decision
- **Three workspace packages:** `apps/admin` (Nuxt admin and API, see 0010), `apps/site` (Astro) and `@shadecms/shade` (folder `shade/`)
  (everything shared).
- **Core features have the same shape as plugins** (0011): each is one folder under `shade/features/` with up
  to four parts:
  - `shared/` — types and input schemas, safe in the browser;
  - `server/` — tables (`*.sql.ts`), service, routes, tests;
  - `admin/` — screens and components for the admin;
  - `site/` — Astro components.
- **One folder per field type** under `shade/fields/`, holding everything that type needs (validation,
  columns, read/write, filters, references, editor component). The engine looks field types up instead of
  switching over them.
- **Core blocks** keep their definition and Astro component side by side under `shade/blocks/`.
- **Cross-cutting plumbing** (service context, errors, permissions, database client, the feature/plugin loader,
  languages) lives in `shade/platform/`.
- One Drizzle config reads every `*.sql.ts`; the migrations folder and its history stay as they are.
- The apps load `admin/` and `site/` parts from features and plugins through the same loader.

## Rules (enforced by lint, using ESLint's built-in `no-restricted-imports` to start)
- `shared/` imports nothing from `server/`, `admin/` or `site/`.
- `admin/` and `site/` never import `server/` (no database code or secrets in the browser).
- A feature uses another feature only through its `shared/` part or its public `server/index.ts`.
- Core features never import plugins; plugins use core only through foundation services (0012) and `platform/`.
- Every package is linted, not only the admin.

`eslint-plugin-boundaries` is the next step if feature-to-feature rules are broken in practice.

## Unchanged
The rules in CLAUDE.md: thin routes, a permission check first in every service, validation, one transaction,
an audit entry, `ShadeError` codes, deny by default.

## Consequences
- A feature or field type is read and changed in one folder.
- The browser/server separation is a folder rule checked by lint, no longer a package boundary.
- The feature/plugin loader is our own plumbing to maintain (plugins need it anyway).
- The move is done in small PRs, each leaving typecheck and tests green; a regenerated migration must come out
  empty to prove no table changed.

## Revisit when
A part of `shade` is needed outside this repository (for example a public SDK for third parties), which would
justify publishing it as its own package.
