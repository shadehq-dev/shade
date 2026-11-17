# SHADE starter: internal tool (Astro)

A small app for a team, not a website: a stock view that lists one collection's items with their counts and lets the
team change a count. It reads and saves through SHADE's data API with a data token, on the server only, and asks for a
password before it shows anything. Shade Desk copies it into a new folder; you can copy it by hand too. The website
starters are in `../content-site` and the minimal ones per framework in `../astro`, `../next`, `../nuxt` and
`../sveltekit`; the guide for every framework: [Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks).

## Run it

1. In SHADE's admin, make a data token (*Settings → API tokens*, kind `data`) with `write` on the stock collection.
2. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address, `SHADE_DATA_TOKEN` to the token and
   `TOOL_PASSWORD` to the password the team will sign in with.
3. `pnpm install`, then `pnpm dev`, and open <http://localhost:4321>.

`pnpm build` writes a Node server to `dist/` (`node dist/server/entry.mjs`). Pages read SHADE per request, so the
build needs no SHADE. `pnpm test` runs the starter's own tests (`node --test`).

Inside SHADE's repository the starter is checked with SHADE's own (`pnpm test:starters`). It uses no SHADE package:
the data API is plain JSON over HTTP, so a copy outside the repository needs nothing more.

## The stock collection

The tool reads one collection, `stock` (`STOCK_COLLECTION`), with a title field and a whole-number count
(`STOCK_TITLE_FIELD`, `STOCK_COUNT_FIELD`). Collections come with a plugin: put this one in the client's own plugin
([Writing a client plugin](https://docs.shadehq.dev/developers/client-plugin)), or set the variables to the
collection the team has. Without drafts, a saved count is live at once.

```ts
import { defineCollection } from '@shadestack/plugin-sdk/shared'

export const stock = defineCollection({
  slug: 'stock',
  labels: { singular: 'Stock item', plural: 'Stock' },
  titleField: 'title',
  drafts: false,
  fields: [
    { kind: 'text', name: 'title', label: 'Item', required: true },
    { kind: 'number', name: 'quantity', label: 'Count', min: 0 }
  ]
})
```

## Who may do what

The data token acts as the team member who made it, within the collections it was given (decision 0050):

- It holds what both the token and its member's role allow, now. Take the stock away from the member's role, or make
  them an editor without it, and the tool can no longer save at its next request: it shows SHADE's refusal.
- A member with a custom role whose entry limit on the stock is "Only their own" (*Roles*, decision 0006) makes a token
  that changes only the items they created; the others show the refusal.
- A data token never reaches a collection with pages, the team, tokens or settings, and every save is in SHADE's
  audit log under the member, through *API*.

The password guards the tool itself: without it the tool answers nobody (`src/middleware.ts`), except under
`astro dev`. Serve it over HTTPS only.

## What it has

| Address | File | What it shows |
| --- | --- | --- |
| `/` | `src/pages/index.astro` | The stock, 50 to a page (`?page=2`), and a field per row to set a new count |

| File | What it does |
| --- | --- |
| `src/lib/data.ts` | The data API: a page of items, one item, and a save against the item as the page read it (409 when someone saved in between) |
| `src/lib/stock.ts` | A count from the form, and the password check |
| `src/middleware.ts` | Every request needs `TOOL_PASSWORD` |
