# SHADE starter: Astro

A starting point for an Astro site that shows SHADE's content. Shade Desk copies it into a new site's folder; you can
copy it by hand too. The guide for every framework: [Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks).

## Run it

1. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address and `SHADE_API_TOKEN` to a read token
   (SHADE's admin: *Settings → API tokens*, scope `read`).
2. `pnpm install`, then `pnpm dev`, and open <http://localhost:4321>.

`pnpm build` writes a Node server to `dist/` (`node dist/server/entry.mjs`). Every page reads SHADE when it is asked
for, so a publish shows at once and the build needs no SHADE. Set `SITE_URL` for the build, or the build asks SHADE
for its Site URL setting.

Inside SHADE's repository the starter uses SHADE's packages from the repository (`workspace:*`). Outside it, depend
on the published versions (`@shadestack/astro` and the others in `package.json`) or link them from a SHADE checkout.

## Pages written by hand

`src/pages/index.astro` reads the site's settings, and `src/pages/collections/[collection]/` lists a collection's
published entries and shows one. They use the read client (`src/lib/shade.ts`): `shade.site()`, `shade.collection(slug)`
and the rest of [the content API](https://docs.shadehq.dev/developers/api). A collection is read only when its *Public
API* is on. Replace these pages with the site's own.

## Pages made in SHADE

With the website plugin, the client makes pages in SHADE's visual editor. These files show them, and give the editor
its Preview and its canvas:

- `src/pages/[...slug].astro`: every published page, at its path in every language;
- `src/pages/preview.astro`: the editor's *Preview* (`/preview?token=…`);
- `src/pages/preview/canvas.astro` and `src/pages/preview/canvas/render.astro`: the visual editor's canvas;
- `src/editor/`: the page's shell (styles, theme, header and footer), the reads and the canvas script;
- `src/middleware.ts`: the Content-Security-Policy of the preview and the canvas.

Set the site's address as the website plugin's *Preview address* in SHADE. To let the client edit on the canvas, delete
`src/pages/index.astro` so the editor's home page shows at `/`. A site without the website plugin deletes the files
above.

## Prerendering instead

This starter renders on the server so it never goes stale. A prerendered site is faster and needs no server: set
`output: 'static'`, give `[...slug].astro` a `getStaticPaths` (SHADE's own site does: its `src/pages/[...slug].astro`),
keep `export const prerender = false` on the preview and canvas pages, and point SHADE's build hook at your host's
deploy hook, so a publish builds the site again.
