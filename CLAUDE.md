# SHADE

SHADE (Self-Hostable Adaptive Data Engine) runs underneath client systems: accounts, permissions, the admin, the API, the audit log and security are built in, and each project adds a plugin and a frontend. Wording rule: SHADE gets no category word (never "the SHADE engine", "an engine" or "a CMS"; the name already ends in Engine), "self-hosted" goes in its own sentence, and the full name appears at most once per page. Website editing is one optional plugin. Content is edited in a Nuxt admin app and read over the API by sites: SHADE's own static Astro site (`shade-site`) or any other frontend. Each client gets their own instance (one Docker deployment on Coolify). Clients own their instance outright: no license keys, no external services, and any competent developer must be able to take it over.

## Working mode
Claude implements features end to end: logic, admin UI, tests and docs. Dimitri reviews the PRs and makes the product decisions.
- Read docs/decisions before proposing a change of direction; record new decisions there.
- The docs are their own repository, `shadecms/shade-docs` (decision 0045), published as the docs site (shade-docs.rg-digital.dev; shade-docs: content/3.developers/4.docs-site.md). It is `docs/` in the SHADE workspace (`shadecms/shade-workspace`: SHADE, the docs and the official plugins as submodules in one pnpm workspace; shade-docs: content/3.developers/3.plugins.md), or checked out next to this one at `../shade-docs`. Only `docs/decisions` and `docs/archive` stay here.
- Docs and code change through paired PRs: a change to what users can do updates its feature page in shade-docs `content/2.guide`, a change to its code or tests the matching page in `content/3.developers/5.features`, in a shade-docs PR opened with this one; each links the other and they are merged together.
- shade-docs: content/4.project/1.roadmap.md lists the remaining steps in order; tick them off there, in the step's docs PR, as they land.
- Ask before adding a dependency.
- Commit, push and merge only when asked. One PR per step, each leaving typecheck and tests green.
- `pnpm lint` checks style and the folder rules (no server code in shared/admin parts). CI is off until GitHub Actions is back (roadmap: CI back on): run typecheck, lint, `pnpm test` and `pnpm test:e2e` locally.
- A change to what the site or the plugins use (packages, `e2e/`, the plugin SDK, admin modules) is also checked from the SHADE workspace: its `pnpm typecheck` (plugins, the site's `astro check`, the plugins' admin screens) and `pnpm test`, and the site's `pnpm test:e2e` in `site/`.
- Test what you build: Postgres integration tests for services, Playwright tests (`e2e/`, `pnpm test:e2e`) for admin screens.
- Write admin text through translation keys, Dutch and English (0019): `t('<feature>.…')` with the texts in the feature's `admin/locales/{en,nl}.json` (the shell's in `apps/admin/i18n/locales`, a module's in its manifest's `admin.locales`). `apps/admin/scripts/locales.test.ts` checks that every key exists and both languages match.

## Direction (accepted, being implemented)
The decisions index's "Start here" list (docs/decisions/index.md) describes SHADE as it is; docs/platform-plan-2026-10-18.md and docs/website-editor-plan-2026-10-18.md, with the roadmap (shade-docs: content/4.project/1.roadmap.md), are the order of work. The stack below describes the code as it is today.
- One `@shadecms/shade` package (folder `shade/`) organised by feature: each feature has `shared/`, `server/`, `admin/` parts (site parts left with the site, 0047); one folder per field type (0009).
- The API as its own Hono app, `apps/api` (0033, which replaced 0010's one Nuxt app).
- A bare, headless core hosted by RG Digital; SHADE's own site is a frontend in its own repository (0047, which kept website editing in core and moved the site and analytics out; platform plan step 7, decision 0059, makes website editing a plugin again).
- Every plugin installed, none built in: signed by a trusted key with full access, otherwise sandboxed; core never knows a plugin (0044; `pnpm lint` checks it: scripts/plugin-names.mjs). The official plugins live in their own repositories (`shadecms/shade-plugin-appointments`, `shadecms/shade-plugin-commerce`, `shadecms/shade-plugin-analytics`), on top of shared services in core (0012).
- Data sources and data blocks; item templates (0013). Personal pages via Astro server islands (0014).
- Multi-language in the base (0015). Better Auth for editors and visitors (0016).
- The docs in their own repository, `shade-docs`, changed in a PR paired with the code's; the decision records stay in `shade` (0045).
- One image for every client, updated from a registry (0017). Layered design (0018). Dutch and European market (0019).

## Stack
- pnpm workspaces monorepo, TypeScript strict. Packages use the @shadecms scope.
- apps/api: the API, a Hono server laid out like Laravel (decision 0033): `routes/` (one file per route group with its middleware), `http/controllers/` (thin actions), `http/middleware/`, `bootstrap/`, `console/` (create-admin), `sandbox/` (uploaded plugins in workerd, decision 0034), `config.ts` (the only place that reads the environment). It serves the admin's built files too. One image (`apps/api/Dockerfile`), roles `admin` (editors, build, MCP) and `public` (visitor-facing routes).
- apps/admin: Nuxt 4 + Nuxt UI v4, based on the official Nuxt UI dashboard template. The admin screens are a single-page app (`app/`), built to static files that apps/api serves on the same origin; no server code. Its dev server forwards `/api`, `/uploads` and `/health` to the API (`pnpm dev` starts both).
- SHADE's own site is a frontend in its own repository, `shadecms/shade-site` (decision 0047): Astro, static output, only /preview server-rendered, built on `@shadecms/astro`. In the SHADE workspace it is `site/`; its browser tests run against the test instance of `@shadecms/e2e` (`siteE2eConfig`).
- shade/ (`@shadecms/shade`): everything shared, organised by feature (see shade-docs: content/3.developers/1.architecture.md):
  - platform/: service context, errors, permissions, hooks, database client and migrations, module loader.
  - features/<name>/shared: browser-safe types and input schemas. features/<name>/server: tables (`*.sql.ts`), services, tests. features/<name>/admin: the feature's admin screens (pages, components, composables), mounted by apps/admin/modules/shade-features.ts.
  - fields/<kind>: one folder per field type (shared.ts, server.ts, admin/); the content engine looks types up instead of switching over kinds.
  - blocks/: block definitions (Zod props, editor fields, variants) — single source of truth. Their Astro components are in `@shadecms/astro`, their HTML for other frameworks in `@shadecms/client`.
  - sdk/: typed read client for the public API. exports/: the `schema` and `core` entry points for the apps.
  - plugin-sdk/: `@shadecms/plugin-sdk`, what a plugin may use of SHADE, and the `shade-plugin` command (build, sign, keys, init, collections). Plugins live in their own repositories and reach an instance as signed packages; core's tests use the fixture plugins in `platform/plugins/fixtures` (package-probe, test-consent). See shade-docs: content/3.developers/3.plugins.md.
    - Its names are a contract (decision 0057): every export (types too), manifest part and admin host name is in `plugin-sdk/contract.json` with the version that added it. A new name goes there with `since`; a name is removed or renamed only after `deprecated: { in, use }` and a `@deprecated` tag, at least one minor version later. Then `pnpm sdk:changelog` (`sdk.test.ts` checks both). SHADE's version is the SDK's and the published packages' (`pnpm release:packages --dry-run` checks they are ready).
- packages/: sites in other frameworks (decision 0042): `@shadecms/client` (framework-free: read client, blocks as HTML, `blocks.css`, preview bridge), `@shadecms/astro` (the `shade()` integration SHADE's own site uses), `@shadecms/next`, `@shadecms/sveltekit`, `@shadecms/nuxt`. See shade-docs: content/3.developers/7.frameworks.md.
  - `@shadecms/tree` (`packages/tree`): the new website editor's typed node tree (decision 0060): node types, validation, schema versions, tree operations, comparison per node; framework-free, not used by the pages feature until platform step 6.
  - `@shadecms/expressions` (`packages/expressions`): the website editor's expressions (decision 0061): the AST, type checker, interpreter and runtime, compilers to template code, formula grammar and URL allow-lists; framework-free, no dependencies, stored by `@shadecms/tree` in its bindings.
  - `@shadecms/styles` (`packages/styles`): the new website editor's styles (decision 0062): classes and local styles (by tree id and node id), variables with light and dark modes, breakpoints and container queries, typed values from a property allow-list, the CSS compiler with its output check, origin rules, the theme as default variables, WCAG contrast; no dependencies, not used by a feature until platform step 7. Class ids and variable names under `shade-` (and classes under `site-`) are SHADE's own.
  - `@shadecms/render` (`packages/render`): the website editor's rendering core (decision 0063): resolves a stored tree with its components, data, visitor (server islands only) and language into plain elements, client island templates and head data; the embed sanitiser, edit-mode markers, render limits, the islands' runtime (alone for the browser: `@shadecms/render/island`), SHADE's accessible widgets (`shade:dialog`…) and the conformance suite the Astro, Next, Nuxt and SvelteKit renderers are held to; no dependencies beyond the tree, expressions and styles.
  - `@shadecms/interactions` (`packages/interactions`): the new website editor's interactions (decision 0064): triggers, target nodes, keyframes or timelines and breakpoint scopes as data beside the trees (by tree id), their validation against the trees and styles, the page's JSON, and one small runtime on the Web Animations API (`@shadecms/interactions/runtime`, no imports) that honours reduced motion and binds clicks only to elements that are already interactive; not used by a feature until platform step 7.
  - `@shadecms/a11y` (`packages/a11y`): the website editor's accessibility checker (decision 0065): checks a tree with its layout, component library, styles and languages, inside components and through every branch, and returns `{ errors, warnings }`; errors block publishing; framework-free, on `@shadecms/tree` and `@shadecms/styles` only, not used by a feature until platform step 7.
- Decisions and their reasons: docs/decisions/. Read them before proposing a change of direction.

## Architecture rules
- API routes stay thin: parse input with a schema, call a core service, return.
- Services take a `ServiceContext` ({ db, actor, via, storage, deploy, hooks }, plus optional ones such as vault and mail) as first argument. No globals or env reads inside core.
- Every service starts with a permission check, validates input, writes in a transaction, records an audit entry.
- Core throws its own `ShadeError` (NOT_FOUND, FORBIDDEN, UNAUTHORIZED, VALIDATION, CONFLICT); the API maps it to HTTP (`apps/api/src/http/errors.ts`).
- The site never imports core or db — only the sdk over HTTP.
- Client sites never use Nuxt UI; blocks style themselves only with theme CSS variables.
- Layers and front doors (decision 0048): core's parts only use lower layers and enter other parts through their `index.ts`, `shared/index.ts` or `server/index.ts`; `scripts/architecture/map.ts` is the map and the architecture test enforces it. Never add to `scripts/architecture/baseline.json`; `pnpm architecture:baseline` only removes fixed entries.
- A part imports its own tables (`*.sql.ts`) directly and another part's through that part's front door; `shade/exports/tables.ts` gathers every table for the plugin SDK, the apps and tests, never for core's parts.
- A feature's part of the plugin manifest is a slot: its `plugin-slot.ts` declares the key on `ShadePlugin` and registers how it is checked and registered (`platform/plugins/slots.ts`), and `shade/exports/plugin-slots.ts` lists it. The hooks a part fires are declared in its `server/hooks.ts`.
- Deny by default. Never trust the client or the AI.
- Ask before adding a dependency.
