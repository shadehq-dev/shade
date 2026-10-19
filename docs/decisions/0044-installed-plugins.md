# 0044 — Installed plugins: signed with full access, or sandboxed

**Status: Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md), [0055](0055-plugins-act-as-themselves.md), [0056](0056-where-plugins-appear-in-the-admin.md), [0057](0057-the-sdks-promise-to-plugin-authors.md)** (October 2026). Builds on [0043](0043-headless-core-hosted.md). Replaces the catalog of
[0011](0011-switchable-plugins.md) and amends [0031](0031-plugin-sdk-and-one-shape.md),
[0034](0034-uploaded-plugins.md) and [0040](0040-uploaded-plugins-limits-signatures-blocks.md).

**Amended by** [0053](0053-plugin-routes-for-signed-in-visitors.md) (point 2: "visitors" becomes real for trusted plugins; the consent screen also lists what a plugin does beyond the admin). Also [0055](0055-plugins-act-as-themselves.md) (points 2 and 3: the consent also lists what the plugin's own actor may do and that it can receive form submissions). Also [0056](0056-where-plugins-appear-in-the-admin.md) (point 6: screens, dashboard widgets, entry panels and settings sections, compiled ahead). Also [0057](0057-the-sdks-promise-to-plugin-authors.md) (point 5: SHADE's version is the SDK's, a removal is a major version from 1.0, and plugins require plugins with `requires: { name: range }`; point 10: `shade-plugin init` depends on the published SDK, which is ready to publish once the registry runs).

## Context
- Today there are two kinds of plugins. Catalog plugins (`shade/plugins/`) ship in every image and run inside the
  API with full access (0011). Uploaded plugins run in a workerd sandbox with a few capabilities: reading content,
  sending email, calling allowed hosts, a key-value store, blocks and simple admin pages (0034, 0040).
- 0040 added signatures: a plugin signed with a key in `SHADE_TRUSTED_PLUGIN_KEYS` installs without the upload switch,
  but still runs in the sandbox.
- With a bare core (0043), the official plugins and the plugins made for one client must be installed per instance,
  and a client must own the code made for them. Neither fits a catalog in the image. A sandbox is too narrow for a
  real custom tool, which needs its own tables, screens and full use of core's services.

## Decision
1. **Every plugin is installed, none is built in.** A plugin is a package (one file) installed on an instance in the
   admin, or by RG Digital for a hosted client. The official plugins become packages like any other.
2. **Signed by a trusted key: full access.** The plugin runs inside the API, with the same access as a catalog plugin
   today: its own tables and migrations, routes, jobs, hooks, admin screens, blocks, collections, MCP tools, and core's
   services (users, permissions, email, payments, scheduling, visitors). The consent screen says plainly that it can
   read and change everything.
3. **Unsigned, or signed by an unknown key: sandboxed**, exactly as 0034 and 0040 describe, when the admin allows
   uploads. Nothing changes for them.
4. **Trust is a key, per instance.** `SHADE_TRUSTED_PLUGIN_KEYS` lists who may install code with full access. RG
   Digital's key is in it on hosted instances. A client who leaves adds their own key and signs their own plugins
   from then on (0043, point 6).
5. **A stable plugin SDK.** Installed plugins are built apart from SHADE, so they may only use the published SDK
   (`@shadecms/plugin-sdk`, grown from `shade/plugin-sdk/`): the service context, `definePlugin`, permissions, hooks,
   jobs, routes, collections, blocks and core's services. Each plugin declares the SHADE versions it works with
   (`shade: "^1.4"`); SHADE refuses to install one it doesn't match. Shared libraries (Vue, Nuxt UI, Zod, the database
   client) come from SHADE, never bundled by the plugin.
6. **What a package holds, and where each part goes:**
   - server code, one bundled ES module, loaded by the API;
   - SQL migrations, applied on install and update (only adding, as in 0017; removing a plugin keeps its tables until
     the admin deletes its data, as switching off does today);
   - admin screens, compiled ahead to ES modules, loaded by the admin when opened, using the admin's own Vue and
     Nuxt UI;
   - Astro components for its blocks, fetched by the site runner before each build (website plugin, 0043).
7. **Updates per plugin.** A new version of a plugin can be installed on the instances that use it, without a new
   SHADE image, in the same waves as SHADE's updates.
8. **The signing key is guarded.** RG Digital's private key is never in a repository or on a server; signing happens on
   one machine (or in a CI job with the key as a secret). A leaked key is removed from `SHADE_TRUSTED_PLUGIN_KEYS` on
   every instance and a new one made.

9. **Core never knows a plugin.** No code, table, migration, text, build step or test of core names a plugin or
   reaches into a plugin's folder; core only offers the slots any plugin fills. A plugin brings everything of its own:
   - **its collections' tables, in its own migrations.** Packaging generates them next to its own tables (orders,
     stock) and puts the generated table definitions in the package; core's generated file holds only core's built-in
     collections (pages, posts, forms, navigation, footer);
   - **its texts**, in both languages: its admin texts, the Dutch labels of its blocks, collections and fields, and the
     names it shows in core's screens (an email's source in the email log, its retention and privacy kinds);
   - **its styles**: the CSS its admin screens need, compiled with the package, since the admin's stylesheet is built
     without them;
   - **its tests**: unit and Postgres tests with the plugin (`plugin-sdk/testing`), browser tests that install the
     package on a test instance. Core's tests that need a plugin install a small fixture plugin, never a real one.
   A lint rule keeps it true: outside a plugin's own folder, a plugin's name may only appear in comments.

## Consequences
- Loading admin screens at runtime is the largest piece of work: today the admin is built with every screen in it.
- The plugin SDK becomes a promise: a breaking change in it is a major version of SHADE.
- The order of work: the SDK and packaging first; then server code, migrations (collections included), texts and
  tests from the package; then admin screens and their CSS at runtime; then the site's components. Appointments goes
  first (no collections), commerce second, the website plugin (0043) last. The lint rule of point 9 is switched on
  when commerce has moved.
- `shade/plugins/catalog.ts` and the catalog switch go away once appointments and commerce are packages. The plugin
  switch (on/off) stays for installed plugins.
- Tests of a plugin run against the SDK and a test database, as today (`shade/plugin-sdk/testing`).
- Signing tools exist already (`plugin-keys`, `sign-plugin`); packaging (bundle, compile screens, sign) becomes one
  command.

10. **Plugins live in their own repositories, joined in one workspace.** Added after acceptance, at Dimitri's request
    (October 2026).
    - `shade` holds core, the plugin SDK and one fixture plugin for core's tests. Each official plugin has its own
      repository from the start (`shade-plugin-website`, `shade-plugin-commerce`, `shade-plugin-appointments`), moved
      out with its history. A client's plugins live in the client's own repository.
    - A workspace repository, `shade-workspace`, holds them as git submodules (`shade/`, `plugins/<name>/`) with a
      pnpm workspace over all of them: locally the plugins use the SDK straight from `shade/`, and one `pnpm dev` runs
      SHADE with every plugin loaded from its folder. The submodule pointers record which commits belong together;
      a plugin is updated by moving its pointer.
    - `shade` itself never contains or names a plugin (point 9); only the workspace knows the full set.
    - While core and the plugins still change together, a change lands in every repository it touches at once: one
      PR per repository, merged together, and the workspace's pointers moved with them. Once the SDK settles, each
      plugin depends on a published SDK version and is released on its own.

## What core holds of the plugins today (October 2026), and where each goes
Found by searching the repository for the plugins' names and folder. All of it goes, under point 9:

| Where | What | Becomes |
| --- | --- | --- |
| `shade/features/entries/server/collections.generated.sql.ts`, core migrations `0018_commerce_catalogue`, `0021_commerce_vat_rate`, `0029_shipping_weight` and their snapshots | The shop's product and category tables, and their changes, as core's | The shop's own migrations. No client runs SHADE yet, so core's migration history can start again without them |
| `apps/api/src/bootstrap/runtime.ts`, `content.ts` | Import the catalog (`PLUGINS`, `TEST_PLUGINS`) to load plugins and their collections | Load what is installed (the database's list of packages) |
| `apps/admin/modules/shade-plugins.ts` | Builds plugin screens, texts and sidebar entries into the admin | Screens loaded at runtime (point 6); sidebar and texts from the installed package |
| `apps/admin/app/assets/css/main.css` (`@source` of `shade/plugins`) | Compiles the plugins' CSS classes into the admin's stylesheet | Each package brings its CSS |
| `apps/admin/scripts/labels.ts`, `apps/admin/i18n/labels/nl.json` | Collects the Dutch labels of plugin blocks and collections ("Product grid", "VAT rate") into core's file | Each package brings its Dutch labels |
| `shade/plugins/site.ts`, `apps/site/src/plugins.ts`, `shade/package.json` exports `./plugins/catalog` and `./plugins/site`, both tsconfigs | Import each plugin's Astro components into the site build by name | The runner fetches installed packages' components before each build |
| `shade/features/email/admin/locales/{en,nl}.json` (`sources.appointments`, `sources.commerce`) | Core's email log names the plugins | The plugin's texts name its own email source |
| `apps/api/Dockerfile`, `PLUGINS_DIR`, `shade/scripts/plugins-db.mjs` | The image copies every plugin's migrations; `db:migrate` walks `shade/plugins/` | Migrations come in the package, applied on install |
| `apps/api/src/config.ts` `SHADE_TEST_PLUGINS`, the `test-consent` plugin in the catalog | A test fixture loaded by a production setting | A fixture package the site tests install |
| `e2e/tests/plugins-commerce.spec.ts`, `plugins-appointments.spec.ts`, the seeds in `e2e/site-server.ts`, `e2e/site-tests/site.spec.ts` | Core's browser tests test the plugins | Each plugin's own browser tests, run against a test instance with the package installed |
| `eslint.config.mjs` rules for `shade/plugins/*`, `apps/admin/scripts/locales.test.ts` (reads `shade/plugins/*/admin`) | Core's tooling checks plugin folders | The same checks in the plugin template and its packaging command |
| Core tests that use `'appointments'` or `'commerce'` as a sample name (scheduling, retention, privacy, email, payments, roles) | Harmless strings | A neutral name (`'example'`), so the lint rule holds |

Not couplings, and staying: the comments that use the plugins as examples, the shared services they build on
(payments, scheduling, visitors, consent, 0043), and the generic plugin machinery (the loader, the switch, the
dispatcher, and the payment, data source, publish check, retention and privacy slots).

## How it was built (October 2026, roadmap 15.1–15.5)
Every row of the table above is done; the catalog is gone and `pnpm lint` keeps core free of plugin names.
- **Packages** (`shade-plugin build`, `sign`): server code bundled on the instance's own SDK, zod and drizzle (a Node
  resolve hook); admin pages compiled to ES modules that take the admin's Vue, components and composables from a host
  global, with their own Tailwind stylesheet; site and shared sources, which `@shadecms/astro` fetches before every
  site build; migrations and texts. Installs, updates and removals take effect after a restart the admin asks for.
- **Collections** (point 9): `shade-plugin collections` generates a plugin's collection tables from its definitions
  with the same generator as core's; the plugin declares them (`db.collectionTables`) and its own migrations create
  them. Core's generated file has the built-in collections only, and core's migration history started again with one
  baseline (`0000_baseline`): no client ran SHADE yet.
- **Texts**: a plugin brings `labels.nl.json` and `errors.nl.json` next to its admin texts, and names its email source
  (`<name>.email.source`); `checkPluginTexts` checks them as core checks its own.
- **Tests**: core's tests use fixture plugins (`platform/plugins/fixtures`: package-probe, test-consent), installed as
  packages in the browser tests; a plugin's browser tests run against SHADE's test instance with it installed
  (`SHADE_E2E_PLUGINS`, `@shadecms/e2e/plugin-config`).
- **The rule** (point 9): `scripts/plugin-names.mjs`, an ESLint rule for code and a check of every other file, with
  the official plugins' names and those in the workspace's `plugins/` folder.
- **Repositories** (point 10): `shade-plugin-appointments` and `shade-plugin-commerce` with their history, joined with
  SHADE and the docs in `shade-workspace`.

## Revisit when
- A plugin needs a part this model can't load at runtime.
- Clients want to install plugins from third parties; then a review step or a marketplace, not just a key.
