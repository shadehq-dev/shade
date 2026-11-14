# SHADE starter: SvelteKit

A starting point for a SvelteKit 3 site that shows SHADE's content. Shade Desk copies it into a new site's folder; you
can copy it by hand too. The guide for every framework:
[Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks#shadestacksveltekit).

## Run it

1. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address and `SHADE_API_TOKEN` to a read token
   (SHADE's admin: *Settings → API tokens*, scope `read`). `src/env.ts` declares them (`$app/env/private`).
2. `pnpm install`, then `pnpm dev`, and open <http://localhost:5173>.

`pnpm build` writes a Node server to `build/` (`@sveltejs/adapter-node`: `node build`). Every page reads SHADE when it
is asked for, so a publish shows at once and the build needs no SHADE.

Inside SHADE's repository the starter uses SHADE's packages from the repository (`workspace:*`). Outside it, depend
on the published versions (`@shadestack/sveltekit` and the others in `package.json`) or link them from a SHADE
checkout.

## Pages written by hand

`src/routes/(site)/` holds them: the home page reads the site's settings, and `collections/[collection]/` lists a
collection's published entries and shows one. They use the read client (`src/lib/shade.ts`): `site()`,
`collection(slug)` and the rest of [the content API](https://docs.shadehq.dev/developers/api). A collection is read only
when its *Public API* is on. Replace these pages with the site's own.

## Pages made in SHADE

With the website plugin, the client makes pages in SHADE's visual editor. These files show them, and give the editor
its Preview and its canvas:

- `src/routes/(shade)/[...slug]/`: every published page, at its path in every language, under a layout with the
  site's styles and theme (`src/routes/(shade)/+layout.*`);
- `src/routes/(shade)/preview/`: the editor's *Preview* (`/preview?token=…`) and canvas (`/preview/canvas`, with its
  render route);
- `src/hooks.server.ts`: the headers and Content-Security-Policy of the preview (`shadePreviewHandle`), and the
  canvas's headers;
- `src/lib/server/editor.ts` and `src/lib/editor/Page.svelte`: the reads, the head and the page (header, page, footer);
- `csp` in `vite.config.ts`: SvelteKit marks its own scripts only with it, and the preview allows no other inline
  script.

Set the site's address as the website plugin's *Preview address* in SHADE. To show the editor's home page at `/`,
delete `src/routes/(site)/+page.*`. A site without the website plugin deletes the files above. SvelteKit has no
revalidation of its own: a prerendered page needs a new build, so point SHADE's build hook at your host's deploy hook.
