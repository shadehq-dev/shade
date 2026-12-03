# Entries

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Collections and entries

What [Collections and entries](https://docs.shadehq.dev/guide/content/collections) in the docs is made of in the code, and its tests.

### Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the content module’s action `content.read`
  (the editor’s, the AI’s and the system’s; a shared gate), the step `content.preview.make` and the namespace
  `collections` (`defineModulePermissions`, gathered in `shade/exports/permissions.ts`), and holds everything about
  collections’ permissions (decision 0010 points 4, 18 and 19): `registerCollectionActions`, which registers each
  collection’s actions as they come (`registerModuleActions`, named as `registers` says) with their full classes
  (`publish` and `delete` are `never-ai`, plus the definition’s `classes`), `system` on `read`, and the lift
  `{ class: 'never-ai', surface: 'mcp' }` on the delete of a collection that says `aiDeletes`; field rules
  (`FieldRules`, `fieldRulesOf`, `fieldRuleProblem`, `titleFieldOf`), entry limits (`EntryLimits`, `entryLimitOf`,
  `entryLimitProblem`, `LIMITED_VERBS`), singletons, the site’s pages and data tokens (`isDataTokenCollection`,
  `dataTokenActions`). Both conditions are read from the role’s grants through the kernel’s `conditionOf`.
- **Definitions:** `shade/features/entries/shared/define.ts` (`CollectionConfig`, `COLLECTION_VERBS`),
  `builtin/`, and `registry.ts` (`registerCollections`, `validateCollections`). Startup registration is
  `registerContentModel`, which handles built-ins plus every loaded plugin's (their tables registered by
  the plugin loader: `registerCollectionTables` in `server/model.ts`).
- **Service:** `shade/features/entries/server/collections.ts` (its exports include the two read modules' functions):
  - Admin: `listEntries`, `getEntry`, `getSingleton`, `createEntry`, `saveEntry`, `publishEntry`,
    `unpublishEntry`, `deleteEntry` (to the trash, `trash.ts`), `restoreEntryVersion`; the history is read in `versions.ts`
    (`listEntryVersions`, `getEntryVersion`).
  - Public: `listPublicEntries`, `getPublicEntry` (`published.ts`, which also has `populate`, the relations `depth`), and
    `listPublishedSummaries`, the light read for lists of addresses: id, slug, title, dates and named plain fields
    in one query per collection and language, without populate, media or links (read and publish speed RP2;
    `shade/test/features/entries/server/published.test.ts`). `publicCollectionSchemas` gives the published entry
    of each public collection an actor may read, for the OpenAPI document a read token gets (KA17, decision 0003
    point 16), from `publishedDataSchema` (`shared/zod.ts`: only `publicApi.fields`; a relation an id or the
    populated entry) and `publishedEntrySchema` (`shared/entries.ts`); `@shadestack/client`'s `shade-types` writes a
    frontend's types from it.
  - Shared by the three: `entry-rows.ts` (permission check, route id → key, an entry from its row, the language to
    read in, the row lock) and `validate.ts` (entry data, json fields, save checks, references, a free published slug).
  - `uncheckedEntries` (for the layout facade, without the collection permission check).
  - Save checks: `registerSaveCheck` (`save-checks.ts`), rules a collection's owner adds for every write (pages:
    reserved paths, item templates); the bus's `entries.entry.saved`, `.published`, `.unpublished` and `.deleted`
    with their views (`events.ts`, decision 0014; `emitEntryEvent`).
  - Field checks: `registerFieldCheck` (`field-checks.ts`, the manifest's `fieldChecks`, decision 0008 point 6a): a
    plugin's check of a json field (`check: '<plugin>:<name>'`), run by `validate.ts` on every create, save, restore and
    publish (`runFieldCheck`), with the entry's other values (`data`); the value it gives back is stored. An unknown
    check or one of a plugin that is off refuses the save. The website plugin's `website:tree` holds what core
    checked in tree fields until 7 November 2026 (components, embeds, roles, interactions, media types).
  - Links (`outside.ts`, `setEntryLinks`): content delivery registers which collections can be linked (those with
    addresses) and how linked entries' paths are found; `refs.ts` checks links exist and are linkable (the entries found held
    `FOR KEY SHARE` until the save commits, so a delete under way is waited for and then found gone), and
    `findReferrers` finds them by the entry's id (link columns `<name>_entry_id`, json fields by text).
  - Helpers: `model.ts` (resolved tables), `mapping.ts` (row ↔ data), `filters.ts` (where/sort → SQL, and the plain text filter a list uses while the search feature is off), `search-registry.ts` (a list's `search` asks the search part's index, decision 0008 point 12; the search registers itself here) and `searching.ts` (what the index reads: `readSearchSource`, `entryIdsPage`),
    `refs.ts` (references, referrers), `alt-text.ts` (the alt text rule for publishing), `title.ts` (`titleOf`), `translations.ts`.
- **Asked by other parts:** `entryBriefs(db, slug, ids?)` (`server/briefs.ts`: id, title and published version, so other parts read entries without the table); `recentEntries(ctx, limit)` (`server/recent.ts`: the entries changed last across the collections the actor may read, never one in the trash, their title only; the dashboard's "Edited lately").
  `writtenByAi(collection, versionId)` (`server/ai-versions.ts`): the condition "an AI account wrote this version", from
  `entry_ai_versions` (`ai-versions.sql.ts`), which `writeEntry` fills when the author's role is `ai` and the versions
  purge (`kept-data.ts`) empties of versions that are gone; the AI changes list and revert ask it.
- **Tables:** generated per collection in `collections.generated.sql.ts` (`pnpm db:collections`). They are the
  main table (working copy), `<slug>_versions`, child, join and `_locales` tables. A main table with drafts holds
  `<slug>_published_version` (`publishedVersionCheck`, `collection-columns.sql.ts`): a published entry always has its
  published version, so that version can't be deleted from under it either (`shade/test/features/entries/server/collection-columns.test.ts`). A collection's `indexes` may take `where`: a partial
  index over the rows whose top-level scalar fields hold those values
  (`shade/test/features/entries/server/generate/plan.test.ts`). Published reads look values up in the versions table:
  it gets every indexed or unique field and config index as a plain index, its `_locales` table `(locale, column)` for
  them, and the main table `<slug>_published_version_unique` on `published_version_id` where it is set (same test). See
  [Collections](https://docs.shadehq.dev/developers/collections).
- **Generating them** (decision 0008 point 1): the generator refuses a table, column or constraint name over
  Postgres's 63 bytes and shortens an index name that is too long with a stable hash at its end
  (`shared/plan.ts`), so the name never drifts between migrations. Core's generated file holds core's built-in
  collections only, none since forms moved to the forms plugin; the golden schema test
  (`apps/api/test/console/generate-collections.test.ts`) checks it. A plugin's collections: `shade-plugin collections`
  generates their tables with the same generator, the plugin declares them (`db.collectionTables`) and its own
  migrations create them; the loader refuses a plugin collection without its generated tables, and a slug without the
  plugin's prefix.
- **Admin API** (`apps/api/src/http/controllers/collections.ts`, under `/api/collections`):
  - `GET /:slug` and `POST /:slug`
  - `GET /:slug/singleton`
  - `GET`, `PUT` and `DELETE /:slug/:id`
  - `POST /:slug/:id/publish` and `POST /:slug/:id/unpublish`
  - `GET /:slug/:id/versions`, `GET /:slug/:id/versions/:versionId`, `GET /:slug/:id/versions/:versionId/changes` and
    `POST /:slug/:id/versions/:versionId/restore`
- **Content API** (`apps/api/src/routes/content.ts`, handlers in `apps/api/src/http/controllers/content.ts`, read-scope
  token): `GET /api/v1/content/collections/:slug` and
  `GET /api/v1/content/collections/:slug/:idOrSlug` (id or slug field value, `?locale=`).
- **Admin screens:** `shade/features/entries/admin/pages/collections/[slug]/index.vue` (list) and `[id].vue`
  (editor), plus `components/EntryForm.vue`. The editor's publish bar follows one publish state, `publishStateOf` and
  `publishButtonOf` (`shared/publish-state.ts`: new, draft, published, changed), with a busy overlay for publishing.
  - Plugins' slots (batch E4 point 3, experimental; the `admin` part, `plugin-manager/README.md`): the editor mounts
    `entryActions` next to Publish and `entryChips` in its status row (`PluginEntrySlots`, apps/admin), each given the
    entry, `canPublish` and `dirty` and loading the entry again on `changed`; the list shows `entryColumns` as badges
    from the plugin's route (asked once per page with `?collection=&ids=`) and offers their filters, which narrow the
    list through the list query's `ids` (a comma list of at most 1000 ids, `EntryListQuery`).
  - Sidebar and collection list: `apps/admin/app/composables/useCollections.ts` and `layouts/default.vue`.
  - Client-side permissions: `apps/admin/app/plugins/plugin-permissions.ts`.
- **Item templates:** the website plugin's `server/pages.ts` (its save and publish checks) and
  the website plugin's `server/paths.ts` (`itemTemplates`) and `shade/features/paths/server/addresses.ts` (`itemPathsOf`). Item pages are resolved in
  the website plugin's `server/read.ts` (`getPublicPage`).
- **MCP:** `shade/features/ai/server/mcp/collection-tools.ts` provides `list_collections`, `list_entries`,
  `get_entry`, `create_draft_entry` and `update_draft_entry`.
- **Events:** `entries.entry.saved`, `.published`, `.unpublished` and `.deleted` (`server/events.ts`, decision 0014),
  which a plugin hears in `on` (with the `subscribe` capability), durably, on the worker, as the plugin; their full view
  is `{ collection, entry }`, the entry at its version, or `entry: null` once that version is purged; `.deleted` when an
  entry goes to the trash, below.
- **Audit actions:** `collections.<slug>.create|update|restore|publish|unpublish`, and the trash's (below).
- **An instance's export** (decision 0007 point 11): `server/export-rows.ts`, `collectionSchemaOf` (a collection's declaration as JSON) and `exportEntriesPage(db, slug, after, limit)` (entries by id: the published data, or the working copy, with the draft only when it differs, and each language's translations as stored). No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.
- **A content export's import** (decision 0007 point 11.12): `server/import-rows.ts`, `importEntryShell` (pass 1: the row with its id and times, relations empty) and `importEntryContent` (pass 2: the working copy whole, every language, and with drafts the published version and the draft as versions, status and times as exported), in the import's transaction. Each checks the collection's `create` and runs the schema, json checks and reference checks of a save; no audit entry or hook per entry. Tested in `shade/test/features/instance-export/server/import.test.ts`.

### Tests

- `shade/test/features/entries/server/collections.test.ts` (Postgres) covers:
  - drafts vs publish validation, and a json field stored as its check gives it back
  - the concurrent-edit guard and skipping snapshots for unchanged saves
  - drafts staying off the public API, and restores
  - unique CONFLICT messages
  - lists with where, search, status, sort and pagination
  - singletons created on first save
  - delete refused while linked
  - reference and alt-text checks
  - select options
  - permissions: ai FORBIDDEN, anonymous UNAUTHORIZED, unknown collection or id NOT_FOUND
- `shade/test/features/entries/server/field-checks.test.ts` (Postgres) covers json fields: the fixture's check on
  create, save, restore and publish (normalised values stored, in a repeater too, the stored value it reads), issues
  refused under the field's path, media inside the value, an unknown check and a switched-off plugin's refused, and
  the `fieldChecks` part's own checks (settings and data source parameters hold none).
- `shade/test/features/entries/server/translations.test.ts` and `mapping.test.ts` (Postgres) cover per-language
  saves and row mapping.
- Unit tests:
  - `shade/test/features/entries/shared/registry.test.ts` checks the definition rules.
  - `shade/test/features/entries/shared/zod.test.ts` covers draft and publish schemas.
  - `shade/test/features/entries/shared/infer.test.ts`, `translation.test.ts` and `shade/test/features/entries/server/generate/plan.test.ts` cover table planning;
    `shade/test/features/entries/server/diff.test.ts` the comparison of versions.
- The website plugin's (`shade-plugin-website`) `test/server/items.test.ts` covers item pages: addresses in every language, the item's SEO,
  data source paths, template preview and one template per collection.
- `shade/test/features/ai/server/mcp/tools.test.ts` covers the MCP collection tools and the `ai` option.
- Playwright:
  - `e2e/tests/entries.spec.ts` edits and publishes the footer; the editor's title bar with a long title between 576
    and 896 px of editor (labels give way, the title keeps 160 px) and the status placed from the first render.
  - `languages.spec.ts` translates the footer.
  - `history.spec.ts` compares page and card versions.
  - `commerce's `e2e/commerce.spec.ts`` creates entries through the API.
- Built site: `site/e2e/site.spec.ts`, "gives every post its own page from the template".

**By design**: labels of plugins outside the catalog stay English on a Dutch admin unless the plugin uses
translation keys; only core and catalog definitions are in the Dutch dictionary (see above). List filters cover
choice and yes/no columns (a select each) and date and number columns (a range each); search is the full-text search of
the [search part](../search/README.md): every field that holds text, best match first.

Scheduled publish and unpublish, review requests and releases are the editorial plugin's (`shade-plugin-editorial`); custom roles (per-collection roles such as "Blog editor") in
[Accounts](../team/README.md).

## Drafts, publishing and history

What [Drafts, publishing and version history](https://docs.shadehq.dev/guide/content/versions) in the docs is made of in the code, and its tests.

### Code

- **Collection service** `shade/features/entries/server/collections.ts`: `saveEntry` (→ `save`, `saveLanguage`,
  `saveData`), `publishEntry`, `unpublishEntry`, `restoreEntryVersion`; `versions.ts`: `listEntryVersions`,
  `getEntryVersion` (with `locale`), `compareEntryVersions` (with `since` and `locale`). Snapshots: `writeEntry` / `insertSnapshot`. `uncheckedEntries` gives `list`, `create`, `save`, `publish`, `unpublish`, `remove`
  and `restore` without the `collections.*` check, for the layout facade.
- **The plugins' cache**: an immediate subscriber of the entry events (`server/events.ts`, `cache.entries`) clears the
  tags `collection:<slug>` and `entry:<slug>:<id>` of the plugins' cache (`../cache/README.md`) right after the commit.
- **Pages** are the website plugin's collection (decision 0012): its `server/pages.ts` has typed views over the same
  checked collection service.
- **Schemas**: `SaveEntryInput`, `PublishEntryInput`, `EntryVersion`, `EntryVersionSummary`
  (`shade/features/entries/shared/entries.ts`).
- **Comparison**: `diffEntryData` (`shade/features/entries/server/diff.ts`, field by field, groups descended), run on
  the server by `compareEntryVersions`. A json field lists its changes as the plugin checking it describes them (its
  check's `changes`, `describeValueChanges` in `field-checks.ts`; the website plugin's pages node by node): plain
  data (`ValueChanges`, `shade/features/entries/shared/diff.ts`) that `ValueChangeList.vue` shows in the history
  and AI changes. A field whose check has no `changes`, or whose plugin is off, changes as a whole. Core never
  reads the value's shape. The website plugin lists a page's tree node by node with `summarizeChanges` of
  `@shadestack/tree` (on `diffTrees`): added, removed (a subtree once, by its top node), moved and changed with the
  fields, each with the node's first words; at most 200, the rest counted.
- **Admin**: `shade/features/entries/admin/pages/collections/[slug]/[id].vue`,
  `shade/features/entries/admin/components/EditorVersionHistory.vue`, `FieldChangeList.vue` and `ValueChangeList.vue`
  (also used by the AI changes). Texts: `entries.history.*`, `entries.changes.*`, `entries.edit.*`.
- **API routes** (`apps/api/src/http/controllers/collections.ts`):

| Method and path | Service |
| --- | --- |
| `PUT /api/collections/:slug/:id` | `saveEntry` (with `locale`: one language) |
| `POST /api/collections/:slug/:id/publish`, `/unpublish` | `publishEntry`, `unpublishEntry` |
| `GET /api/collections/:slug/:id/versions`, `/versions/:versionId?locale=` | `listEntryVersions`, `getEntryVersion` |
| `GET /api/collections/:slug/:id/versions/:versionId/changes?since=&locale=` | `compareEntryVersions` |
| `POST /api/collections/:slug/:id/versions/:versionId/restore` | `restoreEntryVersion` |

- **Tables**: per collection with drafts, `<slug>` (`latest_version_id`, `published_version_id`, `status`,
  `published_at`) and `<slug>_versions` (`parent_id`, `version_note`, `version_author_id`, `version_created_at`),
  with mirrored child, join and translation tables. Pages: `pages`, `pages_versions`. See
  [Collections](https://docs.shadehq.dev/developers/collections).
- **Audit entries** (in the same transaction): `collections.<slug>.create` / `.update` with the `versionId`
  (plus `locale` for a language save), `collections.<slug>.restore` with `restoredFrom` for a restore,
  `collections.<slug>.publish` with the `versionId` (and the note) for publish, and `collections.<slug>.unpublish`
  for unpublish. Pages are audited as
  `collections.website-pages.*`.
- **Events** (decision 0014): `entries.entry.saved`, `.published` and `.unpublished`, which plugins hear in `on`, an
  untrusted plugin's in their ids view, through its sandbox. Only when something changed.
- **Rebuilds**: asked for from the entries' events by publishing (`content-delivery/server/rebuild-events.ts`, decision
  0014): publish, unpublish, delete of a live entry and every change of a collection without drafts, when the
  collection has `publicApi`. The events carry `change` (`create`, `update`, `restore`) for the reason.
- **Publishing several at once** (batch E4 point 1; `@shadestack/plugin-sdk/server`, experimental): `publishMany(ctx,
  items, { note, around })` (`server/publish-many.ts`). Each publish item's prechecks run first (`precheckPublish`),
  then one transaction (`inTransaction`) runs `around(tx, publish)`: the caller locks and checks its own rows, calls
  `publish()` and writes its outcome. `publish()` runs every item as a savepoint through `deferredContext`
  (`server/deferred.ts`: the rebuilds wait for the commit), skipping what is already in the wanted state; any failure
  throws VALIDATION `entries.errors.nothingPublished` with one issue per failing item (`path` its `key`, the message
  `<title>: <reason>`, `reasonOf` in `server/failure-reason.ts`), so nothing goes live. Each item's permission is its
  publish service's, as the actor. The editorial plugin's releases, schedules and review approvals publish through it. Tested in
  `shade/test/features/entries/server/publish-many.test.ts` (and the plugin's tests).
- **Versions waiting to be published** (batch E4 point 2): `server/waiting.ts` keeps who waits for which versions, by
  plugin: trusted plugins say so with the manifest's `keptVersions` (`server/manifest.ts`,
  experimental: `{ tables, versions }`, `versions(db, collection, entryId?)` giving a select of one column of lowercase
  version ids and `tables` the plugin's own tables it reads, which row-level security opens to content for select,
  since the purge runs the query as content; `kernel/plugins/row-tables.ts`). `keptVersionsQuery`
  unions them for the versions' retention (`server/kept-data.ts`, inside its DELETE); `versionsAwaitingPublish(db, collection,
  id)` (SDK) lists them for one entry. Keeping a version only while it is the latest is the owner's
  (`lockLatestVersion`, SDK, experimental: the version read again `FOR SHARE`, against a save's `FOR UPDATE`; CONFLICT
  when a save came in between).
- **Publish prechecks** (decision 0008 point 19): a plugin's slow publish check is an entry of the manifest's
  `publishPrechecks`, run on the version being published before the publish's transaction (`publishMany`'s: before
  its one transaction); its result reaches the save checks as `entry.prechecked`, and in the transaction core
  refuses with CONFLICT when the entry was saved meanwhile, unless the publish named a version by id. Tested in `shade/test/features/entries/server/waiting.test.ts` and
  `shade/test/features/retention/server/retention.test.ts`.

### Tests

- `shade/test/features/entries/server/collections.test.ts` (Postgres): incomplete drafts but complete publishes; the
  conflict guard and no snapshot for unchanged saves; drafts kept off the public API until published; restore as a
  new version with a "Restored from" note; what changed between two versions, and from nothing; unpublish
  idempotent with one rebuild.
- The collection tests run on the `entry-probe` fixture's pages and posts (core has no built-in collection since decision 0002 point 3).
- `shade/test/features/entries/server/translations.test.ts` (Postgres): snapshots hold every language, and restoring
  brings them all back.
- `shade/test/features/ai/server/ai-changes.test.ts` (Postgres): AI versions listed and reverted as a new version.
- `shade/test/features/entries/server/diff.test.ts` (unit): the field comparison, and a json field's as its check describes
  it (as a whole without one, or when its plugin is off; a description in another shape fails). The website plugin's
  `test/server/changes.test.ts`: a page's tree node by node.
- `e2e/tests/history.spec.ts` (Playwright): "Changes since this version" for an entry (field by field, "SEO › SEO
  title") and the fixture's card as its check describes it (the newest version has no comparison and outlines
  what its card holds).
- The website plugin's `e2e/editor-arranging.spec.ts` (Playwright): a save reaches "Page saved as a new draft" and the draft
  is stored; `e2e/editor-canvas.spec.ts`: publish refused with the problem element shown, then published.
- `e2e/tests/entries.spec.ts` also: the conflict dialog, with drafts (overwrite with mine) and without (reload theirs).
- Not covered by an e2e test: Restore in the panel, unpublish.
- shade-frontend's `packages/tree/test/diff.test.ts`: adding or removing a node moves no other; into another parent is a move.
- `collections.test.ts` also: restoring the newest version adds nothing.
- `pages.test.ts` also: the publish note in the audit log.
- `retention.test.ts`: old versions go, the latest and the published one stay, and so do those a plugin waits to publish
  (its `keptVersions`), also one it took while the purge ran.
- `e2e/tests/entries.spec.ts`: "offers to overwrite when someone else saved the entry meanwhile".

Scheduled publish and unpublish, review requests and releases are the editorial plugin's (`shade-plugin-editorial`).

## Languages

What [Languages](https://docs.shadehq.dev/guide/content/languages) in the docs is made of in the code, and its tests.

### Code

- **Settings**: `shade/features/settings/shared/settings.ts` (`LanguageCode`, `Languages`),
  `shade/features/settings/server/settings.ts` (`updateSettings` guard, `readLanguages`, `getLanguages`; an older
  single `locale` setting is read as the default language). The setting is `languages: { default, others: [{ code,
  visible }] }`; the default language is fixed once the references registry's `hasContent` finds content. Admin: `apps/admin/app/pages/settings.vue` (an empty
  translation entry counts as no change, so the screen doesn't ask before leaving when nothing was typed;
  `e2e/tests/unsaved.spec.ts` runs with a second language), `settings/admin/composables/useLanguages.ts` (shared
  state, `nameOf` via `Intl.DisplayNames`).
- **Translatability**: `translatable` on field types (`shade/fields/<kind>/shared.ts`) and on fields
  (`shade/fields/base.ts`); `isTranslatable`, `hasTranslatable`, `holdsTranslatable` in `shade/fields/shared.ts`.
- **Storage**: every table with translatable columns (main, versions, repeater item tables) has a
  `<table>_locales` table (`parent_id`, `locale`, one nullable column per translatable field), generated in
  `shade/features/entries/server/collections.generated.sql.ts` (for example `pages_locales`,
  `pages_versions_locales`, `navigation_items_locales`). A json field is one value (a website page's tree keeps every
  language in its own texts), so it has no `_locales` column. Media: `media_locales` in
  `shade/features/media/server/media.sql.ts`.
- **Reading and writing**: `shade/features/entries/server/translations.ts` (`loadTranslations`,
  `writeTranslations`, `applyTranslation` with the `missing` paths, `translationSchema`, `cleanTranslation`).
  `shade/features/entries/server/`: `entry-rows.ts` (`languageOf`), `collections.ts` (`saveLanguage`, snapshots
  with every language, `insertSnapshot`), `published.ts` (`translatePublished`, translated slug lookup in
  `getPublicEntry`).
- **Editor side**: the language switch is the editor's `?language=<code>` query;
  `shade/features/entries/shared/translation.ts` (`toTranslation`: what the editor sends);
  `entries/admin/pages/collections/[slug]/[id].vue`;
  `apps/admin/app/components/field/FieldRenderer.vue` (locks and hints); `shade/fields/repeater/admin` (fixed
  items).
- **Public side**: `shade/features/paths/server/addresses.ts` (`pathOf`, `languagesOf`), `publicLanguage` in the
  collection service; the website plugin's `server/paths.ts` (`pathIndex`, `pathIn`, item addresses per language),
  `server/read.ts` (alternates, previews with hidden languages) and `server/layout.ts` (the layout in a language). Site: `site/src/pages/[...slug].astro`,
  `site/src/layouts/Base.astro` (`lang`, `hreflang`), the starting header's language switch (`layoutStarter` in the website plugin's `server/starters.ts`, `page.languages`),
  `site/src/pages/sitemap.xml.ts`, `site/src/lib/shade.ts`.
- **API** (`locale` query or body field, max 10 characters):
  - `GET /api/languages`
  - `GET /api/collections/:slug/:id?locale=`, `GET /api/collections/:slug/singleton?locale=`,
    `PUT /api/collections/:slug/:id` with `locale` in the body,
    `GET /api/collections/:slug/:id/versions/:versionId?locale=`
  - The website plugin's `POST /api/plugins/website/pages/:id/preview` with `locale`
  - Content API: `GET /api/v1/content/site`, `/media`, `/data/:name`, `/collections/:slug`,
    `/collections/:slug/:idOrSlug` and the website plugin's `/api/v1/content/website/pages/by-slug`, each with
    `?locale=`. `GET /api/v1/content/website/pages` returns one summary per page per visible language (`locale`,
    `slug`, `path`).
  - The SDK (`shade/sdk/index.ts`) passes `locale` on `site`, `page`, `media`, `data` and collection reads.
- **Events**: `entries.entry.saved` is written after a language save too, its full view the entry in that language.
- **Out-of-date translations** (decision 0008 point 7.1) are the editorial plugin's (`shade-plugin-editorial`, batch E4): core keeps no
  translation state. The entry editor shows a plugin's panel, chip and actions (`panels`, `entryChips`, `entryActions`), and the
  list a plugin's columns (`entryColumns`), for that.

### Tests

- `shade/test/features/settings/server/settings.languages.test.ts` (Postgres): starts Dutch-only and every role can read the
  languages; adding languages, hidden until visible, each once, bad codes refused; an old `locale` setting is
  read; the default language is fixed once there is content.
- `shade/test/features/entries/server/translations.test.ts` (Postgres): reading in a language with fallbacks and
  `missing`; translated slugs unique per language; only translatable text accepted (and page versions in a language); repeater translations follow their items on
  reorder and disappear with them; snapshots hold every language and restores bring them back.
- `shade/test/features/entries/shared/translation.test.ts` (unit): `toTranslation` sends translatable text only,
  leaves untouched fallbacks out, and skips unsaved repeater items.
- The website plugin's (`shade-plugin-website`) `test/server/read.test.ts`: pages in every visible language with translated slugs; a page resolved
  in a language (text, SEO, alt, links, alternates); site data per language without hidden languages; public entries
  by translated slug; previews of hidden languages.
- `shade/test/features/media/server/media.test.ts`: alt text per language (remove with empty, ai allowed, unknown
  codes refused). The website plugin's `redirects.test.ts`: redirects for a changed translated slug; its `items.test.ts` and
  `shade/test/features/data/server/sources.test.ts`: item pages and data source items in every language.
- `e2e/tests/languages.spec.ts` (Playwright): adding a language that is being prepared in Settings; translating a
  singleton in the entry editor; a form's choices line by line.
- `site/e2e/site.spec.ts`: the built site serves `/en` with English text, alt text, links, fallbacks,
  `hreflang` and a sitemap with every language; search per language.
- `e2e/tests/i18n.spec.ts`: the admin follows the browser's language (Dutch) and switches to English from the
  user menu, kept after reload. `apps/admin/test/checks/locales.test.ts`: locale files complete and matching.

#### Text view

The old page editor's **Text view** (`EditorTextView.vue`) went with it (decision 0012); the new editor will have one.
What it did, for reference: It opens every text of the page in one
list: the page's title and SEO text, then each block's text fields and the texts of its repeater items (the
blocks are gone since editor plan C9), in page order. The default language's text is on the left and the translation on the right, and texts not translated yet
are marked, with a count at the top. Edits go through the editor like any other, so they autosave and can be undone.
- `shade/test/features/entries/server/translations.test.ts` also: a removed language's text comes back with the
  language, after an edit in the default language.

## Who else has an entry open

Its own feature since 15 November 2026: `features/presence` (its README). Entries gives it one service,
`server/last-save.ts`: `entryLastSave(ctx, slug, id)`, the collection's `read` action, NOT_FOUND for an entry that doesn't
exist or is in the trash (a singleton not saved yet is there), and the entry's key with who saved it last. The editor,
`pages/collections/[slug]/[id].vue`, never imports presence: it shows the parts core features declare in their
`admin/entry-editor.ts` (`EntryEditorPart`, `apps/admin/app/utils/entry-editor-parts.ts`, gathered by
`apps/admin/modules/shade-modules.ts` in `#build/shade-entry-editor.mjs`) in the header, next to Publish and above the
form, each with the editor's context (`EntryEditorContext`: the collection, the entry's id, the language, a count of the
versions shown, `save` and `reload`). Presence's are its initials and its notice that another member saved; content
delivery's is Preview.

## Field rules

What a custom role's field rules (decision 0010 point 18; [Field rules](https://docs.shadehq.dev/guide/people-and-security/team#field-rules) in the docs)
do to entries, in the code, and its tests.

### Code

- `server/field-rules.ts`: `fieldGuardOf(ctx, model)` (the actor's hidden and locked top-level fields, from the
  `fieldRulesOf`, `shared/permissions.ts`), `shown` and `withoutHidden` (reads), `visibleModel` (what a list filters, sorts and
  searches on), `fillLocked` and `keepLocked` (a save or create: locked fields left out are filled in from what is
  stored or the defaults; a read-only one sent changed, or a hidden one sent at all, is VALIDATION
  `entries.errors.fieldReadOnly` / `fieldHidden`), `keptAs` and `keptTranslations` (the write and a restore take the
  locked fields from the locked row, in every language).
- Applied in `collections.ts` (list, get, singleton, create, save, a language's save, restore, publish and unpublish's
  answers; a list with a hidden field searches with its own text filter, `searchSql`, not the index), `versions.ts`
  (`getEntryVersion` with its translations, `compareEntryVersions`) and `published.ts` (`populate` of working
  copies). The content API's reads never apply them.
- Admin: `admin/composables/useFieldRules.ts` (the signed-in member's rules, `withoutLocked` for what a save sends);
  the editor passes them to `EntryForm` and `FieldForm` (`access`: hidden left out, read only disabled with a note
  in `FieldRenderer`); the list has no column for a hidden field.

### Tests

- `shade/test/features/entries/server/field-rules.test.ts` (Postgres): hidden fields out of lists, entries, versions
  and their translations, comparisons and related entries; `where`, `sort` and search; saves and creates keeping
  locked fields and refusing changes, in another language too; a restore keeping them; publish and unpublish; a data
  token within its owner's rules.
- `shade/test/features/search/server/search.test.ts`: "never finds an entry by a field the team member's role hides".
- `e2e/tests/field-rules.spec.ts`: the Roles screen sets a field Hidden and another Read only; a member with the role
  doesn't see the first, sees the second disabled, saves, and the API refuses changing the read-only one.

## Entry groups and entry limits

What team groups and a custom role's entry limits (decision 0010 point 19;
[Which entries](https://docs.shadehq.dev/guide/people-and-security/team#which-entries) in the docs) do to entries, in
the code, and its tests.

### Code

- `server/entry-groups.sql.ts`: `entry_groups (collection, entry_id, group_id)`, one table for every collection (a
  plugin's too), cascading with the group, keyed as the trash keys its entries.
- `server/entry-groups.ts`: `copyCreatorGroups` (a create, in its transaction: the creator's groups as they are, for
  the team member behind the actor or the token; none for the system, a plugin or a service), `assertWithinLimit`
  (FORBIDDEN `entries.errors.onlyOwn` / `onlyGroup` for an entry outside the actor's limit, on the row the caller
  locked, through the kernel's `canOnEntry`), `limitedIds` and `markLimited` (`meta.limited` on lists and entries),
  `assertMayChangeEntry` (for one entry another part acts on, through the front door), `getEntryGroups` and
  `setEntryGroups` (`team.manage`, audited `collections.<slug>.groups`; `GET`/`PUT /api/collections/:slug/:id/groups`,
  session only), `forgetEntryGroups` (deleting forever) and the plugin-owned data `entry-groups`.
- Checked in `collections.ts` (save, a language's save, restore, publish with its prechecks, unpublish) and `trash.ts`
  (trash, restore, delete forever; `listTrash` marks `limited`, `emptyTrash` keeps what is refused). Singletons have
  neither groups nor limits.
- Admin: the list shows a lock (`entry-limited`) and counts a bulk action's refusals in one message; the editor shows a
  note and offers no change (`verb` in `[id].vue`); `admin/components/EntryGroups.vue` for admins; the Trash screen
  turns a limited entry's actions off.

### Tests

- `shade/test/features/entries/server/entry-limits.test.ts` (Postgres): groups copied on create (tokens too, never
  the system or a plugin, and only the groups the creator is in then); own, group and all for saving, publishing,
  unpublishing, deleting and restoring from the trash, restoring a version and deleting forever; `meta.limited` in
  lists and entries; a bulk publish with mixed results and a `publishMany` of someone else's entry; tokens; admins, plain editors and the AI unaffected; an admin changing an entry's groups; a deleted group; an entry deleted forever.
- `shade/test/kernel/permissions.test.ts`, "entry limits of custom roles": `canOnEntry`, `entryLimitOf`,
  `entryLimitProblem`; "actions a module registers as they come": the lift, which no plugin may declare.
- `e2e/tests/entry-limits.spec.ts`: an admin makes a group and a role limited to "Their group’s entries" and puts a
  post in the group; a member of another group views it, locked, and the API refuses a save; a member of the group
  saves it.

## The trash

What [Trash](https://docs.shadehq.dev/guide/content/trash) in the docs is made of in the code, and its tests (decision 0008
point 14).

### Code

- **Table:** `server/trash.sql.ts`, `entry_trash (collection, entry_id, title, deleted_at, deleted_by)`:
  an entry is in the trash while it has a row here; its own rows stay in its collection's tables.
- **Reads:** `entry-rows.ts`: `notTrashed(model)` (and `notInTrash(collection, id)`, the plugin SDK's) is in every read
  of a collection but the trash's own (saves and publishes find it gone, so a schedule or a release fails on it as on
  a deleted entry; lists, gets, versions, `entryBriefs`, `readPublished` for collections without
  drafts, `readSearchSource` and `entryIdsPage`, `exportEntriesPage`, `lockLatestVersion`); `lockRow` locks the row and
  then reads the trash in a statement of its own (`trashedIds`, the SDK's `trashedEntryIds`), so a trash that committed
  while it waited is seen. `refs.ts`: a reference to a trashed entry is missing (`existing`), `findReferrers` leaves
  out referrers in the trash unless `{ trashed: true }` (then named "(in the trash)"), and the media users it answers
  are marked `trashed`.
- **Service:** `server/trash.ts`: `deleteEntry` (moves to the trash: unpublishes, keeps the title, rebuilds when live;
  `entries.entry.deleted`, so paths forget its addresses, reviews are withdrawn and search drops it; deleting forever
  fires nothing), `restoreEntry` (back as a draft; refused while it uses something in
  the trash; `entries.entry.saved`), `purgeEntry` (deletes forever; refused while anything uses it),
  and, for the trash feature (`features/trash`, which has the Trash screen, "Empty trash" and retention's `trash` kind),
  `trashedEntries` (the newest of the given collections, and how many), `limitedTrashedEntries` (those the actor's
  entry limit leaves out) and `purgeExpiredEntries` (retention: again while a pass deletes something, one used only by
  another expired one goes once that one has, each in a savepoint; a collection not loaded keeps its trash). Media's own
  part is in `features/media/server/trash.ts`.
- **Unique values:** `collections.ts` writes the row in a savepoint, so a unique violation can still ask whether the
  value's holder is in the trash (`uniqueConflictIn`, `entries.errors.uniqueInTrash`).
- **Plugins:** a plugin's entries in the trash are backed up and forgotten with it on uninstall
  (`registerPluginOwnedData`, key `trash`).
- **Audit actions:** `collections.<slug>.trash`, `collections.<slug>.untrash`, `collections.<slug>.purge`.
- **Admin API** (`apps/api/src/http/controllers/trash.ts`, under `/api/trash`): `POST /entries/:slug/:id/restore` and
  `DELETE /entries/:slug/:id`; the list and emptying are the trash feature's.
- **Admin screens:** Undo in the toast after a delete in `pages/collections/[slug]/[id].vue` and the list's bulk delete
  (`useUndoToast`); the Trash screen is the trash feature's.

### Tests

- `shade/test/features/entries/server/trash.test.ts` (Postgres): off every read and back as a draft with its versions,
  events and audit; a trashed slug named on a clash; what uses what (trash, restore, delete forever, a save's link); an
  entry without drafts back live; a plugin's trash backed up and forgotten on uninstall.
- `collections.test.ts`: "refuses a link to a page whose delete is under way, rather than linking to a page in the trash
  (concurrency pass)".
- `apps/api/test/sweep/access-table.ts`: the `/api/trash` routes.
- `e2e/tests/trash.spec.ts`: Undo after deleting a post and a media item; Restore, Delete forever and Empty trash.
- The website plugin: `test/server/parts.test.ts`, `components.test.ts`, `items.test.ts` and `styles.test.ts` (a
  default part, the canvas's host page, a template and local styles while in the trash).

## What the import plugin builds on

Importing entries into one collection, and the entries CSV, are the official `import` plugin's
(`shadehq-dev/shade-plugin-import`, decision 0008 point 15; batch E5). What it uses of the entry engine is in the SDK
(experimental):

### Code

- **Values:** each field type's `fromText` and `toText` (`fields/<kind>/server.ts`, `ServerFieldType`): how a CSV cell
  becomes its value and how a value is written in one; a type without them takes JSON only. `fieldFromText` and
  `fieldToText` in `server/import-support.ts` ask them. SHADE's CSV dialect, the one its exports write: UTF-8, an
  optional byte order mark, a header row, commas, RFC 4180 quotes with newlines in cells, CRLF or LF, and the `'`
  before a value a spreadsheet would take for a formula taken off again. Cells: numbers with a dot for decimals, money
  in euros (cents in JSON, as in the API), yes or no as `true`/`false`, `yes`/`no`, `ja`/`nee` or `1`/`0`, dates as the
  API takes them, an empty cell no value; a relation by id or by its collection's slug, a file or image by id or by its
  file name (not found, or found twice, is the row's error). Groups, repeaters, many relations, emails, rich text,
  links and json take no cell.
- **Checks:** `collections.ts`: `checkEntryWrite` (a create or a save checked as `createEntry` and `saveEntry` make it,
  writing nothing, an update within the role's entry limit too, `assertWithinLimit`; they share `createdData`,
  `savedData` and `languageText`; `uniqueIssues` names a value another entry holds, the trash's with
  `entries.errors.uniqueInTrash`).
- **Lookups:** `server/import-support.ts`: `findEntriesBySlug` (outside the trash, a language's slugs first),
  `getEntryText` (one language's stored text, the role's hidden fields left out), `entryTitle` and `roomForEntries`
  (how many new entries the entries limit leaves room for, and the refusal past it). Files by name: media's
  `mediaIdsByFilename`.

### Tests

- `shade/test/features/entries/server/import-support.test.ts` (Postgres): a cell's text and back for every field type
  that takes one; entries by slug, in a language and outside the trash; a language's text; the room left.
- The plugin's own tests: `test/server/import.test.ts`, `export.test.ts` and `file.test.ts` in shade-plugin-import.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Collection options and their effects: `singleton` (exactly one entry, id `1`; no list screen; create and delete
  refused; the row is created on first save; reading one before its first save returns the field defaults; opening its
  list redirects to `/collections/<slug>/singleton`), `drafts: false` (saves live at once, no versions, no
  publish/unpublish (refused with VALIDATION), no status filter; each save requests a rebuild when the collection has
  `publicApi`), `titleField` (defaults to the first text field), `slugField` (slug lookups in the public API, item page
  addresses), `itemPages` (needs `slugField` and `publicApi`, not a singleton), `admin.group` (in Content), `section` (one of the sidebar's sections instead), `icon`, `listColumns`,
  `defaultSort`, `hidden`, `editor`, `editorRoute` (a plugin's own admin path for the entry, `:id` for its id; where
  `useEditorUrl` leads, for AI changes, the dashboard and media usage), `access` (default grants for editor and ai), `publicApi` (optionally `fields`;
  filters, search and sort through the public API work on those fields only), `ai: { read, write }` (MCP tools; off by
  default).
- Collection permissions `collections.<slug>.<verb>` are registered at startup by `registerCollectionActions` in
  `shared/permissions.ts`, a plugin's collection's as that plugin's (`plugin`: refused while it is off, decision 0010
  point 7); editor gets all five verbs when a collection has no `access`; ai gets only
  `access.ai`; the MCP tools also check the collection's `ai` option, and `validateCollections` refuses an `ai` option
  without the matching `access.ai` grants. Reading published entries over the public API checks
  `collections.<slug>.read` of the read token's owner.
- Admin routes of the collection screens: list `/collections/<slug>`, editor `/collections/<slug>/new`,
  `/collections/<slug>/<id>`, `/collections/<slug>/singleton`; columns from `admin.listColumns` (default title, status,
  updated); default sort `defaultSort` or `-updatedAt`; the form is `EntryForm` (one editor per field type).
- Admin texts: `shade/features/entries/admin/locales/{en,nl}.json`. Definition texts (collection names, groups, field
  labels, help texts, choices; also data sources) are English in the definitions and shown on a Dutch admin from the
  defining feature's `admin/locales/labels.nl.json` (`useLabel`, `useLabelledField`); a label that is a translation key
  (`commerce.settings.…`) goes through the locale files instead. `apps/admin/test/checks/labels.test.ts` fails when a core
  definition has a text without a Dutch entry, or the dictionary has one no longer used; a plugin keeps its own Dutch
  labels, checked with `checkPluginTexts`. Every API error message carries a key (decision 0003 point 19) and the admin shows it
  by that key's admin text, with values (`{item} not found`); `apps/admin/test/checks/messages.test.ts` fails on a message
  without a key or a key without its texts.
- Item pages: the website plugin builds them in `getPublicPage` (`server/read.ts`); data source items of a collection with a template carry their
  `path`; when a published item's slug changes, `followPublicPaths` runs after every publish in a collection with item
  pages and leaves a redirect.
- Entry rules in API terms: duplicate unique value → CONFLICT naming the field; delete refused with CONFLICT listing
  the referrers (relations, links, links in trees; working copies and published versions); a save sends `baseVersionId`
  and a stale one fails with CONFLICT.
- List queries (admin and public API): up to 100 per page (the admin uses 20); `where` is JSON of up to 4000 characters
  with operators `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `contains` (case-insensitive) and `exists`, unknown
  fields or mismatched types refused; search at most 200 characters, full-text over all the text of the entry (the index of
  the search part; the default language in the admin, the language asked for on the public API); `depth` 0–2 fills in related entries only of collections the caller may read (on the public
  API: with `publicApi`, only its `fields`), others stay ids.
- Public API: collections without `publicApi` answer NOT_FOUND (existence not revealed); only `publicApi.fields`
  returned when set; media and links (to pages and item pages) resolved. Publishing, unpublishing and deleting a
  published entry in a collection with `publicApi` request a rebuild.
- `validateCollections` checks at startup (the API refuses to start on errors): kebab-case, unique, non-reserved slugs;
  camelCase field names; `titleField`, `slugField`, `listColumns` and `publicApi.fields` refer to real fields;
  `itemPages` has a slug field and `publicApi`; `admin.section` is one of `NAV_SECTIONS`; `ai.write` comes with drafts.
- Conflict guard: every save and restore sends `baseVersionId` (the version the editor started from; `null` only before
  the first version); the service locks the row and compares it with `latest_version_id`; if they differ: 409 CONFLICT
  "This page was changed by someone else. Reload to see their changes." The MCP collection tools take `baseVersionId`
  from the AI; the MCP page tools use the draft they loaded just before saving. Unchanged saves (data equal to the
  working copy) add no version and return the latest. Collections without drafts have no versions: a save sends
  `baseUpdatedAt` (the entry's `meta.updatedAt` as the editor read it) and the locked row's `updated_at` is compared
  with it (`assertUnchangedSince`: CONFLICT `common.errors.changedMeanwhile`, which the editor shows in the same
  dialog; concurrency pass CP1; `translations.test.ts`). Without it nothing is compared. The
  MCP tools never write to such a collection: `ai.write` requires drafts (`validateCollections`), and `aiCollection`
  refuses a write without drafts again.
- Publishing: re-validates the snapshot in publish mode, else VALIDATION "This version cannot be published yet"; the
  API can publish any version of the item (`versionId` on publish), the admin always the latest. Restore is validated
  in draft mode against today's fields and components (missing references → VALIDATION). `note` on save, create and
  publish (at most 200 characters); the publish note is kept in the audit entry's `meta.note`. Deleting an item deletes
  its versions by cascade; version references are set to null when media or items are deleted.
- The site reads published versions only: the website plugin's `getPublicPage` and `listPublicPages` (`server/read.ts`), and `readPublished` in the collection
  service for entries. Preview is a signed link of 10 minutes to the server-rendered `/preview` route. Old versions are
  thinned by retention kind `versions`, never one something waits to publish (plugins through `keptVersions`, `server/waiting.ts`, as queries the purge's own DELETE runs,
  so one kept while it runs is seen).
- In each change's transaction, an event of the bus (decision 0014, P2b part 1): `entries.entry.saved` (created, saved,
  translated, restored from the trash or an earlier version), `.published`, `.unpublished` and `.deleted` (moved to the
  trash), with the subject `{ type: <collection>, id }`. It stores the version it is about, never the entry (64 KB at
  most): the latest for a save and a deletion, the one that went live for a publish, the one that was live for an
  unpublish (null in a collection without drafts), with the language of a translation, its status and title. Its
  `full` view reads that version (`{ collection, entry }`, `entry: null` once purged); its `external` view leaves the
  fields' data out. A change refused or rolled back writes none. Tested in `shade/test/features/entries/server/events.test.ts`.
- The parts above subscribe to these events instead of being called (decision 0014): search and path moves
  durably (on the worker, retried, recorded), presence and the plugins' cache immediately (right after the
  commit). The entry services run their transactions with `inTransaction`, so immediate subscribers run once the
  outermost transaction commits (a `publishMany`'s, whose items publish inside it). A subscriber
  that fails never reaches the caller: the change committed.
- A language save in a collection without drafts asks for a rebuild, as a save does: the translation is public at once.
- Publishing checks each translated slug as well as the default one: no two published entries share an address in a
  language. Live slugs have no unique index, so each is locked first (`entries.slug:<collection>:<language>:<slug>`):
  two publishes of one slug take turns and the second is refused. The content API finds an entry by a translated slug among published versions only, else by its default slug,
  and gives related entries (`depth`) in the language asked for.
- AI team members hold `collections.website-pages.update` (what restoring checks) but cannot reach the restore route: they
  cannot sign in to the admin and their MCP tokens only work on `/api/mcp`, where no tool restores. Saving an entry's
  text in another language goes through the collection route with `locale`, checking the collection's `update`; a
  plugin's save checks (`registerSaveCheck`) hold on every route.
- Languages in API terms: language codes match `^[a-z]{2,3}(-[A-Z]{2})?$`; settings refuse to change the default
  language with CONFLICT once any collection has an entry; admin reads and saves refuse a code that is not one of the
  site's languages (VALIDATION); the public API answers NOT_FOUND for hidden or unknown languages; hidden languages are
  not built. Pages mark `templateFor` as not translatable; per-field override `translatable: true/false`. Repeater
  items are matched by id, and translations of items that no longer exist are dropped; the editor sends only translated
  or changed text (`toTranslation`). The entry editor's chosen language is the `?language=` query. Per-language
  settings are `translations` in the settings, read with `settingsIn`; the page settings' item address is `itemPath`.
  Saving the language list reloads it for every language switch in the admin. AI: by default no `collections.*`
  permissions; the website MCP tools read and translate a page's texts with `locale`, `set_alt_text` sets alt text in
  one language, the collection tools work in the default language. Languages are read with `GET /api/languages`
  (`content.read`). Re-adding a removed language bringing its text back is tested in `translations.test.ts`.

## Usage limits

- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts every collection's entries for the worker's snapshot; `create` past the entries limit is refused, and the team's at the database limit (`assertTeamRoom`).
