# Architecture review — 17 October 2026 (second pass)

*Decision numbers in this document were changed on 20 October 2026 to the records that now hold those decisions;
the table under "Earlier records" in [the decisions index](decisions/index.md) maps each old number to its new record.*

A second read-through of all of SHADE, after the architecture cleanup (steps 1–8, roadmap 15.6) and the same day's
test, secrets and `SHADE_ENV_FILE` work. Same four areas as [the first review](architecture-review-2026-10.md)
(platform and extensions; content and publishing; services and people; apps, packages and the repositories around
them), plus the import graph. Line references are as of `main` at `bde3dac`. Nothing was changed.

## In short
The cleanup did what it set out to do. The structure is now sound; what is left are holes at the edges and work
outside `shade/` that nothing checks.

1. **The layers hold.** Platform imports no feature, there are no cycles, and the baseline shrank from 563 to 380
   lines. What remains is mostly **front doors that are missing an export** (about 90 lines) and **field types that live
   in entries** (34 of the 76 layer lines).
2. **The new bugs are at the boundaries**: what a public request may filter on, what an uploaded plugin's worker
   receives, what a custom role with `settings.read` sees, what the email log keeps.
3. **Nothing checks the repositories around core.** One of today's shade commits broke shade-site's browser tests
   and nothing noticed: the workspace's typecheck and tests cover only `plugins/*`, and no repository except shade
   has CI.
4. **Old words survive in comments and names**: "built-in", "own site", "catalog" with two meanings, package names
   that no longer exist, and `shade/CLAUDE.md` still describes a static Astro site inside core.

## Metrics

| | First review (morning) | Now |
| --- | --- | --- |
| Baseline lines (layer / door / cycle) | 563 (166 / 394 / 3) | 380 (76 / 297 / 0) — `architecture.test.ts` 7/7 |
| Platform → feature imports | 21 features | 0 |
| Cycles | 3 (largest 14 files) | 0 |
| Parts with a front door | — | 14 of 27 |
| Graph | — | 395 files, 1467 imports, 887 cross-part; 444 deep imports (112 from `exports`, 34 from `plugin-sdk`) |
| Most-reached internal files | — | `entries/shared/fields.ts` (36), `audit/server/audit.ts` (31), `blocks/types.ts` (28), `entries/shared/values.ts` (18), `settings/server/settings.ts` (15) |

## Bugs and holes found (fix first)

"Read" means the code was read for this review. "Reported" means a reviewer read it and I didn't recheck.

**Fixed in step 1** (October 2026), each with a test: bugs 1, 2, 3, 4, 6, 7 and 10. For bug 4, a new admin-only action
`private.read` covers the visitor list, payments and the email log, and frontends' webhooks are shown masked. For
bug 3, link emails (`sendEmail(…, { link: true })`) are never kept for a retry.

**Step 2**: bug 5 fixed; the workspace's `pnpm typecheck` checks the site and the plugins' admin screens.

**Step 3** (publishing): bug 15 fixed (preview links need `collections.pages.read`), and from section 2 the
duplicate live slugs and templates (a publish check among published versions, the first published wins in old
data), the address collisions (language codes, the site's paths, item paths inside one another) and
`updatePageMeta` (no auto-publish without publish permission). **Bug 8 is not a bug**: decision 0012 says a schedule
publishes the latest version at that moment, and later edits go live with it. The reviewer's concern stands as a
question for the product: edits after scheduling go live without a new review.

**Step 4** (plugin loading): bugs 12, 13 and 14 fixed. Loads are all or nothing (repeats and foreign collection
tables refused while validating, the previous plugins registered again when registering fails, uploaded plugins'
routes swapped last); names the switch doesn't know are off; each worker's port is behind an inbound worker that
asks for a secret; an update with new routes or hooks asks for consent again.

**Step 5** (front doors): imports into other parts' internals moved onto their front doors (a script per entry,
keeping only those that make no runtime cycle; type-only imports written as `import type`), and the field
descriptor and value types moved from entries into the fields part (`fields/descriptor.ts`, `fields/values.ts`,
front door `fields/index.ts`; `ImageValue` into `platform/common`). The baseline went from 373 lines (76 layer, 297
door) to 109 (39 layer, 70 door), no cycles.

**Step 5a**: decided after the review: schedules and releases publish the version chosen (0012 amended).

**Third front-door pass** (after the review): the shared half of the fields registry joins `fields/index.ts`,
publishing's shared types its shared front door, and `data`, `layout`, `pages`, `payments` and `redirects` get the
front doors they lacked. Door lines 70 to 48; layer lines stay 39 (design questions, not imports).

**Step 6** (plugin SDK, decision 0009): `tables` left the server SDK (`userReference`, `isSitePath`,
`collectionReferences` and `getPaymentById` on a transaction instead; tests keep `tables` from `testing`), and a
plugin's code reads only its own settings (`ctx.plugin`). The three official plugins changed with it.

**Step 7** (words): no "built-in" plugins in code or messages, the loader's `startPlugins`, the dead package names,
analytics and the own site out of core's comments, `providerUrls` instead of `mollieApiUrl`, stale comments. Left
as they are: `builtinCollections` (core's collections are built in), the MCP `exposure: 'admin-only'` (it is checked:
such tools are never exposed) and the sidebar's icon (a design choice).

**Step 8**: the framework packages share `shadeFromEnv` and `findPage` from `@shadestack/client` (a malformed `%` in a
path is no page instead of a 500); the API's and the site's base images are pinned to digests; `.dockerignore` leaves
out test sessions; the site's test CMS no longer shares a port with SHADE's browser tests. Then, in a second round:
CI workflows for shade-site, the plugins, the workspace and the docs (shade's own now lets the tests start their
database, with the lock setting it needs); the workspace's lockfile as the lock of the site and the plugins until
their packages are published; the site's runner image from 2.1 to 1.7 GB (only the dependencies the site builds
with). Copying the site out on its own, and lockfiles of their own, wait for published packages (decision 0020).

| # | What | Where | Checked |
| --- | --- | --- | --- |
| 1 | **The public API filters, searches and sorts on hidden fields.** `listPublicEntries` builds its where, search and order clauses over every field of the model, while only the output is limited to `publicApi.fields`. A visitor can probe a hidden field's value one filter at a time. | `entries/server/collections.ts` ~945–1005 | read |
| 2 | **Path traversal into an uploaded plugin's worker.** `matchPluginRoute` decodes a `:param`, so `%2E%2E` becomes `..`. `pathOf` re-encodes it, but `encodeURIComponent` leaves dots alone, and `fetch` normalises `/p/../x` to `/x` (confirmed in Node). A public route can therefore reach other paths of the worker, which then receive no actor. The reach is narrower than "any path": `%2F` stays encoded, so the target is built from the pattern's literal parts that follow the param. | `platform/plugins/loader.ts:354`, `plugin-manager/server/uploads.ts:74`, `apps/api/src/sandbox/host.ts:347` | read; not run end to end |
| 3 | **Sign-in links stored in the email log.** When a send fails and is retried, the full message, including password-reset and visitor sign-in links, is stored in `email_log.message` until it is sent. | `email/server/email.ts:155-165`; senders `password-links.ts:79,100,154`, `visitors.ts:186` | read |
| 4 | **`settings.read` exposes more than settings.** Custom roles may hold `settings.read` (only `settings.update` is admin-only), and that permission also gates visitors, payments, the email log and frontend webhooks. | `users/shared/roles.ts` | read |
| 5 | **shade-site's browser tests cannot start.** `site/e2e/playwright.config.ts:1` imports `siteE2eConfig`, which "Browser tests on three servers at once" (42170fe) removed from `e2e/plugin-config.ts`. Docs still name it (`CLAUDE.md`, `e2e/site.config.ts:7`, shade-site `README.md:28`, shade-docs architecture and roadmap). | shade-site, `e2e/plugin-config.ts` | read |
| 6 | **The site build loads all of SHADE's `.env`.** `astro.config.mjs` fills `process.env` from `../shade/.env`, so `APP_SECRET`, `DATABASE_URL` and S3 keys are present while plugin site code fetched from the CMS runs at build. `.env.example:63-66` encourages it. | shade-site `astro.config.mjs:13` | read |
| 7 | **The admin's CSP still allows framing any HTTPS page.** `frame-src` includes `https:`. The comment's reason (the address changes without a restart) is gone, because the Preview address is now read per request. `csp.test.ts:33` locks the wildcard in. | `apps/api/src/http/csp.ts:54` | read |
| 8 | **Schedules and releases publish the latest version, not the one chosen.** `publishEntry` gets no version, so edits saved after scheduling go live with it. | `publishing/server/schedules.ts:206` | read |
| 9 | **Deploy webhooks can be steered by DNS rebinding.** The host is resolved and checked, then `fetch` resolves it again. | `platform/webhooks.ts:57-64` | read |
| 10 | **`shade-plugin keys --out` overwrites an existing private key.** No `flag: 'wx'`, unlike `env-file`. | `plugin-sdk/tools/cli.ts:60` | read |
| 11 | **`updateCalendar` checks no permission.** The service starts with parsing, not `can()`; it relies on its callers. | `scheduling/server/scheduling.ts:69` | read |
| 12 | **Plugin loads are not all-or-nothing.** Repeats inside one plugin (block types, data sources, retention kinds, personal-data keys, jobs) and `db.collectionTables` keys outside its namespace are not validated. The registry throws during `register` and leaves partial state. `setUploadedPlugins` has the same problem: routes are swapped before the slots run, and `isPluginOn` treats unknown names as on. | `platform/plugins/loader.ts:79-88, 207, 303-318`, `switch.ts:302` | reported |
| 13 | **Worker ports trust `x-shade-actor` from anyone on localhost.** No shared secret between the API and the worker. | `apps/api/src/sandbox/host.ts:111-123` | reported (hardening) |
| 14 | **Re-consent ignores new routes and hooks.** `asksForMore` compares capabilities, hosts, blocks and admin pages only. | `plugin-manager/server/uploads.ts:252` | reported |
| 15 | **Preview links need only `site.read`.** | publishing | reported |
| 16 | **Visitor accounts.** A password reset doesn't revoke sessions. Sign-in is limited per IP only. The account password routes have no rate limit. Visitor accounts can be switched off while plugins depend on them. | visitors, users | reported |
| 17 | **The e2e and `create-admin` bundles read the developer's `.env`.** The e2e servers run `dist/server.mjs` without `NODE_ENV`, and `dist/console/create-admin.mjs` resolves `.env` to `apps/.env`. | `apps/api/src/env-file.ts:60`, `e2e/server.ts:96` | reported |
| 18 | **Lower-risk items.** Idempotency keys aren't tied to the caller. Signed downgrades are accepted. The bridge ignores on/off. Frontend webhook URLs are shown unmasked. `safeHref` accepts `/\host`. SvelteKit decodes paths twice. Personal blocks fall back to the admin URL without `SHADE_VISITOR_URL`. Concurrent payment webhooks. Email retry inside a transaction. | various | reported |

## 1. Layers and dependencies
- **The map matches 0004**: six layers, `exports` and `plugin-sdk` as assemblers, platform open. 0 cycles.
- **Layer lines (76):** 34 are fields → entries. Field types (`FieldDescriptor`, values) live in `entries/shared`
  but every field folder needs them. Moving `entries/shared/fields.ts` and `values.ts` to a lower part (`fields/` or a
  `content-model` part) removes most of them in one step.
- **Door lines (297):** about 90 only need an export added to a front door, or an import path changed to one that
  already exists:
  - `recordAudit` in `audit/server/index.ts`;
  - `./types` in `blocks/index.ts`;
  - `users` from `users/server`;
  - a `redirects/shared/index.ts`.
  plugin-manager alone has 34; about 23 are quick, and 11 need a decision. Those 11 are `turn-off.ts`, which uses entries' internals, and `deliverMissedPaymentStatuses`, which would be better as a "plugin switched on" event that payments listens to.
- **13 of 27 parts still have no front door**, plugin-manager among them.
- **Blind spots the test can't see:**
  - Nuxt auto-imports, which make admin components global;
  - imports that leave `shade/`: `plugin-sdk/site.ts` reaches into `packages/astro`, which closes a real core ↔ @shadestack/astro cycle;
  - `plugin-sdk/tools`, which counts as an assembler;
  - `e2e/`, which imports `shade/features/redirects/server/paths` directly;
  - `shade/package.json`, whose `./mcp`, `./collections`, `./db` and `./fields` entries point past `exports/`.

## 2. Content and publishing
- **Bugs:** 1, 8 and 15 above. Also:
  - duplicate published slugs and templates are possible;
  - addresses can collide: a language prefix vs a slug, and `itemPath`;
  - template pages are served publicly;
  - a translated slug can 404;
  - `updatePageMeta` is not atomic;
  - `populate` ignores the locale and unavailable blocks;
  - the settings parse fallback drops all values when one is invalid.
- **Robustness:**
  - event listeners that throw after the commit;
  - `followPublicPaths` recomputes everything on each change;
  - the debounce is in memory, so it is per process.
- **Leftovers:**
  - the pages facade and page hooks;
  - `'pages'` special cases;
  - hard-coded site routes;
  - two places for frontend and site configuration.

## 3. Services and people
- **Bugs:** 3, 4, 11 and 16 above.
- **Privacy and retention:** gaps remain around the email log and visitor data. Email retries happen inside a transaction. Idempotency keys are global.
- **Leftovers:**
  - analytics named in registry comments, `define.ts:95` and `time.ts:2`;
  - `ServiceContext.mollieApiUrl` in the kernel;
  - the vault's name.
- **Front doors:** about 66 quick door entries across audit, users, settings, email and services.

## 4. Platform and plugin slots
- **Bugs:** 2, 9, 10, 12, 13 and 14 above.
- **Slots still differ:**
  - Only blocks, data sources and MCP have `conflicts`.
  - Only consent and settings check repeats.
  - `payments` has no `validate`.
  - Retention and privacy check twice.
  - `onCoreEvent` has no reset, so listeners can't be isolated in tests and a re-evaluated module adds its listener twice.
- **The plugin SDK gives away more than it should:**
  - `server.ts` exports `tables`, every core table including users and tokens;
  - `getPluginSettings(ctx, anyName)` reads another plugin's secrets;
  - `testing.ts` exports mutable kernel state and about 30 services;
  - `test-database.ts` and `site.ts` import files from outside the package.
- **Package build:** it reads `site/` and `shared/` as UTF-8, so binary assets would be corrupted without an error (suspected).
- **Words:**
  - "built-in" (including a user-facing error in `uploads.ts:217`, and `builtinCollections` locked into the SDK test);
  - `catalog` meaning both the catalog area and "plugins loaded at start";
  - nonexistent package names in comments (`@shadestack/schema`, `@shadestack/core`, `@shadestack/config/collections`);
  - the MCP option `exposure: 'admin-only'`, which nothing enforces.

## 5. Apps, packages and the repositories around them
- **Bugs:** 5, 6, 7 and 17 above. CI's Postgres also lacks `max_locks_per_transaction=256`, but CI is off.
- **Nothing checks the other repositories.**
  - Only shade has a workflow. shade-site and the plugins have no lockfiles and use `workspace:*`, so they build only inside the workspace (accepted until 0020).
  - The workspace's `typecheck` and `test` skip `site/`.
  - The plugins' `.vue` files are never type-checked, and the plugins have no lint.
- **Duplication:**
  - Block markup is written twice and has drifted (Astro `Hero.astro` vs `client/src/html.ts`), with no test comparing the two.
  - `shadeFromEnv` and `findPage` are copied into next, nuxt and sveltekit, and `inlineScriptHashes` into the API and astro.
- **API shapes are still mixed:**
  - PATCH vs PUT for updates;
  - three ways to remove a plugin;
  - `/for` query routes;
  - settings and blocks served twice (`/api/…` and `/api/v1/content/…`).
- **The admin sidebar is hard-coded:** 18 core links and 2 badges. Features don't declare their entries the way plugins do.
- **Images:**
  - the site's runner image copies and installs the whole workspace;
  - base images aren't pinned to a digest;
  - `.dockerignore` misses `e2e/.auth`.
- **Stale text:**
  - `shade/CLAUDE.md` ("fully static Astro site", "the website becomes an official plugin (0001)", `site/` parts, `siteE2eConfig`, "CI runs it");
  - shade-docs lists an `@shadestack/core/blocks` export that is gone, and has two `e2e` rows;
  - comments in `plugin-catalog.ts:36`, `shade-features.ts:15` and `layouts/default.vue`;
  - `astro` is still a dependency of core, and an eslint rule still targets `shade/features/*/site/**`.
- **Local only:** untracked `shade/apps/site/` and an empty `apps/admin/server/`. The standalone `../shade-plugin-*` checkouts are one commit behind the workspace.

## Test gaps that matter
- Public listing with a filter or sort on a hidden field (bug 1).
- Route params of `..` or `%2E%2E` through the sandbox (bug 2).
- An email log row after a failed link email (bug 3).
- A custom role with `settings.read` against the visitors, payments and email-log routes (bug 4).
- shade-site typecheck and e2e from the workspace (bug 5).
- A schedule after a later edit (bug 8).
- `postWebhook` against rebinding (bug 9).
- A plugin load that throws in `register`, and `setUploadedPlugins` when a slot throws (bug 12).
- Re-consent with only new routes or hooks (bug 14).
- The CSP test should guard against `https:` in `frame-src`, not assert it (bug 7).
- Astro blocks vs `html.ts` markup.

## Proposed order
1. **Security fixes, each with its test:** bugs 1, 2, 3, 4, 6, 7 and 10. These are small and local.
2. **Unbreak and guard the site:**
   - restore `siteE2eConfig` (bug 5);
   - add `site/` to the workspace's typecheck and test, and plugin `.vue` type-checking;
   - fix `shade/CLAUDE.md` and the docs that name removed things.
3. **Publishing correctness:** bug 8 (pin the version), then slug, template and address collisions, and `updatePageMeta`.
4. **Plugin loading all-or-nothing:**
   - bug 12: validate repeats and `collectionTables` in `validate`, and swap state only after everything succeeds;
   - `isPluginOn` refuses unknown names;
   - bugs 13 and 14.
5. **Front-door pass:** add the missing exports (about 90 door lines), then move field types out of entries (34 layer lines). `pnpm architecture:baseline` after each.
6. **Trim the plugin SDK:**
   - no `tables`, no cross-plugin `getPluginSettings`, a smaller `testing.ts`;
   - this changes the SDK promise, so it needs a decision record.
7. **Words and leftovers:** built-in, catalog, own site, package names, `mollieApiUrl`, the analytics mentions.
8. **Later, with 0020:** CI for the other repositories, lockfiles, a slim site image, pinned base images, and a shared helper in `@shadestack/client` for the framework packages.

## Keeping it untangled
What the first review proposed is in place and working: the architecture test, front doors and slots. Two additions
would have caught today's findings:
- **Check the edges of the graph too:** imports that leave `shade/` (`plugin-sdk` → `packages/`), `e2e/` → core
  internals, and `package.json` exports that bypass `exports/`.
- **The workspace checks everything it contains:** site typecheck and e2e, plugin admin typecheck, so a shade
  change that breaks a sibling fails before merge rather than silently.
