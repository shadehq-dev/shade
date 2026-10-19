# 0031 — A plugin SDK, and core features in the same shape as plugins

**Status: Accepted, amended by [0033](0033-api-app.md), [0044](0044-installed-plugins.md), [0050](0050-plugin-sdk-surface.md), [0055](0055-plugins-act-as-themselves.md), [0057](0057-the-sdks-promise-to-plugin-authors.md)**

**Amended by** [0033](0033-api-app.md) (point 3 dropped; point 6: the API is its own app and MCP goes with it), [0044](0044-installed-plugins.md) (points 1–2: every plugin is installed; signed by a trusted key it runs with full access, otherwise sandboxed; the SDK is the published `@shadecms/plugin-sdk`) and [0050](0050-plugin-sdk-surface.md) (point 1: core's tables are not part of the SDK; plugins use services). Also [0055](0055-plugins-act-as-themselves.md) (point 1's 'reading and writing entries' is delivered, and point 2's plugin actor for trusted plugins). Also [0057](0057-the-sdks-promise-to-plugin-authors.md) (consequences: the names `sdk.test.ts` listed are now the contract, `contract.json`, with each name's version, types, the manifest's parts and the admin host's names).

**Since then** (18 October 2026): `@shadecms/shade/plugin` → `@shadecms/plugin-sdk` (`shade/plugin-sdk`); `shade/plugins/<name>/` → the plugins' own repositories; `features/plugins` → `features/plugin-manager`; `apps/admin/server/app/routes/admin/*.ts` → `apps/api/src/routes` and `http/controllers` ([0033](0033-api-app.md)); `docs/3.developers/…` → shade-docs `content/3.developers/…` ([0045](0045-docs-repository.md)).

Refines [0009](0009-feature-folders.md), [0010](0010-admin-and-api-one-app.md), [0011](0011-switchable-plugins.md)
and [0025](0025-plugin-model.md).

## Context
In October 2026, with 22 core features and two plugins, Dimitri asked whether the structure is still the best one:
the name of `apps/admin`, how logic, the API, pages and plugins are organised, and whether the API (and MCP) should
come out of the Nuxt app again. He wants plugins to work like WordPress plugins: every file of a plugin in one place,
hooking into the CMS's own process.

What we found:
- Plugins already live in one folder (`shade/plugins/<name>/`: tables, services, admin screens, site blocks,
  migrations, translations) and hook in through their `definePlugin` manifest (routes, blocks, hooks, jobs, MCP
  tools, settings, consent categories). Core never imports a plugin.
- But there is no plugin API. Plugins import core's internals by relative path
  (`../../../features/audit/server/audit`, `../../../features/plugins/server/turn-off`); commerce and appointments
  together use about 20 internal core files. A refactor in core can break a plugin, nobody can say what a plugin may
  use, and an outside developer would need to know core's folder layout.
- Core features keep their API routes in `apps/admin/server/app/routes/admin/*.ts`, plugins in their own folder
  (`server/routes.ts`). Changing forms touches two places, changing commerce one: the only place where 0009's "a
  feature in one folder" does not hold.
- "Plugins" means three folders: `shade/platform/plugins` (the loader), `shade/features/plugins` (switching on and
  off, settings, the guided turn-off) and `shade/plugins` (the catalog).

## Decision
1. **A plugin SDK: `@shadecms/shade/plugin`.** One entry point with what a plugin may use: `definePlugin` and
   `defineBlock`, the service context, permissions, audit, errors and hooks, the database helpers and the vault,
   reading and writing entries, the email and payments services, the turn-off helpers and the test helpers. The
   plugins move onto it, and a lint rule lets a plugin import only that entry and its own folder. Behind it core can
   change freely. As in WordPress: everything of a plugin in one place, and only the official API into core.
2. **Plugins are built in for now; uploading them is an open question.** "At runtime" means while an instance runs,
   without a new image: an admin uploads a plugin file on the Plugins screen and it starts working, as in WordPress.
   Today that cannot work: a plugin's admin screens are compiled into the admin app, its server code into the
   server bundle, and every client runs the same tested image (0017). So plugins come with the image and admins
   switch them on and off (0011), as in Payload and Strapi. Uploads are technically possible, in three parts:
   - the site part is already built at deploy time by the runner, so an uploaded plugin's blocks can join that build;
   - the server part can be loaded from a volume at start (upload, restart, migrations run, the plugin appears in the
     catalog switched off);
   - the admin screens would be shipped prebuilt (ES modules sharing the admin's Vue) and loaded by the admin.

   The real cost is trust: an uploaded plugin runs with full access to the database and the vault's secrets, which
   is WordPress's main security problem. Options for Dimitri:
   - **A.** Built in only (today).
   - **B.** Signed uploads: an instance accepts a plugin only when it is signed with a key its owner trusts (set in
     the instance's configuration, e.g. RG Digital's key; no licence check, no external service). Needs the plugin
     SDK (point 1), a build command that packs a plugin, and the loaders above. Recommended, after point 1.
   - **C.** Unsigned uploads, as WordPress. Not recommended.

   Dimitri leans to C (October 2026): instances are self-hosted and owners should choose what they run, with the
   SDK regulating what custom plugins can do. An SDK alone cannot enforce that: code in the same Node process can
   import a database driver, read the environment (database URL, vault key) or the disk, whatever the SDK offers. So
   uploaded plugins need a boundary the code cannot step over:
   - **Permissions in the manifest**, shown to the admin on upload and approved like a phone app's: its tables,
     the collections it reads or writes, routes, hooks, email, outgoing hosts, secrets.
   - **Server code in its own process**, started with Node's permission model (no disk outside its folder, no child
     processes, no native addons), without the instance's environment. It reaches core only through the SDK over a
     channel, acting as `plugin:<name>` with the same permission checks as every other actor.
   - **Its own Postgres role and schema**: it can touch its own tables and nothing else, enforced by the database.
   - **Admin screens in a sandboxed iframe**, talking to the admin through messages, so they never hold the editor's
     session.
   - **An instance setting, off by default**: "Allow unsigned plugins", with a warning. Signed plugins (B) install
     without it; built-in plugins keep running in-process as today.

   This combines B and C and leaves the choice to the owner. It is a large piece of work (the isolated runtime
   above all) and comes after the plugin SDK.

   **Prior art: Cloudflare's EmDash** (MIT, Astro-based, 1.0 in September 2026) works this way and also runs
   self-hosted on Node, without Cloudflare's services:
   - two kinds of plugin: *native* (in the main process, full access, shipped with a redeploy) and *sandboxed*
     (installed from the admin, only the capabilities the admin approved in a consent dialog; new capabilities in an
     update need approval again);
   - sandboxed plugins run in Cloudflare's open-source Workers runtime, `workerd`, which EmDash starts as a child
     process on Node (`@emdash-cms/sandbox-workerd`); on Cloudflare in Dynamic Workers;
   - they reach the CMS only through a bridge (`ctx.http.fetch()` and friends) that checks every call; outgoing
     requests only to the hosts the plugin listed;
   - no database access: each plugin gets its own collections and key-value storage;
   - their admin screens are described in JSON (Block Kit), not code; only native plugins add site rendering;
   - plugins come from signed registry records (on the AT Protocol), checked on install.
   - Known limits of the Node runner: no CPU or memory caps (a 30-second wall time), so a bad plugin cannot read
     data but can use the server's resources.

   For SHADE that suggests: today's plugins become the *native* kind; uploaded plugins the *sandboxed* kind, in a
   `workerd` child process (Apache-2.0, a dependency to ask for), with storage through the SDK instead of their own
   Postgres role, admin screens described with SHADE's existing field definitions instead of a sandboxed iframe, and
   site blocks composed only of existing blocks, so no uploaded code reaches visitors.

   **Chosen (Dimitri, October 2026):** this native and sandboxed split. Uploads may be unsigned (C), behind the
   consent screen; signatures can be added later. The sandbox runtime (`workerd`) is asked for as a dependency when
   the work starts, after the plugin SDK.
3. ~~**Core features take the same shape as plugins.**~~ Dropped by [0033](0033-api-app.md): the routes live in
   `apps/api` as controllers, laid out like Laravel; the services stay in the features. (The idea was that each
   feature registers its own routes from `features/<name>/server/`, with the Hono app assembled in the package.)
4. **`features/plugins` becomes `features/plugin-manager`**, so "plugins" means the catalog again.
5. **The name `apps/admin` stays.** "Studio" fits the editing side (visual editor, theme editor, live preview, AI
   review). Clients never see the folder; a developer who takes over understands "admin" at once, and with the API in
   its own app (0033) the admin app is exactly that. "Studio" may be used as wording in the UI and the docs.
6. **MCP stays in the API.** (This point first kept the API inside the Nuxt app; [0033](0033-api-app.md) moves it to
   its own app, `apps/api`, and MCP goes with it as a route group.)
   - MCP is another way into the same services, with its own token, actor and rate limit. Its safety comes from
     core's permission checks (deny by default, drafts only, the `ai` role's hard limits), not from a process
     boundary. A separate MCP server would need its own database connection, auth and plugin loader (plugins add MCP
     tools). If AI traffic ever needs isolating, it becomes a third role of the same image (`mcp`).

## Order
Before roadmap step 14.1: (1) the plugin SDK and the lint rule, then the API app of
[0033](0033-api-app.md), then (3) the rename. Scheduled publishing adds routes; they go straight into the new
shape.

## Consequences
- Plugins depend on one entry; what it exports is a promise to plugin authors and changes deliberately.
  `shade/plugin-sdk/sdk.test.ts` lists every exported name. Plugins inside this repository import it by relative
  path (`plugin-sdk/`), like all code inside `shade/`; the package entries are for code outside it.
- The developer docs (`docs/3.developers/1.architecture.md`, `3.plugins.md`) describe the SDK.

## Revisit when
Dimitri chooses signed plugin uploads (point 2, B), or MCP traffic needs its own process.
