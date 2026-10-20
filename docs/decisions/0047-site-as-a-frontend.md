# 0047 — SHADE's own site as a frontend, analytics as a plugin

**Status: Replaced in part by [0059](0059-website-editing-is-an-official-plugin.md) (points 1 and 2), amended by [0053](0053-plugin-routes-for-signed-in-visitors.md)** (October 2026). Rewritten after the architecture review of October 2026
(`docs/architecture-review-2026-10.md`, *What this means for 15.6*) and step 8 of its cleanup; the first draft,
"the website as an official plugin", is in this file's history. Works out [0043](0043-headless-core-hosted.md)
point 3 (roadmap 15.6) and replaces the *own website* switch of [0042](0042-no-own-site-and-framework-packages.md)
point 1.

**Amended by** [0053](0053-plugin-routes-for-signed-in-visitors.md) (the plugins' visitor routes are in the OpenAPI document).

**Replaced in part by** [0059](0059-website-editing-is-an-official-plugin.md) (points 1 and 2): website editing (pages, layout, theme, redirects, deploys, the Preview address) is the official plugin `website`, installed for clients with a site; forms, preview tokens and SHADE's site as a frontend stay as this record has them.

Will change with platform plan step 7 (decision 0059): website editing becomes an official plugin, replacing points 1–2.

## Context
0043 moved "the website" out of core. The first draft of this decision made one `website` plugin of pages, the
visual editor, layout, theme, redirects, preview, forms, analytics, the blocks and the Astro site, and found that
the website threads through core: pages as special cases, links with a foreign key to pages, entries calling
publishing, a plugin SDK without most of what such a plugin needs.

Dimitri chose (October 2026) to keep pages, blocks, layout, theme, redirects, preview and forms in the CMS: a
headless client edits pages and posts forms too, from any framework (0041, 0042). The cleanup's steps 2–7 then
removed the special cases: pages are a normal collection, links have no foreign key, entries send events, there is
one registry of public addresses, one place for the site's address (0049). What is left to leave core:

- **SHADE's own Astro site** (`apps/site`, its runner and image), which is one frontend of the CMS like a Next or
  SvelteKit site, and the Astro components it renders with (`shade/blocks/astro`, the features' `site/` parts).
- **Analytics** (page views for SHADE's site and registered other sites), which not every client wants and which no
  other part of core needs.
- **The own-site switch** (0042), which hid theme, redirects, navigation, footer, the editor preview and the site's
  deploys on an instance without SHADE's site. Theme, layout and redirects serve every frontend; what was really
  switched off is the preview and the deploys, and those depend on whether a site answers, not on a switch.

## Decision
1. **The CMS keeps content and everything a frontend reads**: collections and entries (pages among them), blocks
   and their definitions, layout, theme, redirects, public addresses, forms, preview tokens, visitor accounts,
   consent, the read API (`/api/v1/content`) and the visitor API (`/api/v1/visitor`).
2. **The own-site switch goes.** Theme, redirects, navigation and footer are always there. Two settings say what
   was implied:
   - the **Site URL** (0049) is the main site's address, as now;
   - a new **Preview address**: where the site's preview server answers (`<address>/preview?token=…`, the layout
     and fragment previews). Empty: the editor shows no live preview and says why. It fixes a gap too: a static
     site's own domain answers 404 for `/preview` (its Caddy sends drafts nowhere), so the preview link needs the
     preview server's address, which only the runner image shared with the site.
   - The site's deploy webhook was already optional: empty means no deploys, also without a switch.
3. **The Astro components leave core for `@shadecms/astro`**: the block components (`shade/blocks/astro`), and the
   site parts of layout, media and consent (`@shadecms/shade/site`: header, footer, image, consent banner). Core's
   package then holds no `.astro` file; the plugin SDK's site helpers re-export them from `@shadecms/astro`. The
   framework packages stay in SHADE's repository, released with it (the first draft's open point B).
4. **SHADE's Astro site moves to its own repository, `shade-site`**, with its history (`git subtree split` of
   `apps/site`): the site, its runner, its Dockerfile targets and Caddy configurations, and its browser tests. It
   depends on `@shadecms/astro` and `@shadecms/shade`'s client entries (`sdk`, `schema`, `blocks`) only. In the
   workspace it is the `site` submodule; `pnpm dev` there starts it next to SHADE. Until SHADE's packages are
   published (0046), the site and its images build in the workspace, SHADE's packages next to it.
   - SHADE's `@shadecms/e2e` exports a *test CMS* (a seeded database and the built API, started on a port), which
     `shade-site`'s browser tests and the plugins' site tests use; they build the site from the workspace's
     `@shadecms/site`.
   - SHADE's own `pnpm dev` and tests no longer start a site; its admin browser tests never needed one (as built:
     the site's tests, the visual editor's live preview among them, moved to `shade-site`).
5. **Analytics becomes the official plugin `analytics`**, in its own repository (`shade-plugin-analytics`), with its
   history, like appointments and commerce (15.4, 15.5). See *The analytics plan* below.
6. **Core never knows either**: `shade-site` is a frontend (core names no frontend), `analytics` a plugin
   (`scripts/plugin-names.mjs` checks the name, and it leaves `RESERVED_NAMES`).

## The analytics plan
What moves (`shade/features/analytics`, about 850 lines, and its API routes, admin screen and site script):

- **Its tables** (`analytics_sites`, `analytics_daily`, `analytics_seen`, `analytics_referrers`) move to the
  plugin's own migrations, created by its `0000`. Core's migration drops them, and the `analytics` row of
  `service_settings`. Counts kept so far are lost; no client runs SHADE yet (0043).
- **Its on/off** becomes the plugin's switch (installed and on), replacing the service registry entry and its
  settings row. Switching it on or off rebuilds the site, as switching any plugin with visitor routes does.
- **Its routes keep their visitor URLs**: the plugin's public routes are mounted at `/api/v1/visitor/analytics/…`,
  so `hit` and `script.js` (for other sites) answer where they did. The editors' routes move to
  `/api/plugins/analytics/…`, the screen to `/plugins/analytics`, its sidebar entry to the plugins' group.
- **Its retention kinds** (`analytics-visitors`, fixed at one day; `analytics`, 730 days by default) become the
  plugin's `retention` slot entries (`analytics.visitors`, `analytics.counts`) with their texts in the plugin.
- **Its permissions**: reading needs `site.read` and managing `settings.update`, as now (core actions, so no
  role changes).
- **Its texts** (en, nl) move with the admin screen; the retention labels with them.
- **Its tests**: the service tests (Postgres), the hit route, the admin screen and the site's beacon move to the
  plugin's unit, e2e and site tests, run from the workspace like appointments'.

What core gains, small and generic, first (each a promise of the plugin SDK, 0044):
- **A head part for plugins' site parts**: a plugin's `site/index.ts` may export `head`, an Astro component
  rendered in every page's `<head>` while the plugin is on (the read API's site data lists the plugins that are on).
  Analytics renders its beacon there; the Content-Security-Policy hashes it like any inline script.
- **Cross-origin public routes**: a public route may say `crossOrigin: true` to be loadable from other sites
  (`Cross-Origin-Resource-Policy: cross-origin`), replacing the API's hard-coded rule for `script.js`.
- **Plugins' visitor routes in the OpenAPI document** stay out for now; the plugin documents its two routes.

## Order of work (each a paired PR, green before the next)
1. This decision and the roadmap.
2. **The own-site switch goes; the Preview address.** Settings, the editor's preview, deploys, the switch's
   tests and docs.
3. **Core's slots for analytics**: the plugins' head part, cross-origin public routes; `analytics` no longer
   reserved.
4. **Analytics out**: the plugin repository with its history, core's drop migration, the workspace submodule;
   core's tests and docs without analytics, the plugin's with it.
5. **The Astro components to `@shadecms/astro`.**
6. **The site out**: `shade-site` with its history and tests, the test CMS in `@shadecms/e2e`, the workspace's
   `site` submodule and `pnpm dev`; SHADE's root scripts, lint rules and docs without `apps/site`.

## Consequences
- Core becomes what 0043 described: a headless CMS with the editor, previewing any frontend that serves the
  preview pages, and plugins for the rest.
- An instance with SHADE's site sets two addresses (the site, its preview server); one without sets none and
  loses nothing but the live preview.
- Analytics is installed like any official plugin; a client without it has no counting and no script on the site.
- SHADE's image and the site's image are released from their own repositories (0046).
- The plugin SDK grows by a head part and cross-origin routes.

## Revisit when
- A second Astro frontend wants the site's pages: `shade-site` becomes a template.
- Another plugin needs to change the site's layout beyond the head: a layout slot.
