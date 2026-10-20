# 0032 — Headless use: any framework, and without a site

**Status: Accepted, amended by [0033](0033-api-app.md), [0059](0059-website-editing-is-an-official-plugin.md)** (October 2026). Its open questions were answered and built in [0041](0041-headless-tokens-analytics-frontends.md) and [0042](0042-no-own-site-and-framework-packages.md); read those for what holds. Builds on
[0031](0031-plugin-sdk-and-one-shape.md); amends [0004](0004-static-site-and-media.md) if accepted.

**Amended by** [0033](0033-api-app.md) (the API paragraph: the API is its own app, `apps/api`). Worked out in [0039](0039-versioned-api.md), [0041](0041-headless-tokens-analytics-frontends.md) and [0042](0042-no-own-site-and-framework-packages.md). Also [0059](0059-website-editing-is-an-official-plugin.md) (point 6, answered for website editing: a site's pages, layout and theme are the website plugin's read models under `/api/v1/content`).

**Since then** (18 October 2026): `/api/public` → `/api/v1/content` and `/api/visitor/*` → `/api/v1/visitor/*` ([0039](0039-versioned-api.md)); `apps/site` → the shade-site repository ([0047](0047-site-as-a-frontend.md)); `features/publishing/shared/bridge.ts` → `features/preview/shared/bridge.ts`.

## Context
Dimitri wants SHADE usable from any web framework (Next, Nuxt, SvelteKit, a mobile app), and usable without a
client-facing site at all: as a place to manage data, or for analytics and statistics over a client's own sites.
He asked whether that is a reason to take the API out of the Nuxt app again (0010, 0031).

Today:
- The site is the Astro app. It reads through `/api/public` with a read token and the typed SDK (`shade/sdk`), which
  is plain `fetch` and works in any framework.
- Blocks are rendered by Astro components; the visual editor and the previews use the Astro `/preview` route.
- Visitor routes (`/api/visitor/*`: forms, checkout, accounts, analytics hits) allow one origin, `SITE_URL`.
- The API has no version in its paths and no machine-readable description (OpenAPI).
- Deploys, previews and redirects assume one SHADE site.

## Where the process runs is not the point
A framework talks to SHADE over HTTP; it cannot tell whether the API runs in Nuxt or on its own. What makes SHADE
usable from any framework is the **API as a contract**: stable, versioned, described and documented. The API does
become its own app, `apps/api` ([0033](0033-api-app.md)), for its own reasons (one kind of server code, a Laravel-like
layout); an "API only" instance is then the same image without the admin's files.

## Proposal
1. **The HTTP API is the product; the Astro site is one consumer of it**, SHADE's reference site.
2. **Versioned, described API.** Public and visitor routes under `/api/v1/…`, with an OpenAPI document generated
   from the Zod schemas the routes already use (a dependency to ask for), served by the instance and published in
   the docs. The SDK stays framework-free and follows it.
3. **Data control.** API tokens with scopes per collection, read or write, so other systems can manage content; the
   same permission checks and audit as editors.
4. **Blocks as data.** Each block's props as JSON Schema (from its Zod definition) and the theme as CSS variables
   over the API, so another framework can render pages itself.
5. **More than one frontend.** A list of allowed site origins instead of one `SITE_URL`; per site its deploy webhook
   and preview address.
6. **No site at all.** The Astro site becomes optional. Features that only serve SHADE's own site (the visual page
   editor, theme, layout, redirects, search) can be switched off, with a switch per feature still to be designed.
   Collections, media, forms, visitors, analytics and plugins keep working.
7. **Analytics for a client's own sites.** A site key per registered site, a small tracking script, and the hits
   endpoint accepting those origins; still cookieless and privacy-friendly by construction (0012). Statistics stay
   on the existing analytics screen, per site.

## Three levels of use
A site that already has its own UI takes only what it needs:
1. **Analytics only**: a script tag with the site key (point 7). No other change to the site.
2. **Data**: the SDK reads collections and media, forms post to the visitor API; the site keeps its own components.
3. **Pages**: the site renders SHADE's block trees, with SHADE's components for its framework or its own, and
   optionally the visual editor.

## Packages per framework
The site's connection to SHADE should be visible as a few packages, not spread through the site's code. Today
`apps/site` imports six entry points of `@shadecms/shade` (`blocks`, `blocks/astro`, `schema`, `sdk`, `site`,
`plugins/site`) and has the preview pages, the bridge script, media copying, search, CSP, sitemap and redirects in
its own folders. Instead:
- framework-free: `@shadecms/client` (the SDK and its types), `@shadecms/preview` (the bridge's site side),
  `@shadecms/analytics` (the tracking script);
- per framework: `@shadecms/astro`, `@shadecms/next`, `@shadecms/sveltekit`, later `@shadecms/nuxt`. Each gives the
  block components, the preview route and its fragment endpoint, and the build helpers. For Astro one
  `shade()` integration in `astro.config` adds the preview routes, media, search, CSP, sitemap and redirects.

`apps/site` then looks like a client's own site: configuration, a layout and any overrides.

## The visual editor with other frameworks
Smaller than it sounds. The bridge between the admin and the preview is already framework-free: a versioned
`postMessage` protocol with Zod schemas (`features/publishing/shared/bridge.ts`) and a plain TypeScript script on
the site side. A framework needs:
- a preview route that renders a draft, wrapping each block in `data-block-id` (shared, from `@shadecms/preview`);
- a fragment endpoint that renders a block tree on the server, for live updates (small per framework);
- the block components: 16 blocks plus header, footer, responsive image, form, consent banner and the account
  page. This is most of the work per framework, and a site with its own components replaces them anyway.

## Dimitri's answers (October 2026)
- Starters: Astro (today), Next.js and SvelteKit; Nuxt later.
- It can come after the first client launch, but the implementation should stay simple.
- The visual editor for other frameworks: depends on its size (above); still open.
- Point 2 (versioned API and OpenAPI) first: started in October 2026, recorded as [0039](0039-versioned-api.md).
- Points 3, 4, 5 and 7 followed in [0041](0041-headless-tokens-analytics-frontends.md); point 6 and the packages per
  framework (with Nuxt) in [0042](0042-no-own-site-and-framework-packages.md). All of 0032 is built.

## Consequences if accepted
- The API's public routes become a promise: breaking changes need `/api/v2`.
- The docs get an API reference next to the guide.
- Decision 0004 ("visitors only ever get static files") then holds for SHADE's own site, not for every frontend.
