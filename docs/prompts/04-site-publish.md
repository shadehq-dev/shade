# Phase 04: Astro site and publishing

Read CLAUDE.md and docs/ first. Scaffolding mode. After implementing this phase, the CMS is usable on a real site.

## Schema
- Public API types: `PublicPage`, `PublicPageSummary`, `PublicMedia` (with absolute URLs), `PublicSiteData` (settings, theme, navigation, footer)

## SDK (implement — it's a thin fetch client)
- `createShadeClient({ baseUrl, token })` with site(), pages(), page(slug), media(ids), preview(token), and a `ShadeApiError` class

## Blocks
- `themeToCssVariables(theme)` stub with JSDoc defining every variable name (--color-*, --font-*, --text-xs..5xl, --space-*, --radius, --container) and `themeToCss()` (implement — serializes the map)
- One Astro component per block, typed with the block's props, markup as TODO placeholders
- `BlockRenderer.astro` (implement — recursive, maps type to component, `data-block-id` only in preview mode, unknown blocks hidden in production)
- `Image.astro` component shell: typed props, TODO for picture/srcset/focal point

## Site (apps/site)
- `[...slug].astro` with getStaticPaths from the SDK, Base layout with SEO tags and theme CSS, 404 page, sitemap.xml and robots.txt endpoints
- `preview.astro` with `prerender = false`, reading a signed token
- Header and Footer component shells using navigation and footer globals

## CMS
- Public routes under /api/public (site, pages, by-slug, media), guarded by a read-scope token
- Preview token route (sign/verify stubs with JSDoc: HMAC with the app secret, 10-minute expiry, contains pageId + versionId)
- `createDeployTrigger()` stub with JSDoc: debounce 30 seconds, one webhook call per burst, log to the deploys table
- Deploy status display shell in the admin

## Deployment
- Dockerfiles for cms and site, docs/deployment.md describing a Coolify setup step by step

## Done when
- Typechecks, `astro check` passes; `docs/todo/04-site-publish.md` exists
