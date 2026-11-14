# SHADE starter: Nuxt

A starting point for a Nuxt 4 site that shows SHADE's content. Shade Desk copies it into a new site's folder; you can
copy it by hand too. The guide for every framework:
[Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks#shadestacknuxt).

## Run it

1. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address and `SHADE_API_TOKEN` to a read token
   (SHADE's admin: *Settings → API tokens*, scope `read`).
2. `pnpm install`, then `pnpm dev`, and open <http://localhost:3000> (or the port Nuxt names when SHADE has 3000).

`pnpm build` writes a Node server to `.output/` (`node .output/server/index.mjs`). Every page reads SHADE when it is
asked for, so a publish shows at once and the build needs no SHADE.

Inside SHADE's repository the starter uses SHADE's packages from the repository (`workspace:*`). Outside it, depend
on the published versions (`@shadestack/nuxt` and the others in `package.json`) or link them from a SHADE checkout.

## Pages written by hand

`app/pages/index.vue` reads the site's settings, and `app/pages/collections/[collection]/` lists a collection's
published entries and shows one. They read through the site's own server routes (`server/api/site.get.ts`,
`server/api/collections/`), so the token stays on the server, with the read client (`server/utils/shade.ts`):
`site()`, `collection(slug)` and the rest of [the content API](https://docs.shadehq.dev/developers/api). A collection is
read only when its *Public API* is on. Replace these pages with the site's own.

## Pages made in SHADE

With the website plugin, the client makes pages in SHADE's visual editor. These files show them, and give the editor
its Preview and its canvas:

- `app/pages/[...slug].vue` with `server/api/shade-page.get.ts`: every published page, at its path in every language;
- `app/pages/preview/index.vue` with `server/api/shade-preview.get.ts`: the editor's *Preview* (`/preview?token=…`);
- `app/pages/preview/canvas.vue`, `server/api/shade-canvas.get.ts`, `server/routes/preview/canvas/render.post.ts` and
  `server/middleware/canvas.ts`: the visual editor's canvas;
- `app/components/ShadePage.vue` and `ShadeDocument.vue`, `server/utils/editor.ts`: the page (header, page, footer), its
  head (styles and theme) and the reads;
- `@shadestack/nuxt/module` in `nuxt.config.ts`: `<ShadeTree>`, the preview's headers and policy, and SHADE's build
  hook (`POST /shade-rebuild`, with `SHADE_REBUILD_TOKEN`).

Set the site's address as the website plugin's *Preview address* in SHADE. To show the editor's home page at `/`,
delete `app/pages/index.vue`. A site without the website plugin deletes the files above and the module.
