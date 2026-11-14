# SHADE starter: Next.js

A starting point for a Next.js site (App Router) that shows SHADE's content. Shade Desk copies it into a new site's
folder; you can copy it by hand too. The guide for every framework:
[Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks#shadestacknext).

## Run it

1. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address and `SHADE_API_TOKEN` to a read token
   (SHADE's admin: *Settings → API tokens*, scope `read`).
2. `pnpm install`, then `pnpm dev`, and open <http://localhost:3000> (or the port Next names when SHADE has 3000).

`pnpm build`, then `pnpm start`. Every page reads SHADE when it is asked for (`dynamic = 'force-dynamic'`), so a
publish shows at once and the build needs no SHADE.

Inside SHADE's repository the starter uses SHADE's packages from the repository (`workspace:*`). Outside it, depend
on the published versions (`@shadestack/next` and the others in `package.json`) or link them from a SHADE checkout.

## Pages written by hand

`app/(site)/` holds them, with their own root layout: `page.tsx` reads the site's settings, and
`collections/[collection]/` lists a collection's published entries and shows one. They use the read client
(`lib/shade.ts`): `site()`, `collection(slug)` and the rest of [the content API](https://docs.shadehq.dev/developers/api).
A collection is read only when its *Public API* is on. Replace these pages with the site's own.

## Pages made in SHADE

With the website plugin, the client makes pages in SHADE's visual editor. These files show them, and give the editor
its Preview and its canvas:

- `app/(shade)/[...slug]/page.tsx`: every published page, at its path in every language, in a root layout with the
  site's styles and theme (`app/(shade)/layout.tsx`);
- `app/(shade)/shade-rebuild/route.ts`: SHADE's build hook (`https://<site>/shade-rebuild?token=…`, with
  `SHADE_REBUILD_TOKEN`), which renders every page again;
- `app/(preview)/`: the editor's *Preview* (`/preview?token=…`) and canvas (`/preview/canvas`, with its render route),
  in a root layout of their own that reads the preview's nonce;
- `proxy.ts`: the headers and Content-Security-Policy of the preview, and the canvas's headers;
- `editor/`: the reads, the document, the page (header, page, footer) and the canvas.

Set the site's address as the website plugin's *Preview address* in SHADE. To show the editor's home page at `/`,
delete `app/(site)/page.tsx` and rename `app/(shade)/[...slug]` to `[[...slug]]`. A site without the website plugin
deletes the files above.
