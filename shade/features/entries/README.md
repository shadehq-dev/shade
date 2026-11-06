# Entries

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Collections and entries

What [Collections and entries](https://docs.shadehq.dev/guide/content/collections) in the docs is made of in the code, and its tests.

### Code

- **Definitions:** `shade/features/entries/shared/define.ts` (`CollectionConfig`, `COLLECTION_VERBS`),
  `builtin/`, and `registry.ts` (`registerCollections`, `validateCollections`). Startup registration is in
  `apps/api/src/bootstrap/content.ts`, which handles built-ins plus every loaded plugin's (their tables registered by
  the plugin loader: `registerCollectionTables` in `server/model.ts`).
- **Service:** `shade/features/entries/server/collections.ts`:
  - Admin: `listEntries`, `getEntry`, `getSingleton`, `createEntry`, `saveEntry`, `publishEntry`,
    `unpublishEntry`, `deleteEntry`, `listEntryVersions`, `getEntryVersion`, `restoreEntryVersion`.
  - Public: `listPublicEntries`, `getPublicEntry`.
  - `uncheckedEntries` (for the layout facade, without the collection permission check).
  - Save checks: `registerSaveCheck` (`save-checks.ts`), rules a collection's owner adds for every write (pages:
    reserved paths, item templates); core events `entry.saved`, `entry.published`, `entry.unpublished`,
    `entry.deleted` (`events.ts`).
  - Links (`outside.ts`, `setEntryLinks`): publishing registers which collections can be linked (those with
    addresses) and how linked entries' paths are found; `refs.ts` checks links exist and are linkable, and
    `findReferrers` finds them by the entry's id (link columns `<name>_entry_id`, trees by text).
  - Helpers: `model.ts` (resolved tables), `mapping.ts` (row ↔ data), `filters.ts` (where/sort/search → SQL),
    `refs.ts` (references, referrers, titles), `translations.ts`.
- **Tables:** generated per collection in `collections.generated.sql.ts` (`pnpm db:collections`). They are the
  main table (working copy), `<slug>_versions`, child, join and `_locales` tables. See
  [Collections](https://docs.shadehq.dev/developers/collections).
- **Admin API** (`apps/api/src/http/controllers/collections.ts`, under `/api/collections`):
  - `GET /:slug` and `POST /:slug`
  - `GET /:slug/singleton`
  - `GET`, `PUT` and `DELETE /:slug/:id`
  - `POST /:slug/:id/publish` and `POST /:slug/:id/unpublish`
  - `GET /:slug/:id/versions`, `GET /:slug/:id/versions/:versionId` and
    `POST /:slug/:id/versions/:versionId/restore`
- **Content API** (`apps/api/src/routes/content.ts`, handlers in `apps/api/src/http/controllers/content.ts`, read-scope
  token): `GET /api/v1/content/collections/:slug` and
  `GET /api/v1/content/collections/:slug/:idOrSlug` (id or slug field value, `?locale=`).
- **Admin screens:** `shade/features/entries/admin/pages/collections/[slug]/index.vue` (list) and `[id].vue`
  (editor), plus `components/EntryForm.vue`.
  - Sidebar and collection list: `apps/admin/app/composables/useCollections.ts` and `layouts/default.vue`.
  - Client-side permissions: `apps/admin/app/plugins/plugin-permissions.ts`.
- **Item templates:** the website plugin's `server/pages.ts` (its save and publish checks) and
  the website plugin's `server/paths.ts` (`itemTemplates`) and `shade/features/paths/server/addresses.ts` (`itemPathsOf`). Item pages are resolved in
  `publishing/server/public.ts`.
- **MCP:** `shade/features/ai/server/mcp/collection-tools.ts` provides `list_collections`, `list_entries`,
  `get_entry`, `create_draft_entry` and `update_draft_entry`.
- **Hooks:** `onEntrySave`, `onEntryPublish`, `onEntryUnpublish`, `onEntryDelete` (run after commit).
- **Audit actions:** `collections.<slug>.create|update|publish|delete`. Unpublish is recorded as `publish` with
  the summary "Unpublished …".

### Tests

- `shade/features/entries/server/collections.test.ts` (Postgres) covers:
  - drafts vs publish validation and tree validation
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
- The website plugin's `server/items.test.ts` covers item pages: addresses in every language, the item's SEO,
  data source paths, template preview and one template per collection.
- `shade/features/ai/server/mcp/tools.test.ts` covers the MCP collection tools and the `ai` option.
- Playwright:
  - `e2e/tests/entries.spec.ts` edits and publishes the footer; the editor's title bar with a long title between 576
    and 896 px of editor (labels give way, the title keeps 160 px) and the status placed from the first render.
  - `languages.spec.ts` translates the footer.
  - `history.spec.ts` compares post versions.
  - `forms.spec.ts` and `commerce's `e2e/commerce.spec.ts`` create entries through the API.
- Built site: `site/e2e/site.spec.ts`, "gives every post its own page from the template".

**By design**: labels of plugins outside the catalog stay English on a Dutch admin unless the plugin uses
translation keys; only core and catalog definitions are in the Dutch dictionary (see above). List filters cover
choice and yes/no columns (a select each) and date and number columns (a range each); search covers the title and
the other top-level text fields.

Scheduled publish and unpublish, review workflows and releases are in [Publishing and
preview](../publishing/README.md); custom roles (per-collection roles such as "Blog editor") in
[Users](../team/README.md).

## Drafts, publishing and history

What [Drafts, publishing and version history](https://docs.shadehq.dev/guide/content/versions) in the docs is made of in the code, and its tests.

### Code

- **Collection service** `shade/features/entries/server/collections.ts`: `saveEntry` (→ `save`, `saveLanguage`,
  `saveData`), `publishEntry`, `unpublishEntry`, `listEntryVersions`, `getEntryVersion` (with `locale`),
  `restoreEntryVersion`. Snapshots: `writeEntry` / `insertSnapshot`. `uncheckedEntries` gives the same functions
  without the `collections.*` check, for the layout facade.
- **Pages** are the website plugin's collection (decision 0013): its `server/pages.ts` has typed views over the same
  checked collection service.
- **Schemas**: `SaveEntryInput`, `PublishEntryInput`, `EntryVersion`, `EntryVersionSummary`
  (`shade/features/entries/shared/entries.ts`).
- **Comparison**: `diffEntryData` (`shade/features/entries/shared/diff.ts`, field
  by field, groups descended; a tree field node by node with `summarizeChanges`, editor plan C8, shown by
  `TreeChangeList.vue` in the history, reviews and AI changes).
  Both run in the browser.
- **Admin**: `shade/features/entries/admin/pages/collections/[slug]/[id].vue`,
  `shade/features/entries/admin/components/EditorVersionHistory.vue` and `BlockChangeList.vue` (also used by the AI
  change review). Texts: `entries.history.*`, `entries.changes.*`, `entries.edit.*`.
- **API routes** (`apps/api/src/http/controllers/collections.ts`):

| Method and path | Service |
| --- | --- |
| `PUT /api/collections/:slug/:id` | `saveEntry` (with `locale`: one language) |
| `POST /api/collections/:slug/:id/publish`, `/unpublish` | `publishEntry`, `unpublishEntry` |
| `GET /api/collections/:slug/:id/versions`, `/versions/:versionId?locale=` | `listEntryVersions`, `getEntryVersion` |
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
- **Hooks** after commit: `onEntrySave`, `onEntryPublish`, `onEntryUnpublish`; pages also `onPageSave`, `onPublish`,
  `onUnpublish`. Only when something changed.
- **Rebuilds**: `ctx.rebuild.request(...)` on publish, unpublish, and on every change of a live collection without
  drafts, when the collection has `publicApi`.

### Tests

- `shade/features/entries/server/collections.test.ts` (Postgres): incomplete drafts but complete publishes; the
  conflict guard and no snapshot for unchanged saves; drafts kept off the public API until published; restore as a
  new version with a "Restored from" note; unpublish idempotent with one rebuild.
- The collection tests run on the `entry-probe` fixture's pages and posts (decision 0013: the built-in collections
  are forms only).
- `shade/features/entries/server/translations.test.ts` (Postgres): snapshots hold every language, and restoring
  brings them all back.
- `shade/features/ai/server/ai-changes.test.ts` (Postgres): AI versions listed and reverted as a new version.
- `packages/tree/src/diff.test.ts`, `shade/features/entries/shared/diff.test.ts` (unit): the tree and field
  comparisons.
- `e2e/tests/history.spec.ts` (Playwright): "Changes since this version" for an entry (field by field, "SEO › SEO
  title") and a page (node by node; the newest version has no comparison).
- The website plugin's `e2e/editor.spec.ts` (Playwright): autosave reaches **Saved** and the draft is stored; publish refused
  with the problem element shown, then published.
- Not covered by an e2e test: the conflict dialogs, Restore in the panel, unpublish.
- `packages/tree/src/diff.test.ts`: adding or removing a node moves no other; into another parent is a move.
- `collections.test.ts` also: restoring the newest version adds nothing.
- `pages.test.ts` also: the publish note in the audit log.
- `retention.test.ts`: old versions go, the latest and the published one stay.
- `e2e/tests/entries.spec.ts`: "offers to overwrite when someone else saved the entry meanwhile".

Scheduled publish and unpublish, review workflows and releases are in [Publishing and
preview](../publishing/README.md).

## Languages

What [Languages](https://docs.shadehq.dev/guide/content/languages) in the docs is made of in the code, and its tests.

### Code

- **Settings**: `shade/features/settings/shared/settings.ts` (`LanguageCode`, `Languages`),
  `shade/features/settings/server/settings.ts` (`updateSettings` guard, `readLanguages`, `getLanguages`; an older
  single `locale` setting is read as the default language). Admin: `settings/admin/pages/settings.vue` (an empty
  translation entry counts as no change, so the screen doesn't ask before leaving when nothing was typed;
  `e2e/tests/unsaved.spec.ts` runs with a second language), `settings/admin/composables/useLanguages.ts` (shared
  state, `nameOf` via `Intl.DisplayNames`).
- **Translatability**: `translatable` on field types (`shade/fields/<kind>/shared.ts`) and on fields
  (`shade/fields/base.ts`); `isTranslatable`, `hasTranslatable`, `holdsTranslatable` in `shade/fields/shared.ts`.
- **Storage**: every table with translatable columns (main, versions, repeater item tables) has a
  `<table>_locales` table (`parent_id`, `locale`, one nullable column per translatable field), generated in
  `shade/features/entries/server/collections.generated.sql.ts` (for example `pages_locales`,
  `pages_versions_locales`, `navigation_items_locales`). A tree keeps every language in its own texts, so a tree
  field has no `_locales` column. Media: `media_locales` in
  `shade/features/media/server/media.sql.ts`.
- **Reading and writing**: `shade/features/entries/server/translations.ts` (`loadTranslations`,
  `writeTranslations`, `applyTranslation` with the `missing` paths, `translationSchema`, `cleanTranslation`).
  `shade/features/entries/server/collections.ts`: `languageOf`, `saveLanguage`, snapshots with every language
  (`insertSnapshot`), `translatePublished`, translated slug lookup in `getPublicEntry`.
- **Editor side**: `shade/features/entries/shared/translation.ts` (`toTranslation`: what the editor sends);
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
- **Hooks**: `onEntrySave` also runs after a language save, with the entry in that language.

### Tests

- `shade/features/settings/server/languages.test.ts` (Postgres): starts Dutch-only and every role can read the
  languages; adding languages, hidden until visible, each once, bad codes refused; an old `locale` setting is
  read; the default language is fixed once there is content.
- `shade/features/entries/server/translations.test.ts` (Postgres): reading in a language with fallbacks and
  `missing`; translated slugs unique per language; only translatable text accepted (and page versions in a language); repeater translations follow their items on
  reorder and disappear with them; snapshots hold every language and restores bring them back.
- `shade/features/entries/shared/translation.test.ts` (unit): `toTranslation` sends translatable text only,
  leaves untouched fallbacks out, and skips unsaved repeater items.
- The website plugin's `server/read.test.ts`: pages in every visible language with translated slugs; a page resolved
  in a language (text, SEO, alt, links, alternates); site data per language without hidden languages; public entries
  by translated slug; previews of hidden languages.
- `shade/features/media/server/media.test.ts`: alt text per language (remove with empty, ai allowed, unknown
  codes refused). The website plugin's `redirects.test.ts`: redirects for a changed translated slug; its `items.test.ts` and
  `shade/features/data/server/sources.test.ts`: item pages and data source items in every language.
- `e2e/tests/languages.spec.ts` (Playwright): adding a language that is being prepared in Settings; translating a
  singleton in the entry editor; a form's choices line by line.
- `site/e2e/site.spec.ts`: the built site serves `/en` with English text, alt text, links, fallbacks,
  `hreflang` and a sitemap with every language; search per language.
- `e2e/tests/i18n.spec.ts`: the admin follows the browser's language (Dutch) and switches to English from the
  user menu, kept after reload. `apps/admin/scripts/locales.test.ts`: locale files complete and matching.

#### Text view

The old page editor's **Text view** (`EditorTextView.vue`) went with it (decision 0013); the new editor will have one.
What it did, for reference: It opens every text of the page in one
list: the page's title and SEO text, then each block's text fields and the texts of its repeater items (the
blocks are gone since editor plan C9), in page order. The default language's text is on the left and the translation on the right, and texts not translated yet
are marked, with a count at the top. Edits go through the editor like any other, so they autosave and can be undone.
- `shade/features/entries/server/translations.test.ts` also: a removed language's text comes back with the
  language, after an edit in the default language.
