# Data sources

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Data sources](https://docs.shadehq.dev/guide/content/data-sources) in the docs is made of in the code, and its tests.

## Code

- `shade/features/data/shared/sources.ts`: `DataSourceName`, `DataSourceInfo`, `ItemField`, `itemFieldsOf`,
  `DataItem`, `DataResult`, `MAX_ITEMS`.
- `shade/features/data/server/sources.ts`: the registry. `registerDataSource`, `listDataSources`,
  `resolveDataSource`, `dataSourceShape`, `eachSourceIssues` and `treeTypes` (what the website plugin's
  tree check, `website:tree`, asks of core; step 4 of moving the editor's engine out of core takes them along), `filterWhere` (filters to `where`). Collection sources are
  built on demand by `collectionSource` from the collection config.
- `shade/features/data/admin/locales/{en,nl}.json`: the settings' labels (`data.parameters.*`, `data.sort.*`,
  `data.filter.*`), which the website editor's Data tab shows.
- Loops in node trees (decision 0014): an Each node over a source written in the tree is checked by
  `eachSourceIssues` (`shade/features/data/server/sources.ts`): the source exists and is on, and takes the
  parameters; the plugin that checks the tree calls it (the SDK exports it). The data blocks (List, Cards, the shop's
  Product grid) were removed in editor plan C9; the List and Cards starter components take a source through a
  component's `source` property, checked the same way.
- Bindings in trees (editor plan C4a): `treeTypes(fields, itemSource?)` (`sources.ts`) is the `TypeEnvironment`
  a tree saved in an entry with those fields is checked with: `entry` (in an item template, the item of `itemSource`,
  the collection it is the template for, as `sourceItemType` types it; else `fieldsExpressionType`: text, numbers, toggles, dates, rich
  text, links, images, groups and repeaters; files, relations and json fields left out; what may be empty may be
  nothing), `site` (`SITE_EXPRESSION_TYPE`: `name`, `url`) and each source's items (`sourceItemType`: its fields with
  `id` and `path`), and inside a server island `visitor` (`VISITOR_EXPRESSION_TYPE`: `signedIn`, `name`, `email`, C4b).
  `bindableValues` and `sourceItemValue` give the values that match (`shade/features/data/shared/types.ts`);
  the plugin's tree check asks for them, and checks a client island's route calls
  with `findVisitorRoute` (`shade/kernel/plugins/loader.ts`: a `user` or `public` route of a plugin that is on, with
  the type of its answer when it declares one; `visitorRouteList` lists them). The plugin SDK exports them, with `listDataSources` and `resolveDataSource`.
- Site: `pageSources` (`@shadestack/render`) finds the sources a tree reads; `site/src/lib/page.ts` fetches them with
  `shade.data` (`shade/sdk/index.ts`) and gives the items to `resolvePage`.
- API routes:
  - `GET /api/data-sources` (`apps/api/src/http/controllers/settings.ts`): sources without resolvers.
  - `GET /api/v1/content/data/:name?parameters=<json>&locale=&page=` (`apps/api/src/http/controllers/content.ts`):
    `{ items, fields }`, read token. `page` is the address of the page the items are shown on, a path on the site
    (`DataQuery`, tested in `content.test.ts`); a source's `resolve` gets it with the language
    (`DataSourceOptions`), so the website plugin's menu marks its `current` item.
- Plugins add sources through `dataSources` in their manifest (`shade/kernel/plugins/define.ts`, registered by
  `shade/kernel/plugins/loader.ts`). Example: `commerce.products` in `plugins/commerce/server/products.ts`,
  which reads published products as the system actor and hands pages a ready price (lowest variant, "vanaf" / "from"
  when variants differ), the first image and the SKU of single-variant products. See [Writing a
  plugin](https://docs.shadehq.dev/developers/plugins).
- Item pages: `shade/features/paths/server/addresses.ts` (`itemPathsOf`) and `public.ts` (`getPublicPage`,
  `listPublicPages`). Details in [Collections and
  entries](https://docs.shadehq.dev/guide/content/collections).
- No tables of its own; no hooks or events.

## Tests

- `shade/features/data/server/sources.test.ts` (Postgres): a source per public collection with its settings and
  item fields, no source for singletons; published items only, sorted, limited, in a language, defaults filling
  gaps; refused limit, sort and filter values; unknown sources; filters to `where` conditions (choices, dates with
  and without time, relations); the item shape for the site; plugin sources capped
  at 100 and gone while their plugin is off; a tree's bindings to the entry, the site and a source's items checked as
  the website plugin's check does (`validateTree`, `treeTypes`, `eachSourceIssues`), and refused for a field that isn't there, the visitor, an unknown source or settings it refuses; islands
  (the visitor in a server island, state and actions in a client island) taken, and refused for a field of the
  account that isn't allowed, state no one declared, a route no plugin has. `apps/api/src/routes/plugin-user-routes.test.ts`:
  the visitor routes listed and matched.
- The website plugin's `server/items.test.ts`: items get their page address, template pages are not in the Pages
  source.
- `plugins/commerce/server/service.test.ts`: the products source sorted by price, with formatted prices and
  SKUs, also beyond the first hundred products.
- `shade/features/ai/server/mcp/tools.test.ts`: `list_data_sources`.
- The website plugin's `e2e/editor-data.spec.ts`: a Repeat for each over a collection with formulas reading its items, and
  a template page showing the posts' fields; its site tests (`e2e/site/website.spec.ts`) the items on the built
  site.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Source names: collection sources are `collection:<slug>`; plugin sources `<plugin>.<name>` and must start with the
  plugin's name (checked when plugins load); registering a name twice, or a plugin name starting with `collection:`,
  throws. Settings validated against the source's settings form (unknown sort, limit over 100, filter value not on
  offer → `VALIDATION`). At most 100 items per request (`MAX_ITEMS`); the `parameters` query string at most 4000
  characters. Saves are checked by `eachSourceIssues`. The site calls `shade.data(source, parameters, locale, page)`
  for every page (static build, `/preview`, editor canvas, 404 page); a 404 from a source (such as a switched-off
  plugin) gives no items, any other error fails the build; items go to `resolvePage` as `sourceItemValue` makes them
  (fields, `id`, `path`). The Data tab's setting labels are edited with the standard field components. Sources use
  `publicApi.fields` only.
