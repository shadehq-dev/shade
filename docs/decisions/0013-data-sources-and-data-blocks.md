# 0013 — Data sources, data blocks and item templates

**Status: Accepted, amended by [0058](0058-core-keeps-the-node-tree.md)**

**Amended by** [0058](0058-core-keeps-the-node-tree.md) (data sources stay in core; loops over them are Each nodes,
checked by core; the List and Cards blocks render as today until the editor plan's starter components).

**Since then** (18 October 2026): `/api/public/data/:name` → `/api/v1/content/data/:name` ([0039](0039-versioned-api.md)).

Will change with platform plan step 6 (decision 0058): the data blocks become Each nodes in the node tree; data sources stay.

## Context
Blocks are how plugins reach the site, and most sector blocks show data: a product grid, upcoming events, team
members, booking slots. Editors need a say in what a block shows. Blocks had settings, an editor form and
variants, but no notion of data (the commerce "Add to cart" block needed product code and price typed by hand).

## Decision
**Data sources.** Plugins and core register named data sources; blocks use them instead of calling APIs
themselves. A data source declares:
- **parameters** editors may change (category, sort, limit, date range), as a Zod schema with editor fields;
- **item shape**: the fields that come out (name, price, image, url);
- **resolver**: server code returning published content only;
- **mode**: at build (baked into static pages; publishing the data rebuilds the site), live (fetched through a
  visitor route or rendered as a server island, see 0014) or both; and which collections it reads.

Every public collection gets a data source automatically.

**Editor control, in levels:**
1. **Settings** — filter, sort, limit. Generated from the parameters, for every data block.
2. **What to show** — which fields appear, in what order, with what labels. Generated from the item shape,
   for every data block.
3. **Design the item** — a core **List** block repeats an item template built from normal blocks, each
   connected to an item field by a **binding** (`{ "bind": "price" }`), validated against the item shape.
   Works with any data source (like WordPress's Query Loop and Webflow's Collection List).

No custom queries or code from editors.

**Item templates.** A page designed once with blocks bound to "this item", marked as the template of a
collection; the site build creates one page per published item (`/products/red-shoes`). Plugins only mark
their collections as having pages.

**Safety.** Sources return only published content and the collection's public fields; parameters are validated
and capped (at most 100 items); live sources go through rate-limited visitor routes; the AI sets parameters and
bindings like any validated setting; sources of a switched-off plugin disappear and blocks using them follow
0011.

## Consequences
- Plugins mostly contribute data sources plus a few specialised blocks; editors compose the rest.
- The visual editor (stage 3) is built with data sources, the List block, bindings and item templates from the
  start, since they change what a block is.
- Blocks, sources, item templates and the language switch (0015) all take the page's language.

## Implementation design (October 2026)
- **Registry.** Data sources live in `features/data/server/sources.ts`.
  - Every public, non-singleton collection is `collection:<slug>`. Its settings are an order (newest/oldest, then each sortable public field A–Z or Z–A) and a number of items (1–100, default 12). Its item shape is the collection's public fields.
  - Plugins add sources through `dataSources` in their manifest, named `<plugin>.<name>`.
  - Sources of a switched-off plugin disappear.
- **Resolution on the site.** `GET /api/public/data/:name?parameters=<json>&locale=`, called through `shade.data(...)`.
  - The site resolves every List on a page, the same way for the static build, `/preview` and the live fragment. Items go into `RenderContext.data` by block id.
  - Parameters are validated by the source, and results are capped at 100.
  - A source that is gone renders no items; other errors fail the build.
- **The List block** (`itemTemplate: true`).
  - Its children are the item template, repeated per item. `props.source` and `props.parameters` are edited in the inspector's Data section, and the settings form is generated from the source.
  - Lists never nest inside lists; the blocks inside are the item template.
- **Bindings.** A whole prop can be `{ bind: '<field>' }`. `validateBlockTree` accepts them only inside a List and checks them against the source's item fields; the prop is validated with the block's default in its place.
- **Saving.** A List's source and settings are also checked when content is saved, so the build never meets a list it cannot resolve.
- **Filters** (October 2026). A collection source's settings get a filter for each public choice, yes/no, date
  and single relation field (top level, or one group deep: `seo.noindex`), named `filter<Field>`.
  - Choices and yes/no offer "any" (`*`, the default) first. Dates offer upcoming or past, compared with the
    moment of resolving, so on the static site with the build. A relation filter is an entry picker, empty for all.
  - The source turns them into `where` conditions on the public listing (`filterWhere`).
  - The settings' own labels are translation keys (`data.parameters.*`, `data.sort.*`, `data.filter.*`); field
    labels come from the collection.
- **Level 2, "what to show"** (October 2026). A block with `showsFields` shows the item fields in `props.show`
  (`[{ field, label }]`, at most 12) instead of an item template.
  - The inspector's Data section lists them: add, label, reorder, remove. A new source starts with its first three showable fields (text, numbers, choices, yes/no, dates, images, rich text).
  - Saving checks them against the source's item fields.
  - The public data route returns the item shape with the items (`{ items, fields }`), so the site shows option labels, dates and numbers in the page's language.
  - The core **Cards** block is the first such block. The first text field is a card's heading; labels are optional.
  - Plugin data blocks (commerce's product grid) set `showsFields` the same way.
- **Not yet:**
  - labels in "what to show" are translated per language by item id (October 2026);
  - live sources (0014).
- **Item templates** (October 2026, decision 0021).
  - Collections with `itemPages: true` (the built-in `posts`) get one page per published item.
  - A page's settings make it a collection's template (`templateFor`) with an address for the items (`itemPath`, translatable). The pages service allows one template per collection.
  - Content validation allows bindings anywhere on a template page (`rootSource`).
  - `getPublicPage` resolves `/<item path>/<slug>` to the template with the item bound (`bindTemplate`, which leaves Lists' bindings alone), and `listPublicPages` lists item pages.
  - Template pages are left out of the site and of the pages data source.
  - Previews show the newest item, and the live fragment binds unsaved content to it (`PublicPage.item`).
