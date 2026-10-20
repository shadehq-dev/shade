# Architecture review — October 2026

*Decision numbers in this document were changed on 20 October 2026 to the records that now hold those decisions;
the table under "Earlier records" in [the decisions index](decisions/index.md) maps each old number to its new record.*

A read-through of all of SHADE after roadmap 15.5 (plugins installed, catalog gone), before 15.6 decides what
the website is. Four areas were reviewed separately (platform and extensions; content and publishing; services and
people; apps and packages) and an import graph of `shade/` was computed. Line references are as of `main` at
`021bd90`. Nothing was changed.

## In short
SHADE works, and its tests are green, but it grew feature by feature and it shows in five places:

1. **The layers point the wrong way.** `platform/` (meant to be the base) imports 21 features; entries, publishing,
   pages, redirects, blocks, fields and data import each other in cycles.
2. **Pages are a special case everywhere**: their own service, permissions, routes, read model, hooks and admin,
   named in about 30 places outside the pages feature. One hole follows from it (below).
3. **Every service has its own shape**: settings, on/off, permissions, privacy and retention are done differently
   for email, payments, visitors, analytics, scheduling, consent and forms.
4. **Nine ways to say "this is on"**, in three stores with three refresh paths.
5. **Plugin slots are uneven**: five prefixing styles, three behaviours on duplicates, partial reset, a denylist for
   sandboxed plugins, three ways to put a plugin page in the admin.

None of this needs a rewrite. It needs a few shared shapes, applied one area at a time, *before* the website moves
anywhere, so that 15.6 moves a clean thing instead of carrying the quirks into a new repository.

## Bugs and holes found (fix first)

**All nine fixed** (October 2026, cleanup step 2), each with a test. Bug 1 also moved the editor's language save to
`PUT /api/pages/:id/language`. For bug 8, `calendar_bookings` turned out to hold no personal data (a calendar, times,
and a source and reference into the plugin's own records), so privacy needs no source for it. Fixing bug 5 without
importing the loader also took email out of the large cycle (14 files → 11).
| # | What | Where | Checked |
| --- | --- | --- | --- |
| 1 | `PUT /api/collections/pages/:id` and its publish route skip the pages service: reserved slugs, one template per collection, rename redirects and page hooks. `pages` has no `access`, so editors get every `collections.pages.*` verb. | `entries/shared/builtin/pages.ts`, `entries/server/collections.ts:60`, `platform/permissions.ts:159` | read |
| 2 | Personal blocks fetch the visitor session server-side from `SHADE_API_URL/api/visitor/auth/get-session`; in the split deployment that URL is the admin role, which does not serve visitor routes, so visitors always look signed out. Tests use role `all`. | `shade/blocks/astro/PersonalBlock.astro:30`, deployment guide | read; to confirm on a split setup |
| 3 | A plugin can register a publish check on a core collection (`publishChecks` is not validated), and sandboxed plugins are filtered by a denylist that misses `publishChecks`, `payments`, `retention`, `personalData`, `consent`, `contentSecurity`, `guards`. | `platform/plugins/loader.ts` | read |
| 4 | Reserved plugin names miss `visitors`, `scheduling`, `consent`, `privacy`, `retention`, `data`, `ai`, `navigation`, `footer`, `posts`; `pluginOf` matches collections by `startsWith(name-)`, so `shop` and `shop-extra` collide. | `platform/plugins/loader.ts:161`, `switch.ts` | read |
| 5 | The payments key can be removed while a payments plugin is on (0010 says a needed service can't be switched off; only email enforces it). | `payments.ts`, `email.ts:52` | read |
| 6 | `getPluginSettings` and uploaded settings call `vault.open` without a catch: after an `APP_SECRET` change they throw, where service secrets degrade. | `plugin-manager/server/plugins.ts`, `uploads.ts` | read |
| 7 | A removed package keeps its `plugins` row, so it can show as enabled. | `packages.ts` | read |
| 8 | Privacy misses editor `users`, `audit_log`, `calendar_bookings`; retention never purges expired `auth_sessions` / `visitor_sessions`. | `privacy/server/privacy.ts`, `retention/server/retention.ts` | read |
| 9 | `email` source `'test'` switches retrying off: a plugin passing it changes behaviour. | `email.ts:177` | read |

## 1. Layers and dependencies
Import graph of `shade/` (relative imports, tests excluded):
- `platform` → ai, analytics, audit, blocks, consent, data, email, entries, forms, media, pages, payments,
  plugin-manager, privacy, publishing, redirects, retention, scheduling, services, settings, users, visitors.
  Through `db/tables.ts` (re-exports every feature's tables), `plugins/define.ts` (types from 10 features),
  `plugins/loader.ts` (registers into 9 features), `hooks.ts` (page types), `context.ts` (`mollieApiUrl`).
- Cycles: entries ↔ publishing, entries ↔ blocks, entries ↔ fields, data ↔ blocks, publishing ↔ pages, and
  `loader → ai/mcp/tools → pages → redirects/paths → publishing/public → loader`.
- `publishing` imports 15 parts, from ai and analytics to visitors.

**Target:** platform imports nothing from features. Features register into platform registries (the plugin loader
already does this for plugins); `db/tables.ts` moves out of platform (an `exports`-level aggregate); manifest types
that name features move to the SDK side. Entries emits events (published, unpublished, deleted); publishing,
redirects, public paths and deploys subscribe instead of being called.

## 2. Content and publishing
**Pages differ from every other collection** in: their facade service (`pages/server/pages.ts`), actions `pages.*`
next to `collections.pages.*`, routes `/api/pages/*`, a separate read model (`publishing/server/public.ts`, using
`tables.pages` directly), page hooks (`onPage*`, `onPublish`) next to entry hooks, rename redirects
(`followRename`) next to `followPublicPaths`, and the admin routing by `slug === 'pages'` although the collection
already declares `admin.editor: 'visual'`. Every collection depends on pages through the link field's foreign key
to `pages.id`.

Also: three implementations of page paths (`items.ts`, `public.ts`, `redirects.pagePath`); dead code in
`pages.ts` (`listPublishedSlugs`, `getPublishedPage`); schedules encode a page as `{type:'page'}` where releases and
reviews use `collection:'pages'`; item templates are flags on pages that every reader filters out; the theme lives
in three places (`settings/shared/theme.ts`, `blocks/theme.ts`, `settings/server/settings.ts`); `RESERVED_SLUGS`
and redirects hard-code the Astro site's routes in core; `AiChange` schemas live in `pages/shared`.

**Target:** pages are a normal collection with `editor: 'visual'` (the admin picks the editor from it), permissions
`collections.pages.*` with `access`, their rules as registered save and publish checks. One path registry: a
collection says how its entries get addresses (pages by slug, items through a template); the public read model,
redirects, analytics and data sources all read it. Links store `{collection, id}` without a foreign key. Releases,
reviews, schedules, AI changes and media usage become generic (`editorUrl(collection, id)`).

## 3. Services
| Service | Settings | On/off | Configured | Privacy / retention |
| --- | --- | --- | --- | --- |
| email | `service_settings` | — (configured = on) | `isEmailConfigured` | hard-coded in core |
| payments | `service_settings` | — | `isPaymentsConfigured` | hard-coded retention, no privacy |
| visitor accounts | `service_settings` | `enabled` | needs email | hard-coded |
| analytics | `service_settings` | `enabled` | — | hard-coded |
| retention | `service_settings` | always | — | — |
| scheduling | per-plugin `calendars` | — | — | none |
| consent | plugin manifests | implicit | — | — |
| forms, privacy, audit, ai | — | always | — | forms hard-coded |

Plugins can only declare `services: ['email' | 'payments']`; every service invents its settings view
(`EmailSettingsView`, `PaymentSettingsView`, …); all use `settings.read/update` permissions (the admin gates some on
`settings.update`, the API reads with `settings.read`); retention and privacy delete other features' tables directly;
date helpers live in `scheduling` but are used by five features; the `services` feature is only the
`service_settings` table; the one vault is named `'shade:plugin-settings'` and seals service secrets, hashes login
IPs and hashes analytics visitors; editors and visitors run two Better Auth stacks with two password-reset
implementations and duplicated mail wording.

**Target — one `ServiceDefinition`:** name, settings schema, secret keys, `status(db) → {enabled, configured,
issues}`, `dependsOn`, its own actions (`email.manage`, …), admin card or page, its retention targets and personal
data sources (registered by the service, like plugins do), jobs, typed email sources. Then: plugins may require any
service, one generic guard refuses to switch off a needed service, one `GET/PUT /api/services/:name`, one "off"
middleware for visitor routes, date helpers in platform.

## 4. Is it on?
Nine mechanisms: `isPluginOn`, `isAvailable` (by id, includes the own-site switch), `SiteSettings.ownSite`, the
`plugins.enabled` row with `needsSetup`/`requires`, the uploaded `stoppedReason`, upload permission, package
active/restart-pending, service `enabled`/configured flags, and roles/token scopes. Three stores (in-memory switch
polled every 5 s, the site settings row, a database read per call). In the admin, uploaded plugins are not in
`known`, so their actions count as on; package actions count as on until the packages are read.

**Target:** three concepts, one each: *installed and switched on* (plugins, one switch for every kind), *service
ready* (from its definition), *allowed* (`can`). The own-site switch goes with 15.6.

## 5. Plugin slots
Prefixes: author writes `name.` (actions, blocks, data sources), loader adds `name.` (jobs, retention, personal
data), read-time `name.` (consent), `snake_` (tables, MCP tools), `name-` (collections), none (publish checks,
collection tables, payments). Duplicates: throw (blocks, actions, data sources, collections) or overwrite silently
(retention, personal data, payments, collection tables). Reset helpers exist for four registries only. The
"all-or-nothing" load can still fail halfway (retention, personal data validate late). Collections are registered
by the API's bootstrap, not the loader. Admin pages reach the admin three ways (dev build, runtime packages,
uploaded JSON pages). Leftover "catalog / built-in" names after the catalog went (`catalogPlugins`,
`/api/plugin-catalog`, `builtInHooks`, `replaces: 'built-in'`).

**Target:** one registration path per slot, validated up front (namespace rule: everything a plugin registers is
`<name>.…` or `<name>-…`, checked once), duplicates always refused, every registry resettable, an allowlist for
sandboxed plugins, collections registered by the loader, one runtime path for admin pages.

## 6. API and configuration
- Prefixes: `/api` (admin, unversioned), `/api/v1/public` + legacy `/api/public` (read token; "public" means
  published content, but it is served by the *admin* role), `/api/v1/data`, `/api/mcp`, `/api/v1/visitor` + legacy
  `/api/visitor` — but visitor sign-in exists only on the legacy prefix, and the site mixes both.
- Plugin areas under three names: `/api/plugin-catalog`, `/api/plugin-packages`, `/api/plugins`. Plugin token routes
  are fixed to read scope, so a plugin can never offer a writable token route.
- Mixed REST shapes (PATCH vs PUT, verb sub-resources, `/by-slug` and `/for` query routes); the same data served
  twice (`/api/blocks` and `/api/v1/public/blocks`, `/api/settings/public` and `/api/v1/public/site`).
- `config.ts` claims to be the only reader of the environment; `create-admin` and the sandbox read it directly. The
  site's address lives in three places (`SITE_URL` on the API, `SITE_URL` at build, `settings.siteUrl`); one URL has
  two names (`PUBLIC_URL` / `SHADE_API_URL`), the visitor URL two (`SHADE_VISITOR_URL` / `VISITOR_API_URL`, with
  different defaults); `MOLLIE_API_URL` and the deploy timings are commerce/website config in core; the runner's and
  Caddy's variables are not documented.

**Target:** complete `/api/v1/visitor` (auth included) and drop the legacy prefixes; rename "public" to what it is
(`/api/v1/content`); plugin areas under `/api/plugins/{catalog,packages,uploads}` and plugins' own routes under
their name; the site's address in one place (a frontend row); config read in one place.

## 7. Admin and rendering
- The sidebar hard-codes about twenty links and two badges; features do not declare their own entries (plugins do).
  The dashboard is pages-specific. Stale bits: empty `apps/admin/server/`, the ship icon, old comments.
- Blocks are rendered twice: Astro components for all 17 blocks in core (`shade/blocks/astro`), and HTML strings for
  11 of them in `@shadestack/client` (`html.ts`) used by Next, SvelteKit and Nuxt. Markup and CSS can drift.
  `shadeFromEnv` is duplicated in next and nuxt.

**Target:** features declare their sidebar entries and badges like plugins; one source of block markup per framework
family, with shared tests on the HTML.

## What this means for 15.6
Most of 15.6 turns out to be *this* cleanup: the website is hard to move because pages, publishing and paths are
special cases. With pages, blocks, layout, theme, redirects, preview and forms staying in the CMS (Dimitri, October
2026), and analytics becoming its own plugin, what leaves core is SHADE's own Astro site: `apps/site`, its runner
and image, the Astro block components and the features' `site/` parts. In core, that site becomes one frontend
among others (0017): webhook, preview address and build reports per frontend, and the own-site switch goes.

## Proposed order
1. **Bugs** 1–9 above, each with a test.
2. **Layers**: platform stops importing features; entries emits events instead of calling publishing and redirects.
3. **Content model**: pages as a normal collection, one path registry, links without the pages foreign key, generic
   releases/reviews/schedules/AI changes.
4. **Services**: `ServiceDefinition`; services register their own retention and privacy parts.
5. **Plugins and switches**: one namespace rule, uniform registries, allowlist, three on/off concepts, names after
   the catalog.
6. **API and config**: complete v1, drop legacy prefixes, one site address.
7. **15.6**: the Astro site to its own repository as a frontend; analytics as its own plugin (its own plan).

Each step is a paired PR with tests, like 15.1–15.5. Steps 2–6 change no behaviour clients see, apart from the API
renames in step 6 (no client runs SHADE yet).

## Keeping it untangled
A closer measurement of `shade/` (380 files, 1423 relative imports, tests excluded):
- **871 imports cross from one part to another; 393 of 425 that do not go to `platform` reach into another part's
  internal files** (108 distinct files). Only 1 of 22 features has a front door (`index.ts`). That is why anything
  can depend on anything.
- **One runtime import cycle of 14 files across 12 parts** (ai, blocks, consent, data, email, entries, layout, pages,
  platform, publishing, redirects, visitors). It comes down to five kinds of call that point the wrong way:
  1. `platform/plugins/loader` imports the AI tool list and the data source registry (`ai/server/mcp/tools`,
     `data/server/sources`);
  2. `entries/server/collections` calls publishing (`publicPagePaths`, `getPublicMedia`, `publicLanguage`),
     redirects (`followPublicPaths`) and data (`dataBlockIssues`);
  3. `redirects` asks publishing for every public page (`listPublicPages`);
  4. `blocks/service` asks visitors whether accounts are on;
  5. `consent` and `email` ask the loader for the plugin list.
  Each becomes a registry in platform or an event from entries; with those five cut, the cycle is gone. (The other
  cycles are the Astro block renderer rendering nested blocks, which is intended, and two pairs of two files.)

**How to keep it that way** (no new dependencies needed):
1. **Front doors.** Every part gets `shared/index.ts` (browser-safe) and `server/index.ts` (its server API). Other
   parts import only those; internals stay internal. ESLint's `no-restricted-imports`, already used for the folder
   rules, forbids deep imports.
2. **One layer map, tested.** The target layers live in one file (`architecture.ts`: each part, its layer, and what
   it may use). An architecture test in vitest reads every import with the TypeScript compiler (`ts.preProcessFile`,
   already a dependency) and fails on an import the map does not allow, on any runtime cycle except the allowlisted
   renderer recursion, and on anything `platform` imports from a feature.
3. **A ratchet.** Today's violations go into a baseline file. The test fails on a new violation, and also when a
   baselined one is fixed but still listed, so the baseline can only shrink. Each cleanup PR removes its lines.
4. **Inversion patterns, used the same way everywhere.** Registries in platform (MCP tools, data sources, paths,
   privacy, retention, block availability), events from entries (published, unpublished, deleted) that publishing,
   redirects and frontends subscribe to, and ports on the service context (as `deploy`, `storage` and `mail` already
   are).
5. **Later, physical walls.** Once the code obeys the map, the layers can become workspace packages
   (`@shadestack/platform`, …), so `package.json` makes a wrong import impossible rather than just a failed test.
6. **The rule in writing**: a decision record (layers and front doors) and a line in CLAUDE.md, so every change,
   human or AI, is held to it.

Tools compared: dependency-cruiser (a full graph checker with known-violation baselines), eslint-plugin-boundaries,
Sheriff and Nx's module boundaries all do steps 1–3 with configuration instead of a test. They would be new
dependencies; the custom test covers the same ground in about 150 lines, and one of them can replace it later if
the rules outgrow it. `eslint-plugin-import-x`, already installed through Nuxt's ESLint config, has a `no-cycle`
rule that could catch cycles in the editor too.
