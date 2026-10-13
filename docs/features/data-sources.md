# Data sources and data blocks

A **data source** is a named list of published items that a block on a page can show: the entries of a public
collection, or data a plugin offers (such as the shop's products). A **data block** is a block that shows the
items of a data source. Editors pick the source and change its settings (order, number of items, filters); they
never write queries. The site fetches the items when it is built, so the pages stay fully static. Decided in
[0013](../decisions/0013-data-sources-and-data-blocks.md).

There are three data blocks today:

- **List** (core): repeats the blocks you put inside it once per item. Props of those blocks can show an item
  field instead of fixed content (a **binding**).
- **Cards** (core): shows each item as a card with the fields you choose ("What to show").
- **Product grid** (shop plugin): like Cards, for products, with an "Add to cart" button or a link.

## What users can do

Editors, in the page editor:

- Add a List, Cards or Product grid block to a page.
- Choose the block's data source: one per public collection (for example *Pages*, *Posts*), plus plugin sources
  (*Products* when the shop plugin is on).
- Change the source's settings, generated from the source:
  - **Order**: newest or oldest first (or "Recently changed" for collections without drafts), then each sortable
    field A–Z or Z–A.
  - **Number of items**: 1–100, default 12.
  - **Filters**: one per public choice, yes/no, date and single relation field of the collection. Choices and
    yes/no offer *Any* (the default), dates offer *Any*, *Upcoming* or *Past*, a relation filter picks one entry
    (empty: all items).
- In a List: put up to 20 blocks inside as the item template, and connect any field of those blocks to an item
  field ("Show an item field"), or back to fixed text ("Use fixed text instead").
- In Cards and Product grid: choose which item fields show, in what order and with what label (up to 12).
- Set the number of items per row and a text for when there are no items. List has the styles *Grid* and
  *Cards*; Cards has *Cards* and *Plain*.
- On an item template page (see [Collections and entries](collections.md)), connect blocks anywhere on the page to
  the fields of the item the page is built for.

Visitors see the items as part of the static page, in the page's language.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| List the data sources (admin, `GET /api/data-sources`) | `pages.read` | admin, editor, ai |
| Resolve a source's items (site build, preview) | `pages.read` (read token) | admin, editor, ai |
| Add or configure a data block, set bindings | `pages.create` / `pages.update` (saving the page) | admin, editor, ai (drafts only) |
| Publish the page | `pages.publish` | admin, editor |

There are no permissions specific to data sources. Plugin sources disappear while their plugin is switched off
([0011](../decisions/0011-switchable-plugins.md)).

## In the admin

Everything happens in the page editor's inspector (**Inspector**, tab **Block**) with a data block selected.

- **Data** section (shown for List, Cards and Product grid, only while editing the default language):
  - **Data** select with placeholder *Choose what to show*, listing every available source with its
    description. Help text: "What this list shows. The blocks inside repeat for every item." (List) or "What
    these cards show. Choose the fields below." (Cards, Product grid).
  - Choosing a source resets the settings to the source's defaults; for Cards and Product grid it also starts
    "What to show" with the source's first three showable fields.
  - The source's settings follow, edited with the standard field components: **Order**, **Number of items**, the
    filters (labelled with the field's label, for a group field `Group: Field`).
  - **What to show** (Cards, Product grid): one row per field with an optional label (placeholder: the field's
    label), up/down buttons, and a remove button; **Show another field** adds one. Help: labels are optional,
    and the first text field is the card's heading.
- **Bindings** (blocks inside a List, or any block on an item template page): every field in the block's form
  gets a link button (*Show an item field*) with a menu of the item fields. A bound field shows a badge
  *Shows the item's {field}* and a *Use fixed text instead* button, which puts back the block's default value.
  The bind button is hidden while editing a translation.
- The block's own fields: **Items per row** and **Text when there are no items** (Product grid also has
  **Button label** and **Link label (products with choices)**).
- Save problems (unknown source, refused setting, unknown field) are shown on the block like other validation
  issues.

The admin is also in Dutch; the settings' own labels are translation keys (`data.parameters.*`, `data.sort.*`,
`data.filter.*`), field labels come from the collection.

## On the website

- **List** (`List.astro`): a grid of items (`.shade-list`), each the List's child blocks with bound props filled
  in from the item, and the item's media and links added to the render context. No items: the *Text when there
  are no items*, or nothing. In the preview, a List without a source shows "Choose the list's data in the
  editor."
- **Cards** (`Cards.astro`): one card per item with the chosen fields in order. Images and rich text render as
  such; other values as text in the page's language (option labels, formatted numbers and dates, Ja/Nee or
  Yes/No). The heading is the first shown field that is not an image or rich text, linked to the item's own page
  when it has one.
- **Product grid** (`ProductGrid.astro`): like Cards, plus an *Add to cart* button for a product with one variant
  (its SKU comes with the item), otherwise a *View* link to the product's page.

**How the site gets the data.** For every page (static build, `/preview`, the preview's live fragment and the
404 page) `resolveData` in `apps/site/src/lib/shade.ts` finds the data blocks in the block tree, at any depth
(`dataBlocksIn`: a Cards inside a List's item template gets its own items, the same for every repetition), and calls
`shade.data(source, parameters, locale)`, which is `GET /api/public/data/:name?parameters=<json>&locale=`. The
answer `{ items, fields }` goes into the render context by block id. A source that no longer exists (404, such as
a switched-off plugin) renders no items; any other error fails the build.

**Always up to date** (decision 0014). A List or Cards block with *Always up to date* on (`live: true`) does not
use the items of the build on the site: `BlockRenderer` renders it through `LiveDataBlock.astro` as a server island
(`server:defer`), and the site's server asks the API for the items on each visit (`shade.data`, with the build's
token) and renders the block with them. The answer is the same for everyone and cached for a minute
(`public, max-age=60`); the API away or the source gone show the block's empty text. In the editor's preview the
block renders at once, like any other. Live blocks need the site's Node server (as personal blocks do, see
[deployment](../deployment.md)); their items' images come straight from the CMS, which the site's
Content-Security-Policy allows (`img-src` the media origin).

Because the data is baked in at build, the items change on the site only after a rebuild (publishing triggers
one). A date filter's *Upcoming* / *Past* is compared with the moment of the build.

## Rules and limits

- **Published only.** Sources return published content and only the collection's public fields
  (`publicApi.fields`); singletons (navigation, footer) and collections without a public API have no source.
  Item template pages are left out of the *Pages* source.
- **Names.** Collection sources are `collection:<slug>`; plugin sources `<plugin>.<name>` and must start with the
  plugin's name (checked when plugins load). Registering a name twice, or a plugin name starting with
  `collection:`, throws.
- **Settings are validated** against the source's settings form: unknown sort orders, a limit over 100 or a
  filter value not on offer are refused (`VALIDATION`); missing settings take their defaults.
- **At most 100 items** per request (`MAX_ITEMS`), whatever a source returns. The `parameters` query string is
  at most 4000 characters.
- **Checked on save** (`dataBlockIssues`), so the build never meets a block it cannot resolve: the source must
  exist, its settings must pass, and every field in "What to show" must exist on the items.
- **Bindings** (`{ "bind": "<field>" }`) replace a whole prop. They are accepted only inside a List (or anywhere
  on an item template page), only after the List has a source, and only to a field the source's items have.
  The prop is validated with the block's default value in its place.
- **Nesting.** A List may hold at most 20 blocks and never contains another List, at any depth.
- **What to show**: at most 12 fields, of kinds text, textarea, slug, email, url, number, select, toggle, date,
  image and rich text. Relations, repeaters and links need a List.
- **Languages.** Items, option labels, dates and numbers come in the page's language. The source and settings are
  shared by all languages (the Data section is hidden while translating). The labels typed in "What to show" are
  not translated per language.
- **Item pages.** When a collection has `itemPages` and a published template, each item carries its page
  address (`path`), which Cards and Product grid use for links.

## For developers

- `shade/features/data/shared/sources.ts`: `DataSourceName`, `DataSourceInfo`, `ItemField`, `itemFieldsOf`,
  `SHOWABLE_KINDS`, `DataItem`, `DataResult`, `MAX_ITEMS`.
- `shade/features/data/server/sources.ts`: the registry. `registerDataSource`, `listDataSources`,
  `resolveDataSource`, `dataSourceShape`, `dataSourceFields` and `dataBlockIssues` (save checks, called from
  `shade/features/entries/server/collections.ts`), `filterWhere` (filters to `where`). Collection sources are
  built on demand by `collectionSource` from the collection config.
- `shade/features/data/admin/`: `components/DataBlockSettings.vue` (the Data section),
  `composables/useDataSources.ts` (loads `GET /api/data-sources` once), `locales/{en,nl}.json`.
- Mounted in `shade/features/pages/admin/components/VisualInspector.vue`, which also works out which item fields
  a selected block can bind to; the bind menu is in `apps/admin/app/components/block/BlockForm.vue`.
- Blocks: `shade/blocks/definitions/list.ts` (`itemTemplate: true`), `shade/blocks/definitions/cards.ts` and
  `shade/plugins/commerce/shared/blocks.ts` (`showsFields: true`); `isDataBlock` in `shade/blocks/define.ts`;
  `Binding` in `shade/blocks/types.ts`; binding checks in `shade/blocks/validate.ts` (`sourceFields`,
  `rootSource`); `bindItem`, `bindTemplate`, `itemContext`, `displayValue` in `shade/blocks/render.ts`.
- Site: `shade/blocks/astro/blocks/List.astro`, `Cards.astro`, `shade/plugins/commerce/site/ProductGrid.astro`;
  `resolveData` in `apps/site/src/lib/shade.ts`; `shade.data` in `shade/sdk/index.ts`.
- API routes:
  - `GET /api/data-sources` (`apps/admin/server/app/routes/admin/content.ts`): sources without resolvers.
  - `GET /api/public/data/:name?parameters=<json>&locale=` (`apps/admin/server/app/routes/admin/read-api.ts`):
    `{ items, fields }`, read token.
- Plugins add sources through `dataSources` in their manifest (`shade/platform/plugins/define.ts`, registered by
  `shade/platform/plugins/loader.ts`). Example: `commerce.products` in `shade/plugins/commerce/server/products.ts`,
  which reads published products as the system actor and hands blocks a ready price (lowest variant, "vanaf" /
  "from" when variants differ), the first image and the SKU of single-variant products. See [../plugins.md](../plugins.md).
- Item pages: `shade/features/publishing/server/items.ts` (`itemPathsOf`) and `public.ts` (`getPublicPage`,
  `listPublicPages`, using `bindTemplate`). Details in [Collections and entries](collections.md) and
  [0021](../decisions/0021-posts-and-item-pages.md).
- No tables of its own; no hooks or events.

## Tests

- `shade/features/data/server/sources.test.ts` (Postgres): a source per public collection with its settings and
  item fields, no source for singletons; published items only, sorted, limited, in a language, defaults filling
  gaps; refused limit, sort and filter values; unknown sources; filters to `where` conditions (choices, dates with
  and without time, relations); the item shape for the site and the "What to show" check; plugin sources capped
  at 100 and gone while their plugin is off.
- `shade/blocks/validate.test.ts`: bindings accepted inside a List, refused outside one, to unknown fields, before
  a source is chosen, or to a source that does not exist.
- `shade/features/publishing/server/items.test.ts`: items get their page address, template pages are not in the
  Pages source, bindings outside Lists only on template pages.
- `shade/plugins/commerce/server/service.test.ts`: the products source sorted by price, with formatted prices and
  SKUs.
- `e2e/tests/editor.spec.ts`: adding Cards with a source, a filter and "What to show"; a List from a collection
  with a Hero bound to the item's title; a template page showing the posts' fields.
- `e2e/site-tests/site.spec.ts`: the List on the home page with bound titles, Cards with chosen fields and a
  filter, post cards linking to their page, the product grid with prices and buttons.

## Open points

- **Live is per block, not per source**: an editor switches *Always up to date* on where freshness matters.
  Item pages (one page per item) are still built at publish.
- **Labels in "What to show"** are not translated per language (noted in the decision).
- **Bindings are not type-checked**: the bind menu offers every item field for every block field, and validation
  only checks that the field exists. Binding an image or number field to a text prop passes save and reaches the
  block as is.
- **Product grid and rich text**: "What to show" offers the products' *Description* (rich text), but
  `ProductGrid.astro` renders only text values and images, so it never shows. Cards does render rich text.
- **Product grid source is changeable**: the Data section lists every source for the Product grid too; with
  another source the grid shows cards without buttons. Not verified whether this is intended.
- **Products source limits**: it reads at most the 100 newest (or A–Z first) products and sorts by price
  afterwards, so with more than 100 products the price order covers only those. Prices are always in euros and
  formatted in Dutch for every language that is not English. Its filter setting is `category`, not
  `filterCategory` like collection sources.
- **Cards heading**: the help text says "the first text field", but the code uses the first shown field that is
  not an image or rich text (a number or date can become the heading).
- **Hard-coded texts on the site**: the preview hint "Choose the list's data in the editor." is English only; the
  products' "vanaf"/"from" is picked by language in code.
- **AI (MCP)**: there is no MCP tool to list data sources or their settings, so an AI client can only set
  `source`, `parameters` and bindings if it already knows the names (validation still applies).
- **Data blocks in other block fields**: the Data section exists only in the page editor's inspector. A List or
  Cards in a blocks field of another collection's entry form has no way to choose a source (not verified whether
  any collection allows them there).
