# 0047 — The website as an official plugin

**Status: Proposed, being reworked** (October 2026). Dimitri chose to keep pages, blocks and forms in the CMS and to
make analytics its own plugin; the October 2026 architecture review (`docs/architecture-review-2026-10.md`) comes
first. This draft will be rewritten to: the Astro site moves out as a frontend; the rest stays in core. The text
below is the first draft, kept for the record. Works out
[0043](0043-headless-core-hosted.md) point 3 (roadmap 15.6) on top of [0044](0044-installed-plugins.md); replaces
the *own website* switch of [0042](0042-no-own-site-and-framework-packages.md) point 1.

## Context
0043 moves "the website" out of core: pages and the visual editor, layout, theme, redirects, preview, forms, site
analytics and the Astro site build. 15.5 showed how a plugin leaves core (appointments, commerce). The website is
different: it is not a folder but threads through core. An inventory of the code (October 2026) found:

- **Pages are a built-in collection** (`pages`, with `navigation`, `footer`, `forms` and `posts`), with their own
  actions (`pages.*`), and core code names them in about 30 places: releases, reviews, schedules and AI changes call
  the pages service; the AI tools edit pages; the admin dashboard lists pages; data tokens exclude them.
- **Every collection depends on pages**: the link field stores `<field>_page_id` with a foreign key to `pages.id`,
  and the blocks field looks for page links.
- **Entries depend on publishing and redirects**: publishing an item collection follows public paths
  (`followPublicPaths`), the collection API reads page paths (`publicPagePaths`), and `ctx.deploy.request` is called
  from entries, media, settings, releases, analytics and the plugin manager.
- **Item pages** (posts' and plugins' entries at `/nieuws/<slug>`) come from page templates (`templateFor`,
  `itemPath`); data sources, analytics, redirects and commerce (`itemPathsOf`, in the SDK) use them.
- **The block system is used outside the website**: plugins define blocks (commerce, appointments, uploaded ones),
  `GET /api/v1/public/blocks` serves them to other frameworks, and `packages/*` render them.
- **The framework packages** (`@shadecms/client`, `astro`, `next`, `sveltekit`, `nuxt`) read pages, layout, theme
  and preview from `/api/v1/public/*`: a site in any framework is a website, not only the Astro one.
- **Shared parts**: analytics serves SHADE's own site and registered other sites (0041); forms can be posted by any
  frontend; the theme feeds `theme.css` for every framework; media usage scans block trees and theme fonts; privacy
  and retention delete form submissions and analytics rows directly.
- **The plugin SDK lacks** what a website plugin needs: the entries services, redirects, the deploy trigger, preview
  tokens, the theme, the blocks registry and renderer, read-token (build) routes, a way to change core's admin
  dashboard, and owning a collection named `pages`.

## Decision (proposed)
1. **One official plugin, `website`, owns everything that only exists to publish a website**, in any framework:
   - pages and the visual editor, item-page templates, layout (navigation and footer), the theme and client CSS,
     redirects and public paths, preview and the preview bridge, the site's deploys and build reports;
   - forms and their submissions (a form only shows on a website);
   - site analytics, SHADE's own site and other registered sites alike (open point C);
   - SHADE's built-in content blocks (hero, cta, features, form, search, …), their Astro components and the theme
     CSS they use;
   - the sites: `apps/site` with its runner and Docker targets, and the framework packages in `packages/`.
2. **Core keeps what every client needs, and offers slots for the rest** (0044, point 9):
   - collections and entries, `posts` among the built-ins (headless content), media, languages, versions,
     scheduled publishing, reviews and releases, made generic over collections (no pages special cases; the
     website registers how its pages publish);
   - **the block system as a service**: `defineBlock`, the registry, validation, tree operations, the `blocks` field,
     data sources and `GET /api/v1/public/blocks`. Plugins keep defining blocks without depending on the website
     plugin ("no plugin depends on another plugin", 0043). Core ships no block definitions of its own;
   - **links without pages**: the link field stores `{ kind: 'entry', collection, id }` or a URL, with no foreign key;
     a plugin registers which collections can be linked to and how an entry's public path is found. Broken links
     are reported by the existing reference checks instead of prevented by the database;
   - **public paths as a slot**: core asks the registered provider where an entry lives (`itemPathsOf` stays in the
     SDK, empty without the website plugin);
   - **publishing events**: `ctx.deploy.request` stays as "public content changed", calling every frontend's webhook
     (0041); the website plugin adds the own site's webhook, its deploys log and build reports;
   - visitor accounts and consent categories (shared services, 0043); the banner and the account page are the
     website's site parts;
   - media usage as a slot: plugins report which media they reference (the theme's fonts, page blocks);
   - new SDK parts: entries services, redirects, preview tokens, read-token plugin routes
     (`/api/v1/public/plugins/<name>/…`), an admin dashboard slot, and the blocks renderer for plugins' sites.
3. **The own website switch goes**: without the plugin there is no website; installing it brings one. Headless is
   the default (0043).
4. **Its repository: `shade-plugin-website`**, in the workspace at `plugins/website`, with its history moved out of
   SHADE. It holds the plugin, the Astro site and its runner image, and the framework packages.
5. **Core's migration history starts again once more** (`0000_baseline`): pages, navigation, footer, forms, theme,
   redirects, public paths, deploys and analytics tables move to the plugin's migrations. No client runs SHADE yet.
6. **URLs change, once**: the website's public routes move under the plugin (`/api/v1/public/plugins/website/…`) and
   its admin screens under `/plugins/website/…`; the framework packages follow. The versioned API (0039) keeps core's
   own routes stable.

## Open points for Dimitri
- **A. The plugin's name.** `website` reads best, but *core never knows a plugin* (point 9) then flags every
  "website" in core's own texts ("website account", "the website stays up"). Options: name it `website` and let the
  rule check it only in code (strings and names, not prose and locale texts); or a distinct name (`sitebuilder`,
  `pages`). Recommendation: `website`, code-only check for this one name.
- **B. Where the framework packages live.** In the plugin's repository (they read the plugin's routes, and the rule
  forbids core to name them), or in a repository of their own, `shade-sites`. Recommendation: the plugin's
  repository, published from there.
- **C. Analytics.** In the website plugin (0043's "site analytics"; registered other sites are websites too), or an
  `analytics` plugin of its own, so a client without SHADE pages can count visits of their own site. Recommendation:
  in the website plugin now; split it off when a client asks.
- **D. Forms.** In the website plugin (0043), or core (headless frontends post forms too). Recommendation: the
  website plugin; a headless client with forms installs it and leaves pages unused.
- **E. Built-in blocks for other frameworks.** Moving the built-in block definitions to the plugin means a headless
  client without it has no content blocks at all. Recommendation: accept it (blocks are a website concern); plugins'
  blocks keep working.
- **F. History.** `git subtree split` moves one folder; the website spans about fifteen. Keeping all of it needs
  `git filter-repo` (a Python tool, a new tool on this machine). Alternative: start the repository from the current
  files and point to SHADE's history in its README. Recommendation: `git filter-repo`, if you allow installing it.

## Order of work (roadmap 15.6, each a paired PR, green before the next)
1. **Slots in core, no behaviour change**: generic releases, reviews, schedules and AI changes; links stored as
   entries without the pages foreign key; public paths and media usage as providers; publishing events; read-token
   plugin routes and the dashboard slot; the SDK additions. The website still lives in core, now through the slots.
2. **The plugin in place**: the website code gathered into a plugin folder inside SHADE's workspace, loaded through
   the slots, its tables in its own migrations, its texts, its tests; core's baseline restarted; the own website
   switch removed. Everything still green, in one repository.
3. **Out to its repository**: `shade-plugin-website` with its history, the site and packages with it; core's
   browser tests that need a website move to the plugin (pages, editor, theme, redirects, forms, analytics, deploys,
   site tests); core keeps headless tests and its fixture plugins; the rule includes the new name.
4. **Images and docs**: the site runner image built from the plugin's repository; setting up an instance, the
   frameworks page and the guide's website pages rewritten for "install the website plugin".

## Consequences
- The largest refactor yet: about half of the admin's screens and of the browser tests move. Steps 1 and 2 keep
  SHADE working in one repository, so the risky part (the slots) is tested before anything leaves.
- A fresh instance is headless: the setup guide installs the website plugin for a client with a website.
- Sites in other frameworks change their API URLs once (no client yet).
- The site's Docker image is released from the plugin's repository, next to SHADE's image (0046).
- The plugin SDK grows by the slots above; each is a promise (0044).

## Revisit when
- A client wants analytics or forms without pages: split that part into its own plugin.
- A second kind of frontend needs core's block definitions without the website plugin.
