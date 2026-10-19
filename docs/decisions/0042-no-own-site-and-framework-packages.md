# 0042 — Without an own website, and packages per framework

**Status: Replaced in part by [0047](0047-site-as-a-frontend.md) (section 1), amended by [0057](0057-the-sdks-promise-to-plugin-authors.md)**

**Replaced in part by** [0047](0047-site-as-a-frontend.md) (point 2): the own-website switch is gone; a Preview address says where the site's preview answers. Section 2, the packages per framework, stands. [0043](0043-headless-core-hosted.md) had already said the switch would go.

**Amended by** [0057](0057-the-sdks-promise-to-plugin-authors.md) (section 2: the packages get real versions and are ready to publish to RG Digital's registry, with `@shadecms/shade`; publishing waits for 0046's server).

The last two parts of [0032](0032-headless-use.md) (point 6, and *Packages per framework*), which Dimitri chose to
build in October 2026, together with a Nuxt package. Dimitri approved `next`, `react` and `react-dom`, and
`@sveltejs/kit` and `svelte`, as dependencies of those packages only. Nuxt and Vue are in the repository already.

## 1. Without an own website
- A site setting, **This instance has its own website**, on by default. An instance used only for data, for other
  frontends (0041) or for analytics of other sites switches it off.
- Off, what only serves SHADE's own Astro site is switched off like a plugin that is off: its actions are refused and
  its screens are hidden. That is the theme, the layout (navigation and footer) and redirects. The page editor shows no
  preview, and the site's own deploy webhook is not called.
- Everything else keeps working: pages and collections (as data for other frontends), media, forms, visitors,
  analytics, other frontends and their webhooks, plugins, the API.
- Switching it on again brings it all back; nothing is deleted.

## 2. Packages per framework
The site's connection to SHADE as a few packages, so a site in any framework uses SHADE the same way:
- **`@shadecms/client`** (framework-free): the typed read client (`createShadeClient`), the types, `expandTemplate`
  for blocks built from existing blocks, the theme as CSS, and the preview bridge's site side.
- **`@shadecms/astro`**, **`@shadecms/next`** (React), **`@shadecms/sveltekit`** (Svelte) and **`@shadecms/nuxt`**
  (Vue). Each has:
  - a **block renderer**: walks a page's block tree, fills in templates, marks blocks for the visual editor in the
    preview, and renders each block with a component;
  - **default components** for SHADE's content blocks, plain HTML styled only with the theme's CSS variables; a site
    passes its own components to replace any of them;
  - a **preview helper**: reads a draft page with a preview token, for the framework's preview route.
- Blocks that need data the Astro site resolves itself (forms, data blocks, personal blocks, search) render through
  the site's own components for now; the packages leave them to the site.
- The packages live in `packages/` in the repository. Publishing them to a registry is a later step.

## Consequences
- `SiteSettings.ownSite`; the plugin switch also knows whether the instance has its own site.
- New workspace packages under `packages/`, each with its tests (rendering blocks to HTML).
