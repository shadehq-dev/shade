# Collections and entries

A **collection** is a content type: pages, posts, forms or a plugin's products. Each item in a collection is
an **entry**. Collections are defined in code, either built into SHADE or shipped by a plugin. Clients do not
write their own (decision 0017). One generic list screen and one generic entry editor work for every collection,
so a new content type gets admin screens, an API, permissions and versions without extra code. How to define a
collection is covered in the developer guide, [Collections](../collections.md).

## What users can do

**Editors and admins**
- Browse a collection's entries in a table. They can search by title, filter by status and by choice or yes/no
  columns, sort by clicking column headers and page through the results.
- Create an entry, save it as a draft (an incomplete draft is fine) and publish it when it is complete.
- Unpublish a published entry. It goes off the site, and its content and history are kept.
- Delete an entry along with its whole history. This is refused while other content still refers to it.
- Select several entries and publish, unpublish or delete them in one go.
- Edit a **singleton**: a collection that holds exactly one entry, such as the navigation or the footer.
- Open an entry's history and restore an older version (see [Versions and history](versions.md)).
- Edit an entry in another site language (see [Languages](languages.md)).
- Make a page the **item template** for a collection with item pages. Each published post then gets its own
  page on the site (see [Item pages](#item-pages-posts)).

**AI users (MCP)**
- Read entries and write drafts in collections whose `ai` option allows it and whose permissions grant it.
  They never publish or delete.

**Visitors**
- See published entries only. They appear through item pages (posts), the header and footer, the Form block,
  and data blocks that list a collection (see [Data sources](data-sources.md)).

## Built-in collections

| Collection | Kind | Fields | Sidebar | Public API | `ai` |
| --- | --- | --- | --- | --- | --- |
| `pages` (Page / Pages) | list, visual editor | title, slug, SEO group, content (blocks), template for, address of the items | hidden; has its own **Pages** screen | title, slug, seo, content | off (AI uses the page tools) |
| `navigation` | singleton | menu items (max 12, each with up to 20 dropdown items), call-to-action button | **Layout** group | all fields | off |
| `footer` | singleton | columns (max 6, up to 20 links each), social links (max 10, 8 platforms), copyright (`{year}` is replaced) | **Layout** group | all fields | off |
| `posts` (Post / Posts) | list, item pages | title, slug, date, summary, image, text, SEO group | **Content** group | all fields | read + write |
| `forms` (Form / Forms) | list | name, fields (1–30), button label, message after sending, email submissions to | **Content** group | title, fields, submitLabel, successMessage (not `notify`) | off |

Definitions: `shade/features/entries/shared/builtin/`. Plugin collections are listed in the plugin's manifest.
Their slugs are prefixed with the plugin name. Today only the commerce plugin has any:
`commerce-categories` and `commerce-products` (in the **Shop** group, with item pages). A plugin's collections
only work while the plugin is on (decision 0011).

### Options that change behaviour

| Option | Effect |
| --- | --- |
| `singleton` | Exactly one entry (id `1`). There is no list screen, and it cannot be created or deleted. The row is created on first save. |
| `drafts: false` | Saves go live straight away. There are no versions, no Publish/Unpublish and no status filter. |
| `titleField` | The title shown in lists, references and history, and the field that search looks in. It defaults to the first text field. |
| `slugField` | Used to look entries up by slug in the public API, and for item page addresses. |
| `itemPages` | Every published entry gets its own page, built from a template page. Needs `slugField` and `publicApi`, and cannot be a singleton. |
| `admin.group`, `icon`, `listColumns`, `defaultSort`, `hidden`, `editor` | Sidebar group, icon, table columns, default sort, whether the collection is left out of the sidebar, and form or visual editor. |
| `access` | The default grants for the editor and ai roles (see below). |
| `publicApi` | Exposes published entries to the site build, optionally only some fields. |
| `ai` | `{ read, write }`: makes the collection available to the MCP tools. Off by default. |

## Who may do it

Each collection has five permissions, `collections.<slug>.<verb>`, registered at startup
(`registerCollectionActions` in `shade/platform/permissions.ts`).

| Action | Permission | Roles (default) |
| --- | --- | --- |
| List entries, open an entry, see history | `collections.<slug>.read` | admin; editor unless `access` says otherwise; ai only if `access.ai` grants it |
| Create an entry | `collections.<slug>.create` | same |
| Save a draft, save a translation, restore a version | `collections.<slug>.update` | same |
| Publish and unpublish | `collections.<slug>.publish` | admin, editor; ai never in practice (the MCP tools have no publish) |
| Delete | `collections.<slug>.delete` | admin, editor; ai never in practice (the MCP tools have no delete) |
| Read published entries over the public API | `collections.<slug>.read` of the read token's owner | as above |

- **admin** gets every collection permission.
- **editor** gets all five verbs when a collection has no `access`. That is the case for every built-in
  collection. Commerce sets `access` explicitly.
- **ai** gets nothing unless the collection's `access.ai` lists verbs. On top of that, the MCP tools also check
  the collection's `ai` option; `validateCollections` refuses an `ai` option without the matching `access.ai`
  grants. Posts and commerce products grant ai `read`, `create` and `update`.
- Pages also have their own `pages.*` permissions, which the Pages screens and page MCP tools use. Navigation and
  footer use `collections.navigation.*` and `collections.footer.*`.
- The **Form submissions** sidebar entry requires `collections.forms.read`.
- In the admin, the sidebar hides collections the user cannot read. The **New …**, **Save draft**, **Publish**,
  **Unpublish** and **Delete** controls follow the same permissions, and the form is read-only without
  update or create rights.

## In the admin

### Sidebar
Collections that are not `hidden` appear under their `admin.group`, for example **Content** (Posts, Forms) or
**Shop**. Collections without a group go under **Collections**. Each links to `/collections/<slug>`. Pages have
their own **Pages** entry. Navigation and footer are under **Layout**; a singleton's editor is titled with the
collection's name.

### Collection list (`/collections/<slug>`)
- Header: the plural name and a **New {name}** button (for example "New post"). The button only shows with
  create permission.
- Toolbar:
  - **Search…** looks in the title field. When there is none it is disabled ("Search is unavailable").
  - A status filter offers **Any status**, **Published** and **Draft** (only for collections with drafts).
  - Each choice or yes/no field among the list columns gets its own filter ("Any {field}", the options or Yes/No).
- Columns come from `admin.listColumns`. Without that setting they are the title, the status and **Updated**.
  - Values are formatted per field type: option labels, dates, Yes/No, link and relation summaries.
  - Status shows a **published** or **draft** badge, plus **Changes** when a published entry has unpublished changes.
  - **Updated**, **Created** and **Published** show relative times.
- Sorting: click the header of a scalar field or date column. Clicks cycle between ascending and descending.
  The default sort is the collection's `defaultSort`, or newest updated first.
- Selecting rows shows a **{n} selected** menu:
  - **Publish** works without a confirmation.
  - **Unpublish** asks for confirmation and only applies to the published entries in the selection.
  - **Delete** asks for confirmation: "Items that are still referenced elsewhere are skipped. This cannot be
    undone."
  - Each failure shows its own message, and a summary follows ("Published 3 posts").
- Empty states: "No {name} yet", or "Nothing matches" with "Try another search or filter."
- 20 entries per page, with pagination. Clicking a row opens the entry.
- Opening a singleton's list redirects to `/collections/<slug>/singleton`.

### Entry editor (`/collections/<slug>/new`, `/<id>`, `/singleton`)
- The title bar shows the entry's title, or "New {name}" for a new entry. It has a back arrow (not for singletons).
- Badges: **Unsaved**, **Unpublished changes**, or the status (**draft** / **published**).
- **Save draft** (just **Save** for collections without drafts) is enabled once something has changed. Ctrl+S
  (Cmd+S on a Mac) saves too. The first save of a new entry creates it and moves to its URL.
- **Publish** saves any unsaved changes first, then publishes the latest version. When the collection has a
  public API, the toast adds "The site will rebuild."
- The **More actions** menu has:
  - **History**, once there is a saved version.
  - **Unpublish**, when the entry is published. It asks "Unpublish this {name}?".
  - **Delete**, not for singletons. It asks: "Delete "{title}"? The entry and its whole history are deleted.
    This cannot be undone."
- The form is built from the collection's fields (`EntryForm`, one editor per field type; see
  [Fields](fields.md)). Validation errors appear next to their fields, with the toast "Check the highlighted
  fields."
- If someone else saved in the meantime, the dialog **Someone else saved this entry** offers **Reload their
  version**. That discards your unsaved changes. You can also keep editing.
- Leaving with unsaved changes asks for confirmation.
- A **Language** switch appears when the site has other languages and the collection has translatable fields
  (see [Languages](languages.md)).

The admin is in English and Dutch. The texts are in `shade/features/entries/admin/locales/{en,nl}.json`.
Collection names, groups, field labels, help texts and choices are written in English in the definitions; on a
Dutch admin they are shown from the dictionary `apps/admin/i18n/labels/nl.json` (`useLabel`, `useLabelledField`;
known issue 3.3). The same goes for block names, descriptions, variants and field labels, and for data sources. A
label that is a translation key (`commerce.settings.…`) goes through the locale files instead.
`apps/admin/scripts/labels.test.ts` fails when a core or catalog definition has a text without a Dutch entry, or
the dictionary has one that is no longer used. Fixed API error messages are translated the same way
(`apps/admin/i18n/labels/errors.nl.json`, `apps/admin/scripts/messages.test.ts`); messages with values filled in
stay English.
Collection names and field labels come from the definitions and are not translated.

## On the website

- **Posts and other item-page collections:** each published entry is a page. See [Item pages](#item-pages-posts).
- **Navigation and footer:** the published singletons drive the site's header and footer
  (`shade/features/layout/site/Header.astro`, `Footer.astro`, read via `getPublishedLayout`).
- **Forms:** the Form block shows a published form. Submissions arrive under **Form submissions**.
- **Any public collection:** data blocks (List, Cards) can list its published entries (see
  [Data sources](data-sources.md)).
- The site only ever sees published versions. Drafts and unpublished changes never reach it.

### Item pages (posts)
Decisions [0013](../decisions/0013-data-sources-and-data-blocks.md) and
[0021](../decisions/0021-posts-and-item-pages.md).

- In the page editor's page settings, **Item template** has a **Template for** choice. It lists the collections
  with item pages. Choosing one makes the page the template for that collection. **Address of the items** sets
  the path: `nieuws` gives `/nieuws/<post slug>`.
- The address is translated like a slug, for example `/en/news/<slug>`.
- One template per collection. Picking a second one gives "…is already the template for these items".
- The template page itself is not on the site. A normal page can live at `/nieuws` as the overview.
- Blocks on the template show the item's fields through bindings. Blocks inside a List on the template keep their
  bindings to the List's own items.
- The CMS builds the item page (`getPublicPage`). Its SEO comes from the item: its SEO group if it has one,
  otherwise its title, first long text and first image. Item pages appear in the page list and sitemap.
- A page published at the same path as an item wins.
- Data source items of a collection with a template carry their page `path`, so Cards link to them.
- When a published item's slug changes, the old address redirects (`followPublicPaths` runs after every publish
  in a collection with item pages).
- Previewing the template shows the newest published item.

## Rules and limits

- **Drafts vs publishing:** a draft may be incomplete. Required fields, minimum counts and the like are only
  enforced on publish. Publishing also checks that every referenced entry, media item and page still exists,
  and that images have alt text.
- Publishing needs a saved version first ("Nothing to publish yet: save first").
- **Unique fields:** a duplicate value gives a CONFLICT that names the field ("Another post already uses this
  slug"). Translated slugs are unique per language.
- **References:** a save refuses references to entries, media or pages that no longer exist. A delete is refused
  (CONFLICT, listing the referrers) while other content links to the entry. This covers relations, page links
  and links inside block trees, in working copies and published versions.
- **Concurrent edits:** a save sends the version it started from (`baseVersionId`). If that is stale, the save
  fails with a CONFLICT.
- Saving unchanged data creates no new version.
- **Singletons:** they have id `1`. Create and delete are refused, and reading one before its first save returns
  the field defaults.
- **Collections without drafts:** publish and unpublish are refused (VALIDATION). Each save requests a site
  rebuild when the collection has a public API.
- **Lists:**
  - Up to 100 per page (the admin uses 20).
  - `where` is JSON of up to 4000 characters, with the operators `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`,
    `lte`, `contains` (case-insensitive) and `exists`. Unknown fields or mismatched types are refused.
  - Search is limited to 200 characters and only looks in the title field.
  - `depth` 0–2 fills in related entries.
- **Rebuilds:** publishing, unpublishing and deleting a published entry in a collection with `publicApi`
  request a deploy.
- **Public API:** collections without `publicApi` answer NOT_FOUND, so their existence is not revealed. Only
  `publicApi.fields` are returned when set. Media and page links are resolved.
- **Languages:** filters, sort and search use the default language's text. Entries can be read in any site
  language, with the default language as fallback (see [Languages](languages.md)).
- **Definitions** are checked at startup by `validateCollections`, and the API refuses to start on errors. The
  checks cover:
  - kebab-case, unique, non-reserved slugs and camelCase field names
  - that `titleField`, `slugField`, `listColumns` and `publicApi.fields` refer to real fields
  - that `itemPages` has a slug field and `publicApi`
  - that `ai.write` comes with drafts

## For developers

- **Definitions:** `shade/features/entries/shared/define.ts` (`CollectionConfig`, `COLLECTION_VERBS`),
  `builtin/`, and `registry.ts` (`registerCollections`, `validateCollections`). Startup registration is in
  `apps/admin/server/app/content.ts`, which handles built-ins plus every catalog plugin.
- **Service:** `shade/features/entries/server/collections.ts`:
  - Admin: `listEntries`, `getEntry`, `getSingleton`, `createEntry`, `saveEntry`, `publishEntry`,
    `unpublishEntry`, `deleteEntry`, `listEntryVersions`, `getEntryVersion`, `restoreEntryVersion`.
  - Public: `listPublicEntries`, `getPublicEntry`.
  - `uncheckedEntries` (for the pages and layout facades, without the collection permission check).
  - Helpers: `model.ts` (resolved tables), `mapping.ts` (row ↔ data), `filters.ts` (where/sort/search → SQL),
    `refs.ts` (references, referrers, titles), `translations.ts`.
- **Tables:** generated per collection in `collections.generated.sql.ts` (`pnpm db:collections`). They are the
  main table (working copy), `<slug>_versions`, child, join and `_locales` tables. See
  [Collections](../collections.md).
- **Admin API** (`apps/admin/server/app/routes/admin/collections.ts`, under `/api/collections`):
  - `GET /:slug` and `POST /:slug`
  - `GET /:slug/singleton`
  - `GET`, `PUT` and `DELETE /:slug/:id`
  - `POST /:slug/:id/publish` and `POST /:slug/:id/unpublish`
  - `GET /:slug/:id/versions`, `GET /:slug/:id/versions/:versionId` and
    `POST /:slug/:id/versions/:versionId/restore`
- **Read API** (`read-api.ts`, read-scope token): `GET /api/public/collections/:slug` and
  `GET /api/public/collections/:slug/:idOrSlug` (id or slug field value, `?locale=`).
- **Admin screens:** `shade/features/entries/admin/pages/collections/[slug]/index.vue` (list) and `[id].vue`
  (editor), plus `components/EntryForm.vue`.
  - Sidebar and collection list: `apps/admin/app/composables/useCollections.ts` and `layouts/default.vue`.
  - Client-side permissions: `apps/admin/app/plugins/plugin-permissions.ts`.
- **Item templates:** `shade/features/pages/server/pages.ts` (`assertTemplateFree`) and
  `shade/features/publishing/server/items.ts` (`itemTemplates`, `itemPathsOf`). Item pages are resolved in
  `publishing/server/public.ts`.
- **MCP:** `shade/features/ai/server/mcp/collection-tools.ts` provides `list_collections`, `list_entries`,
  `get_entry`, `create_draft_entry` and `update_draft_entry`.
- **Hooks:** `onEntrySave`, `onEntryPublish`, `onEntryUnpublish`, `onEntryDelete` (run after commit).
- **Audit actions:** `collections.<slug>.create|update|publish|delete`. Unpublish is recorded as `publish` with
  the summary "Unpublished …".

## Tests

- `shade/features/entries/server/collections.test.ts` (Postgres) covers:
  - drafts vs publish validation and block tree validation
  - the concurrent-edit guard and skipping snapshots for unchanged saves
  - drafts staying off the public API, and restores
  - unique CONFLICT messages
  - lists with where, search, status, sort and pagination
  - singletons created on first save
  - delete refused while linked
  - reference and alt-text checks
  - select options
  - permissions: ai FORBIDDEN, anonymous UNAUTHORIZED, unknown collection or id NOT_FOUND
- `shade/features/entries/server/translations.test.ts` and `mapping.test.ts` (Postgres) cover per-language
  saves and row mapping.
- Unit tests:
  - `shared/registry.test.ts` checks the definition rules.
  - `shared/zod.test.ts` covers draft and publish schemas.
  - `shared/infer.test.ts`, `diff.test.ts`, `translation.test.ts` and `server/generate/plan.test.ts` cover table
    planning.
- `shade/features/publishing/server/items.test.ts` covers item pages: addresses in every language, the item's SEO,
  data source paths, template preview and one template per collection.
- `shade/features/ai/server/mcp/tools.test.ts` covers the MCP collection tools and the `ai` option.
- Playwright:
  - `e2e/tests/entries.spec.ts` edits and publishes the footer.
  - `languages.spec.ts` translates the footer.
  - `history.spec.ts` compares post versions.
  - `forms.spec.ts` and `plugins-commerce.spec.ts` create entries through the API.
- Built site: `e2e/site-tests/site.spec.ts`, "gives every post its own page from the template".

## Open points

- **Navigation and footer in the visual builder:** decision 0008 puts layout editing there; today the generic
  entry editor does it (from the sidebar's **Layout** group).
- `hidden` only removes a collection from the sidebar. `/collections/pages` still opens the generic list and
  editor for pages.
- `docs/collections.md`'s built-in table lists pages, navigation, footer and posts, but not `forms`.
- The bulk delete confirmation says referenced items "are skipped". In fact each one fails with its own error
  toast, which is close but not silent.
- **Labels of plugins outside the catalog** stay English on a Dutch admin unless the plugin uses translation keys:
  only core and catalog definitions are in the Dutch dictionary (see below).
- Search covers only the title field, and filters only cover choice and yes/no list columns. There is no
  free-form filtering in the admin.
- Planned in [the roadmap](../roadmap.md), step 14: scheduled publish/unpublish, custom roles (per-collection
  roles such as "Blog editor"), review workflows and releases.
