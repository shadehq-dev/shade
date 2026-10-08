# 0013 — Data sources, data blocks and item templates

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
