# Data sources

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Data sources](https://docs.shadehq.dev/guide/content/data-sources) in the docs is made of in the code, and its tests.

## Code

- `shade/features/data/shared/sources.ts`: `DataSourceName`, `DataSourceInfo`, `ItemField`, `itemFieldsOf`,
  `DataItem`, `DataResult`, `MAX_ITEMS`.
- `shade/features/data/server/sources.ts`: the registry. `registerDataSource`, `listDataSources`,
  `resolveDataSource`, `dataSourceShape`, `findDataSource` and `dataSourceParameterIssues` (one source by name and
  what its settings refuse, without permission: for a module's json field check, which holds for whoever saves),
  `filterWhere` (filters to `where`). Collection sources are
  built on demand by `collectionSource` from the collection config.
- `shade/features/data/admin/locales/{en,nl}.json`: the settings' labels (`data.parameters.*`, `data.sort.*`,
  `data.filter.*`), which the website editor's Data tab shows.
- Loops and bindings in node trees (decisions 0008, 0015) are the website module's to check (its `website:tree`,
  since step 4 of moving the editor's engine out of core): it looks each source an Each node or a component's
  `source` property names up with `findDataSource` and checks its parameters with `dataSourceParameterIssues`, and
  types what a page's bindings read itself, how a field reads in a binding included (`fieldsExpressionType`,
  `sourceItemType`…, the module's SDK since step 7). Core gives the sources' items as plain field descriptors
  (`DataSourceInfo.item`).
  `findVisitorRoute` (`shade/kernel/modules/loader.ts`) finds a `user` or `public` route of a module that is on, with
  the type of its answer when it declares one; `visitorRouteList` lists them. The module SDK exports them, with
  `listDataSources` and `resolveDataSource`.
- Site: `pageSources` (`@shadestack/render`) finds the sources a tree reads; `site/src/lib/page.ts` fetches them with
  `shade.data` (`shade/sdk/index.ts`) and gives the items to `resolvePage`.
- API routes:
  - The editor gets the sources without resolvers through the website module's `editorData` (`server/data.ts`).
  - `GET /api/v1/content/data/:name?parameters=<json>&locale=&page=` (`apps/api/src/http/controllers/content.ts`):
    `{ items, fields }`, read token. `page` is the address of the page the items are shown on, a path on the site
    (`DataQuery`, tested in `content.test.ts`); a source's `resolve` gets it with the language
    (`DataSourceOptions`), so the website module's menu marks its `current` item.
- Modules add sources through `dataSources` in their manifest (`shade/kernel/modules/define.ts`, registered by
  `shade/kernel/modules/loader.ts`). Example: `commerce.products` in `modules/commerce/server/products.ts`,
  which reads published products as the system actor and hands pages a ready price (lowest variant, "vanaf" / "from"
  when variants differ), the first image and the SKU of single-variant products. See [Writing a
  module](https://docs.shadehq.dev/developers/modules).
- Item pages: `shade/modules/content/paths/server/addresses.ts` (`itemPathsOf`) and the website module's `server/read.ts` (`getPublicPage`,
  `listPublicPages`). Details in [Collections and
  entries](https://docs.shadehq.dev/guide/content/collections).
- No tables of its own; no hooks or events.

## The switch

Switchable (`switch: true` in `shade/exports/modules.ts`): an admin switches it off under Settings, Modules (decision 0003 point 20.5, `modules/settings/settings/server/module-switches.ts`, `kernel/module-switch.ts`). Off: `moduleOn('data')` on the content API's `/data/:name` route answers 404, so the site cannot read data sources. Tables and rows stay. Tested in `test/modules/settings/settings/server/module-switches.test.ts` and `e2e/tests/modules.spec.ts`. Paused (decision 0003 point 20.6, `kernel/modules/fault-boundary.ts`): after repeated failures SHADE pauses it; the same gates stop its background work, and `moduleOn` answers UNAVAILABLE (503) instead of NOT_FOUND until an admin resumes it.

## Tests

- `shade/test/features/data/server/sources.test.ts` (Postgres): a source per public collection with its settings and
  item fields, no source for singletons; published items only, sorted, limited, in a language, defaults filling
  gaps; refused limit, sort and filter values; unknown sources; filters to `where` conditions (choices, dates with
  and without time, relations); the item shape for the site; module sources capped
  at 100 and gone while their module is off; one source found by name for a check (none when unknown or off) and
  what its settings refuse. The checks of a tree's loops and bindings are the website module's tests
  (`test/server/bindings.test.ts` there). `apps/api/test/http/controllers/modules.account-routes.test.ts`:
  the visitor routes listed and matched.
- The website module's (`shade-plugin-website`) `test/server/items.test.ts`: items get their page address, template pages are not in the Pages
  source.
- `shade-plugin-commerce` `test/server/service.test.ts`: the products source sorted by price, with formatted prices and
  SKUs, also beyond the first hundred products.
- `shade/test/modules/ai/ai/server/mcp/tools.test.ts`: `list_data_sources`.
- The website module's `e2e/editor-data.spec.ts`: a Repeat for each over a collection with formulas reading its items, and
  a template page showing the posts' fields; its site tests (`e2e/site/website.spec.ts`) the items on the built
  site.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- A collection source's settings: an order (newest, oldest, then each sortable public field A–Z or Z–A), a number of
  items (1–100, default 12), and a filter `filter<Field>` for each public choice, yes/no, date and single relation
  field, top level or one group deep (`seo.noindex`). Choices and yes/no offer "any" (`*`, the default) first; dates
  offer upcoming or past, compared with the moment of resolving (on a static site, the build); a relation filter is an
  entry picker, empty for all.
- Source names: collection sources are `collection:<slug>`; module sources `<plugin>.<name>` and must start with the
  module's name (checked when modules load); registering a name twice, or a module name starting with `collection:`,
  throws. Settings validated against the source's settings form (unknown sort, limit over 100, filter value not on
  offer → `VALIDATION`). At most 100 items per request (`MAX_ITEMS`); the `parameters` query string at most 4000
  characters. A website page's loops are checked when it is saved, by the website module's check. The site calls `shade.data(source, parameters, locale, page)`
  for every page (static build, `/preview`, editor canvas, 404 page); a 404 from a source (such as a switched-off
  module) gives no items, any other error fails the build; items go to `resolvePage` as `sourceItemValue` (`@shadestack/render`) makes them
  (fields, `id`, `path`). The Data tab's setting labels are edited with the standard field components. Sources use
  `publicApi.fields` only.
