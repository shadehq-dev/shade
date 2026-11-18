# 0005 — Collections, field kinds, languages, media, data sources and search

**Status: Accepted** (21 October 2026). Built, the forms plugin that took core's `forms` collection included (batch E3a, 18 November 2026), except
the website plugin's text view of a page's translations (point 7), live data sources (point 10), and in search the
job written in the entry's transaction, a manifest part `search` and the
website plugin's `searchText` (point 12). Consolidates SHADE's data model: old records 0003 (collections as tables),
old 0052 (field kinds), old 0015 (multi-language), old 0022 (S3 storage), old 0013 (data sources), and the parts of
old 0058, 0010 point 29, 0044 and 0051 that are about data. On 13 November 2026 it took in 0036 (point 12) and 0037 (point 13),
which were records of their own.

## Context
Every client keeps different data: team members, products, events, bookings, orders. Writing a module for each kind
would never end, and a generic table of entries with a JSON blob per row would be simple but leave the data
unstructured: hard to query, to index and to relate. So content types are collections, defined in code and compiled to
real SQL tables.

Translations change the tables of every collection. Adding them after clients have content would mean migrating every
client, so languages were part of the model before launch.

What changed against the old records:
- Pages, navigation, footer and posts are no longer core's built-in collections: they are the website plugin's
  ([0013](0013-website-editing-is-an-official-plugin.md)). Core has no built-in collection now: `forms` moved to
  the official forms plugin as its own collection `forms-forms`, which owns the form builder and the intake too
  ([0010](0010-services-shade-gives-plugins.md)) (built 18 November 2026, batch E3a).
- Pages are not lists of blocks: the blocks field, the block registry and data blocks are gone. A page's content is
  a node tree of HTML elements and components ([0014](0014-pages-are-a-typed-node-tree.md)) in a json field the website
  plugin checks (point 6a); this record keeps what the field is.
- Data blocks became Each nodes, and components with a `source` property, over data sources. Data sources stay in
  core.
- The part that plans tables is named by its own name, entries, so no general word for SHADE's insides creeps in.
- Postgres stays the only database of record; Redis holds only work in flight
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). Nothing in this record lives in Redis.
- **Names** (21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): team members (was editors,
  as people), the content API (was the read API, `/api/v1/content`), `Published*` shapes (was `Public*`), the team part
  (`features/team`, was the users part), the forms intake (was the form feature; the forms plugin's since 18 November 2026).

Search (point 12) was a filter: a case-insensitive `ILIKE` on the title and the other top-level text fields, in the
default language only. Fields in groups and repeaters, rich text, json fields and other languages were not searched;
there was no stemming ("fiets" didn't find "fietsen"), no ranking and no highlighting, and every search read the whole
table. SHADE's own site searches with Pagefind ([0017](0017-frontends-and-the-rendering-core.md) point 10), which
suits a static site but doesn't help a frontend that renders on the server, an app, the admin or MCP, and can't search
collections that have no page.

The S3 driver (point 13) used four operations of `@aws-sdk/client-s3`. For them every instance installed 26 packages
(`@aws-sdk/*`, `@smithy/*`, `@aws-crypto/*`), about 8 MB, also where media stays on the local volume. Each runs with the
API's full rights, is checked by the dependency audit ([0019](0019-errors-alerts-and-security-testing.md)) and has to
be updated, and SHADE's repositories are public ([0020](0020-releases-licence-and-names.md)), so every package is
something to defend in the open. The signing the SDK did is AWS Signature Version 4: a published algorithm with
published test vectors, the same on every S3-compatible service.

## Decision
1. **Collections are defined in code.** `defineCollection`, versioned in git, reviewed in pull requests.
   - A generator turns collections into Drizzle tables; drizzle-kit writes SQL migrations, reviewed like any change.
     Renames must be confirmed; destructive changes show in review.
   - Every table, column and constraint name must fit Postgres's 63-byte limit: the generator refuses longer names, and
     shortens an index name that is too long with a stable hash at its end (`shade/features/entries/shared/plan.ts`), so
     the name never drifts between migrations (old 0012). The golden schema test,
     `apps/api/test/console/generate-collections.test.ts`, checks the generated file matches core's built-in
     collections.
   - Core's generated file (`shade/features/entries/server/collections.generated.sql.ts`) holds core's built-in
     collections only, of which there are none since batch E3a. A plugin's collections are its own: `shade-plugin collections` generates their tables with the
     same generator, the plugin declares them (`db.collectionTables`), and its own migrations create them. The loader
     refuses a plugin collection without its generated tables, and a slug without the plugin's prefix.
   - Admin-defined content types (made in the admin) may come later on top, generating the same migrations.
2. **The column mapping.**

   | Field | Stored as |
   | --- | --- |
   | text, textarea, email, url, slug, number, toggle, date | a typed column |
   | select | text with a check constraint on its options |
   | image, file (media) | a foreign key to media |
   | relation, one | a foreign key |
   | relation, many | a join table |
   | repeater | a child table |
   | group, link | prefixed columns |
   | rich text, json | JSON (`jsonb`), validated before saving |

   JSON only where the value is a document: rich text, node trees and a plugin's documents (json fields, point 6a).
   Everything else is real columns, indexes, foreign keys and join tables, as in an application written for the data.
3. **Drafts and history.** The main table is the working copy. `<collection>_versions`, with the same typed columns,
   holds immutable snapshots; `published_version_id` points at the live one.
   - Published reads look values up in the versions table, so it gets each indexed or unique field and each config
     index of the main table as a plain index (versions share a slug), its `_locales` table `(locale, column)` for
     those columns, and the main table a unique index on `published_version_id` where it is set: a version is one
     entry's published one (`shade/test/features/entries/server/generate/plan.test.ts`).
   - A read that needs only where published entries live (a site's addresses) takes `listPublishedSummaries`: id, slug,
     title, dates and named plain fields, one query per collection and language, under the same rules as the content
     API's list (`publicApi`, the read action, `publicApi.fields`); no relations, media or links
     (`shade/test/features/entries/server/published.test.ts`).
   - A draft may be incomplete; publishing needs complete content.
   - Concurrent edits are guarded; a save that changes nothing makes no snapshot.
   - Restoring an old version makes it a new version; nothing is rewritten.
   - Schedules, reviews and releases build on these versions ([0012](0012-drafts-schedules-reviews-and-releases.md)).
4. **Collection actions.** Every registered collection gets `collections.<slug>.<verb>` (read, create, update, publish,
   delete) in the permission registry, plugins' collections included. Who holds them is in
   [0006](0006-accounts-roles-and-permissions.md) (roles, tokens) and [0008](0008-one-capabilities-declaration.md)
   (plugins).
5. **Field kinds describe; entries plans.**
   - What a field produces belongs to the fields part: `shade/fields/plan.ts` holds `ColumnType`, `ColumnPlan`,
     `IndexPlan`, `TablePlan` and `EntrySchemaMode`. Entries plans whole collections from them and re-exports them for
     its own callers.
   - A field kind's checks see other collections only as `{ singleton? }`, which is all the relation field asks. The
     relation picker describes the little it shows of an entry (title, status) itself.
   - Field kinds are a fixed, typed table, `FIELD_TYPES` (`shade/fields/shared.ts`): text, textarea, email, emails,
     url, slug, number, toggle, date, select, richtext, link, image, file, relation, group, repeater, json.
     Plugins cannot add field kinds; that would be a decision of its own. What they can do is check a json field's
     value (point 6a). A field's weight in search is its `search` option (point 12.3).
6. **No tree field.** Core had one (`shade/fields/tree`, 28 October to 7 November 2026) that ran `validateTree` and
   the manifest parts `treeComponents`, `treeEmbeds`, `treeRoles` and `treeInteractions`. A node tree is now a json
   field's value (point 6a) that the plugin keeping the site checks: the website plugin's `website:tree`, with its
   components, embeds, roles, interactions and media types ([0014](0014-pages-are-a-typed-node-tree.md) points 8 and
   9). Core still finds the links and media inside it, and checks that they exist.
6a. **The json field** (`shade/fields/json`) holds a JSON value that a plugin decides:
   `{ kind: 'json', name, check: '<plugin>:<name>' }` names a check the plugin registers in its manifest's
   `fieldChecks`, `{ check(value, context, stored), empty() }`. Core knows nothing of the value's shape; it is the way
   a plugin keeps a document of its own in a collection (the website plugin's node trees).
   - When an entry is created, saved, restored or published, the collection service runs the check of every json
     field it holds, in groups and repeaters too; a value that is missing is the check's `empty()`. The check gets
     where it runs (the plugin's context, the database, the collection, the entry and its other values as written,
     the field's path, the mode and whether it is a save or a publish; a publish runs it in the precheck and again in
     the publish's transaction, so it does nothing slow) and can read the field's stored value; the value it gives back
     is stored, and any issue refuses the save, under the field's path.
   - Deny by default: a field whose check no installed plugin registers, or whose plugin is switched off, can't be
     saved or published. A plugin's own collection that names a check of that plugin it doesn't have fails the load.
   - Its media and links to entries are found anywhere in it, as in a tree (`findMediaReferences`, `findEntryLinks`);
     a file may be of any kind there, since only the check knows what each place takes.
   - It has no `required` or `defaultValue` (its check decides what is empty and what may be published), is never
     translated, and is for collections only: settings and data source parameters may not hold one. Its column is a
     nullable `jsonb`; `valueType: { name, from }` types it in the generated tables, and made with
     `jsonValueType<V>(name, from)` types the entry's data too (`EntryData`).
   - An item template's collection (point 9, [0013](0013-website-editing-is-an-official-plugin.md)) and the visual
     editor need a top-level json field checked by one of the collection's plugin's own checks. The admin shows how
     much it holds and which plugin checks it, read only: the plugin edits it in a screen of its own.
   - What changed in it between two versions is the check's plugin's to say: a check may have
     `changes(before, after, { locale })`, which gives plain data the version history, reviews and AI changes show as
     it is (`ValueChanges`: at most 200 changes, each added, removed, moved or changed, with what it is, a few of its
     words and what changed in it, and a note; every text by the plugin's admin text key,
     [0004](0004-the-code-and-the-api.md) point 19, or as it is). Core compares versions on the server
     (`compareEntryVersions`), since a plugin's code runs there; a field whose check has none, or whose plugin is off,
     is changed as a whole. Core never recognises a value by its shape.
   - Its text is searched only through its plugin's `searchText` (point 12.3).
7. **Every collection is multi-language.**
   - **Languages are a site setting**: `languages: { default, others: [{ code, visible }] }`. A code is a language with
     an optional region (`nl`, `en`, `de`, `nl-BE`) and is also the address prefix. The default language is chosen when
     the site is set up and cannot change once content exists (settings refuse it then; the content check is the
     references registry's `hasContent`, point 9).
   - **Every entry exists in every language.** Publishing publishes all languages together.
   - **One structure, text per language.** Structure (repeater items, relations, images) is shared and edited in
     the default language; text is stored per language. Each field kind has a default: text, textarea, rich text and
     slug are translatable; numbers, dates, toggles, selects, relations, images, files and links are not. A field may
     say `translatable: true` or `false`. Groups and repeaters are structure: their members decide. A json field
     holding a node tree holds both in one value: its texts, and every translatable attribute or property, are
     `{ [language]: string }` ([0014](0014-pages-are-a-typed-node-tree.md)).
   - **Storage.** The default language stays in the existing columns, so sorting, filtering, unique constraints and
     foreign keys work as before, and a one-language site stores nothing extra. Every table with translatable columns
     (main, versions, repeater items) has a `<table>_locales` table: `id`, `parent_id` (cascading), `locale`, and one
     nullable column per translatable field under the same name; one row per language that has any text, unique on
     (`parent_id`, `locale`). A translated slug is unique per language.
   - **Reading and writing.** Reads take a `locale` and give the entry in that language with fallbacks filled in, plus
     the paths that fell back, so the editor can warn. Writing in another language changes only translatable fields.
     Required fields are enforced for the default language only. Missing text is NULL and falls back to the default
     language. Publishing snapshots every language together, and publishing is allowed with fallbacks: the editor warns
     per missing text, it does not block.
   - **The editor's language tools.** The entry editor has a language switch (`?language=<code>`) that selects the
     language being written: untranslated text shows the default language with a warning, and a save sends only that
     language's text, the rest locked. (to be built) A text view listing every text on a page with the default
     language alongside and missing translations marked (old 0015), in the website plugin's editor.
   - **Preparing a language**: added in settings as "not visible yet", translated, then made visible. A new language
     appears on every entry at once, with fallback text until translated. Removing a language keeps its text, so adding
     it again brings it back. Entries in a hidden language are not public; preview links can show them.
   - **Addresses**: the default language without a prefix (`/about`), others with one (`/en/about`); the home page is
     `/` and `/<code>`; translated slugs, falling back to the default slug (on a collision the translated one wins and
     the other entry is left out of that language); `hreflang` alternates with `x-default`, `<html lang>`, and a sitemap
     per language, and a language switcher, one of the website plugin's starter components over `page.languages`. The
     website plugin renders these ([0013](0013-website-editing-is-an-official-plugin.md)).
   - Media alt text is per language, falling back to the default. Data sources, item pages, plugin emails, search
     (point 12.2) and the AI tools follow the language asked for.
   - 7.1. **Out-of-date translations** (Dimitri, 14 November 2026; kernel additions KA14). A translated field goes
     out of date when its source text, the default language's value of that field, changes after the translation was
     last saved or marked as done. Per entry, language and field:
     - **Stored** as the out-of-date fields only, in one table for every collection, `entry_outdated_translations
       (collection, entry_id, locale, path)`, keyed as the trash keys entries (point 14.1); no row is up to date. A
       repeater item's field is stored by the item's id (`items.<id>.label`), so it follows the item when the list is
       reordered and goes with it; reads give it by position (`items.2.label`), as `missing` does. Not a hash of the
       source per translation: rows exist only for what needs attention, a read and a list are one query each, and
       translations saved before this have nothing to back-fill.
     - **Kept right by every write of the entry's text**, in its transaction: per language and translated field, a
       translation that changed is up to date; otherwise a changed source, or a state that was out of date already,
       is out of date. A default-language save changes sources, a language's save its translations (only the fields
       whose translation changed come back up to date, as Dimitri asked), and a restore both, so it counts as a save
       of every language. Text that isn't translated is missing, never out of date; a field that is gone, or whose
       translation was emptied, has no state. Kept while the entry is in the trash, removed when it is deleted
       forever, and with a plugin's collections when the plugin is uninstalled. A plugin that writes its collection's
       tables itself bypasses it, as it bypasses versions.
     - **Mark as done**: `POST /api/collections/:slug/:id/translations/done` (`{ locale, path }`), with the
       collection's `update` action, within the entry limit (0006 point 17) and on a field the role may change (0006
       point 16); audited as `collections.<slug>.update` with `meta.done`.
     - **Read**: an entry read in another language has `meta.outdated` (the paths, without fields the role hides),
       and each entry of a list `meta.outdatedLanguages` (the site's other languages with any), on the admin API and
       the data API alike, since both read through the same services. The content API gives neither: it serves
       published text, and the state is about the working copy.
     - **The editor**: in another language, a warning beside the "not translated yet" one counts the out-of-date
       texts; each such field says "Out of date", shows the default language's new text and has **Mark as done**.
       A collection's list shows a badge per language with out-of-date text, opening the entry in that language.
8. **Media.**
   - Uploads are typed by their content, not by what they claim; image metadata is stripped and variants made; PDFs are
     documents (no variants, no alt text needed); WOFF2 web fonts are kept for plugins that use them. Files are replaced
     and cropped in place (same id, alt text and focal point). A used item cannot be deleted; an unused one goes to the trash
     (point 14), and deleted forever it goes with every stored file; files the storage would not delete are remembered
     and deleted later.
   - Video (MP4, WebM), audio (MP3) and captions (WebVTT) are media too, for the website's `video`, `audio`, `source`
     and `track`. Each is recognised by its signature, never by what it claims: MP4 an `ftyp` box at offset 4 with a
     video brand (not audio-only `M4A ` or QuickTime), WebM an EBML header whose DocType is `webm`, MP3 an ID3 tag or a
     Layer III frame header, WebVTT UTF-8 text starting with `WEBVTT` (after an optional byte order mark)
     (`shade/features/media/server/sniff.ts`). They are kept as uploaded: no re-encoding, no variants, and their
     metadata stays (stripping it would need a new dependency); the upload screen tells editors so. Video and audio may
     be 100 MB a file (`MAX_PLAYABLE_UPLOAD_BYTES`); images, PDFs, fonts and captions keep 20 MB, and a request keeps
     200 MB, so one video fits. A file is replaced only by one of its own kind (a video by a video). `/uploads` serves
     them with `nosniff`: video and audio without a content policy (opened on their own they play in the browser's
     player, which `default-src 'none'` would block), captions as `text/vtt` with `default-src 'none'` (text that never
     runs as a page) and CORS, which a captions track loaded from another origin needs.
   - Media is stored on the local volume or in an S3-compatible bucket (AWS, Scaleway, Hetzner, Cloudflare R2, MinIO,
     RustFS), behind `FilesDriver`, the `files` port's drivers (`shade/features/media/server/files/`, on the service
     context as `ctx.files`). Nothing outside the driver knows which one it is. S3 goes through SHADE's own client
     (point 13). The local volume serves one container only: once an instance runs more than one container, S3 is
     required for files ([0002](0002-an-instance-anywhere-docker-runs.md), scaling).
   - A provider that needs something special (a region name, path-style addressing) is configured through
     `STORAGE_S3_*`, not code.
   - A plugin's private files (the capability `files`) are not media and don't use these drivers: they are kept in
     Postgres and never served ([0010](0010-services-shade-gives-plugins.md) point 21).
9. **"Who uses this?" is answered by the parts that know** (`shade/features/references`; `usage` from 6 to 15 November 2026). The registry
   holds questions, not data: `findMediaUsers(db, mediaId)` and `hasContent(db)`. A part that can answer registers when
   it loads (`registerMediaUsers`, `registerContentCheck`, by name; registering a name again replaces it); the asking
   part reads every answer without knowing who gave it.
   - Entries answers for every collection, plugins' included, so plugins register nothing for their collections. A
     plugin that keeps media ids elsewhere (the website plugin's web fonts) answers through the `mediaUsers` manifest
     part.
   - A data token's collections are those with collection actions (`collections.<slug>.read` in the permission
     registry): the team part asks the permission registry, not entries. Data tokens never reach
     collections whose entries have an address of their own (`linkable`), as they never reached pages.
10. **Data sources.** Plugins and core register named sources (`shade/features/data/server/sources.ts`); pages loop
    over them instead of calling APIs themselves. A source declares:
    - **parameters** team members may change, as fields, validated and capped (at most 100 items);
    - **an item shape**: the fields that come out;
    - **a resolver**: server code returning published content and public fields only.

    How it works:
    - Every public, non-singleton collection is a source, `collection:<slug>`. Its settings are an order (newest,
      oldest, then each sortable public field A–Z or Z–A), a number of items (1–100, default 12), and a filter for
      each public choice, yes/no, date and single relation field (top level or one group deep, `seo.noindex`), named
      `filter<Field>`. Choices and yes/no offer "any" (`*`, the default) first; dates offer upcoming or past, compared
      with the moment of resolving (on a static site, the build); a relation filter is an entry picker, empty for all.
      The source turns them into `where` conditions on the public listing (`filterWhere`). The settings' labels are
      translation keys (`data.parameters.*`, `data.sort.*`, `data.filter.*`); field labels come from the collection.
    - Plugins add sources through `dataSources` in their manifest, named `<plugin>.<name>`. A switched-off plugin's
      sources disappear. A plugin's source runs with the context of whoever asked
      ([0008](0008-one-capabilities-declaration.md)).
    - The content API's `GET /api/v1/content/data/:name?parameters=<json>&locale=&page=` resolves a source and answers
      `{ items, fields }`, so the site shows option labels, dates and numbers in the page's language; `page` is the
      address the items are shown on, which a source may use (a menu marking its current item). A source that is gone
      renders no items; other errors fail the build.
    - A loop is an Each node over a source written in the tree, or over a component's `source` property, the one
      source a component takes ([0014](0014-pages-are-a-typed-node-tree.md)); the website plugin's List and Cards
      starter components are such components. When a tree is saved, the website plugin's check looks every source it
      names up in the registry (`findDataSource`) and checks its settings (`dataSourceParameterIssues`): the source
      exists and is on, and takes those settings. So a build never meets a loop it cannot resolve. Bindings read an
      item's fields with its `id` and its own page's `path` (the website plugin's `sourceItemType`).
    - The site resolves every loop on a page the same way for the static build, `/preview` and the editor's canvas:
      `pageSources` (`@shadestack/render`) finds the sources a tree reads, the site fetches their items with the read
      client's `shade.data(...)`, and the rendering core resolves the page with them
      ([0017](0017-frontends-and-the-rendering-core.md)).
    - Item templates and item pages are the website plugin's ([0013](0013-website-editing-is-an-official-plugin.md));
      core keeps item paths through its paths registry.
    - (to be built) Live sources, whose resolver runs per request (fetched through a rate-limited visitor route or
      rendered as a server island, [0017](0017-frontends-and-the-rendering-core.md)), with a mode per source (at build,
      live or both) and the collections it reads, so publishing its data rebuilds what shows it.
    - No custom queries and no code from team members, ever: the AI sets parameters and bindings like any validated
      setting.
11. **All of it lives in Postgres** ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)): collections,
    versions, translations, media rows, references and the search index. A client who needs data that lives elsewhere
    gets a data source over it, not a second database.
12. **Full-text search in Postgres.** One search, with stemming, ranking and every language, for sites in any
    framework, the admin and MCP, without another service. It is a part of its own, `features/search` (content layer;
    needs entries, errors, fields, privacy, queue and settings), and an optional feature an admin can switch
    ([0004](0004-the-code-and-the-api.md) point 20.5). The entries never use it: their lists ask through a registry
    (`registerEntrySearch`, `features/entries/server/search-registry.ts`) that the search fills at import, and while
    the feature is off a list falls back to its own `ILIKE` filter (`searchSql`), so `search` still answers. The entries
    give what the index reads through `readSearchSource` (the working copy and the published version in every site
    language, with the default language's text where a translation is missing) and `entryIdsPage`. Collections only;
    (to be built) a manifest part `search` for plugins' own records, when a plugin needs it.
    - 12.1. **A search index in Postgres**: `search_documents` (migration 0040, `search.sql.ts`), one row per entry,
      language and kind (`published` for the content API, `working` for the admin) with the title, the slug, the text by
      field (`parts`, best weight first: what highlights are made from), a weighted `tsvector` with a GIN index, the
      fingerprint the row was built under and the entry's time. `entry_id` is text (a singleton's id is 1). A collection
      without drafts has the same rows for both kinds; one without a public API has no `published` rows. It is derived
      data: it can be emptied and built again from the entries at any time.
    - 12.2. **The right text search configuration per language.** The first part of a site language's code picks a
      Postgres configuration (`nl` → `dutch`, `en` → `english`, `de` → `german`, `fr` → `french`, and the others
      Postgres ships; `language.ts`); a language without one, or a database that lacks it (looked up in `pg_ts_config`),
      uses `simple` (no stemming). The document's language and the query's pick the same one. Every site language is
      indexed for every collection. Accents: the migration creates `unaccent` where the database allows it, and
      `search_normalize(text)` is `unaccent` or, without the extension, the text itself; index and query both pass text
      through it, so search works everywhere, accent-sensitive where the extension is missing. A highlight of an
      accent-free match is given back in the field's own text when the two are as long.
    - 12.3. **Which fields count.** Each field has a search weight (`search: 'A' | 'B' | 'C' | 'D' | false`,
      `BaseField.search`; `validateCollections` allows a weight only on text kinds). By default (`text.ts`) the title is
      `A`, text and slug `B`, textarea and rich text (as plain text) `C`, the rest off (`email`, `url`, numbers, dates,
      references), through groups and repeaters (a repeater's items are one part per field path); `false` on a group or
      repeater leaves its inside out. A part is cut at 50,000 characters and a document at 400,000. The `published` rows
      take only the public fields (`publicApi.fields`, top-level names, as the public list does), the title and slug
      columns too: a hidden field is never indexed for the content API. **json fields** are opaque to core: they are
      searched (`C`, or their own `search`) only through the manifest part `searchText`
      (`features/search/server/manifest.ts`: `{ <field check name>: (value, { language }) => string }`, trusted plugins
      only, each name one of the plugin's own `fieldChecks`; type `SearchText`, in the SDK contract). It runs as the
      thread task `searchText:<name>` ([0010](0010-services-shade-gives-plugins.md) point 26), 5 seconds and 128 MB per
      field and language, since it is a plugin's code over stored data; a failure leaves the field out and writes a
      warning. Without one the field is not searched. (to be built) A `searchText` for the website plugin, the text of a
      page's tree, in that plugin's repository.
    - 12.4. **Kept current by events.** Search subscribes durably to the entries' events `entries.entry.saved`,
      `.published`, `.unpublished` and `.deleted` ([0051](0051-one-event-bus.md), subscriber `search.index`): each
      change's delivery is a job written in the entry's own transaction, so no change can miss it, run on the worker
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8). It writes the entry's rows from
      its state at that time, or removes them, so order and repeats do no harm. While search is off the deliveries
      wait, and the index is current when it is on again. A schedule, `search.reconcile` (every minute, on the worker), queues
      `search.rebuild` for a collection that has entries and no rows, or rows built under another fingerprint (its
      fields, a `searchText`, public fields, titles or the site's languages changed; `INDEX_VERSION` for the way text is
      made). A rebuild is one chain of jobs per collection, 20 entries a page (`jobUnfinished` keeps it to one chain);
      the last page removes rows of the old fingerprint. This also filled the index of instances that had entries before
      the migration. Searches may lag a change by seconds. An admin builds the index of every collection again with
      **Rebuild the search index** in Settings (`rebuildSearchIndex`, `POST /api/search/rebuild`, `settings.update`,
      audited as `search.rebuild`; `features/search/server/rebuild.ts`): a chain for each collection, also one whose
      rows look current, beside a chain already under way, which goes on; each chain carries when it began
      (`startedAt`), and `GET /api/search/rebuild` says whether one is under way and how many entries were indexed
      since the oldest began, which the card shows ("Rebuilding…") until it is done.
    - 12.5. **A search route for sites**: `GET /api/v1/content/search?q=&lang=&collections=&limit=&cursor=`
      (`apps/api/src/routes/content.ts`, in the OpenAPI document), with a read token, over the `published` rows of
      collections with a public API. `featureOn('search')`, the rate limit `content.search` (120 a minute per token,
      which a collection list with `search` counts against too), `SearchQuery` (`q` 1 to 200 characters, `lang` a
      visible language, `collections` slugs, `limit` 1 to 50, `cursor`) and a 3-second statement timeout (UNAVAILABLE
      when it fires). Queries are parsed with `websearch_to_tsquery` (quotes, `or` and `-word`; any input is safe). The
      last word matches as a prefix, as you type (`abo` finds About): it is cut out as letters and digits, bound as a
      parameter with `to_tsquery(word:*)` and normalised like the index; not when it follows a `-` or sits in a quote
      still open, and a stem is matched by its prefix (`ru` finds running, `runn` does not). The cursor is the offset of
      the next page as text; a search reaches the first 500 results. Collections without a public API, ones the token
      may not read and unknown slugs are left out alike. `createShadeClient` has `search(query, options)`, and
      `@shadestack/client` exports it and its types.
    - 12.6. **Ranking and highlighting.** `ts_rank_cd` over the weighted vector, then the entry's time (newer first),
      then the id, among a search's 2,000 newest matches (`RANKED_MATCHES`): ranking reads every match's vector, so a
      common word on a large site ranked thousands before the limit. One word being typed (the prefix of point 12.5,
      alone) is not ranked: its matches rank about alike, so they come newest first. Each result carries the collection, the entry's id, slug, title and highlights, made for the
      returned page only: up to two fields per hit, the matched text around the match (`ts_headline`, one fragment of
      at most 30 words), as plain text with the matched ranges (`{ field, text, ranges }`, `[start, end)`), never HTML,
      so a frontend marks them itself. Control characters are the marks, and the index never holds any.
    - 12.7. **Search in the admin and over MCP.** `listEntries` asks the index for the `working` rows (drafts
      included) of the default language, the 500 best matches, best first when the list has no sort of its own, after
      its own `collections.<slug>.read` check; MCP's list tools go through `listEntries`. SHADE has no per-entry
      permission, so the collection's read check is the check. `listPublicEntries` (the content API's collection list,
      its `search` parameter) asks for the `published` rows of the language asked for.
    - 12.8. **Pagefind stays** for static sites built with `@shadestack/astro`
      ([0017](0017-frontends-and-the-rendering-core.md) point 10): it needs no server at all. The API's search is for
      everything else.

    The index is registered with the privacy registry as `search-index`, finding and erasing nothing of its own: the
    entry is where a person's text is found and erased, and the index follows it.
13. **SHADE's own S3 client.** S3 goes through code of SHADE's own, not the AWS SDK: `@aws-sdk/client-s3` is gone from
    `shade/package.json` and the lockfile.
    - 13.1. **SHADE signs its own S3 requests.** `shade/features/media/server/files/s3.ts` (`createS3Files`, on
      `createS3Requester`) keeps `FilesDriver` and its options (`bucket`, `region`, `endpoint`, `forcePathStyle`, the
      keys, `publicBaseUrl`, `prefix`, and an injected `fetch` for tests) and makes the calls itself with `fetch`.
      `files/s3-signing.ts` (`signS3Request`, `uriEncode`) implements AWS Signature Version 4 for S3 with
      `node:crypto`: the canonical request, the string to sign, the derived signing key and the `Authorization` header,
      with `x-amz-content-sha256` set to the SHA-256 of the body. The file says which specification it follows.
    - 13.2. **Behaviour.** PUT, GET, DELETE and HEAD of an object. Path-style or virtual-hosted addresses as
      configured, AWS by its region; `Cache-Control` and the SVG's `Content-Disposition: attachment` on upload; a
      missing key is `null` from `get`, `false` from `exists` and fine for `delete`. Each attempt times out after 30
      seconds, an upload after 30 seconds plus a second per MB, at most 5 minutes (`putTimeoutMs`, so a 100 MB video
      fits on a slow line); at most three attempts, again only after a network error, a 5xx or a 429, with a short
      backoff. A request's three attempts go through its owner's breaker for the bucket's host as one call
      ([0019](0019-errors-alerts-and-security-testing.md) point 13). No checksum headers beyond the content hash, which every
      S3-compatible service accepts. Unsafe keys are refused (`checkKey`: absolute paths, backslashes, empty, `.` and
      `..` segments).
    - 13.3. **Errors** name the action, the key, the HTTP status and S3's error code, read from the error body's
      `<Code>` element with a pattern (no XML parser); HEAD answers carry no body, so their errors have the status only.
      Never the credentials, the signature or the request's headers.
    - 13.4. **Only static keys**, from `STORAGE_S3_*`. The AWS SDK's credential chain (instance roles, SSO, profile
      files) is not rebuilt; SHADE never used it.
    - 13.5. **Tests.** The signer matches AWS's published Signature Version 4 example for S3 (GET Object with a range)
      to the byte. The driver's tests answer with an in-memory S3 that checks each request's signature with the
      signer's own maths, the retries and the addresses. A real-server test runs when `SHADE_TEST_S3_ENDPOINT` (with
      `SHADE_TEST_S3_ACCESS_KEY_ID` and `SHADE_TEST_S3_SECRET_ACCESS_KEY`) is set and makes its own bucket with a signed
      `PUT`; it is meant for RustFS (`rustfs/rustfs`, Apache 2.0), since MinIO no longer publishes a public image. CI
      runs only the unit tests: no extra image pull per run. `pnpm s3:check` (`scripts/s3-check.ts`) puts, reads,
      checks and deletes one object under `shade-s3-check/`, streams 11 MiB as three parts, and tries a refused
      signature, with the `STORAGE_S3_*` settings; it is run by hand against AWS S3, Cloudflare R2 and RustFS with
      Dimitri's keys after changes to the client. (to be built) That run has not been done yet, and no instance stores
      its media in S3 yet.
    - 13.6. **Multipart upload, listing and streamed reads** for backups
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9), in `files/s3-objects.ts`
      (`createS3Objects`, `S3Objects`) on the same signed requests:
      - `put(key, stream, { contentType?, signal? })` takes any `AsyncIterable<Uint8Array>`. A stream that fits one
        part (`partSize`, 16 MiB by default, at least S3's 5 MiB) is one PUT; a longer one is a multipart upload:
        initiate (`POST ?uploads`), one `PUT ?partNumber&uploadId` per part, complete (`POST ?uploadId` with the parts
        and their ETags; an `<Error>` in a 200 answer counts as failed). Parts go one after the other, so memory holds
        at most two; at most 10,000 parts, 160 GB with the default. So a streamed dump goes to S3 without a temporary
        file or a 5 GB cap.
      - A part is sent again from its buffer on a retry. A part that fails for good, a stream that throws or an aborted
        `signal` (a lost lease, a stopping worker) aborts the upload (`DELETE ?uploadId`), so no parts are left to be
        paid for; the error thrown is the original one.
      - `list(prefix)` pages through ListObjectsV2 (continuation tokens; keys, sizes and times read with patterns, XML
        entities decoded), for backup retention. `getStream(key)` reads an object as a stream. A request may set its
        own time limit: a part of an upload gets 5 minutes and a stream being read 6 hours.

14. **A trash for entries and media** (Dimitri, 14 November 2026). Deleting an entry or a media item moves it to the
    trash instead of removing it: restored, it is back as it was; deleted forever, it is gone; retention empties the
    trash after its period (`trash`, 30 days by default, set by admins under Retention like the other periods,
    [0018](0018-privacy-and-the-european-market.md)).
    - 14.1. **Where it is kept.** Media keeps it on its own row (`media.deleted_at`, `deleted_by`). A collection's
      tables are its own, a plugin's in the plugin's migrations, so entries keep it in one table of their own,
      `entry_trash (collection, entry_id, title, deleted_at, deleted_by)`, as reviews and releases key their items; the
      entry's rows, versions and translations stay where they are.
    - 14.2. **Gone for every read but the trash's.** Lists, gets, saves, publishes (a schedule or a release then fails
      on it as on a deleted entry), versions, relation pickers, references (a reference to it is missing), the search
      index, the instance's export, the content API and the public media reads. Its files stay stored and count toward
      the limits until it is deleted forever. A plugin that reads its collections' tables itself uses `notInTrash` or
      `trashedEntryIds` (plugin SDK).
    - 14.3. **What uses what.** Trashing is refused while something outside the trash uses the item, as deleting was.
      An entry in the trash doesn't keep what it uses out of the trash, but its rows still hold it: deleting that
      forever waits until the entry is gone (named "in the trash"), and restoring the entry waits until what it uses
      is back.
    - 14.4. **Published state and addresses.** Trashing unpublishes and asks for a rebuild when it was live; restoring
      gives a draft with every version (a collection without drafts is live again). A trashed entry keeps its unique
      values (slugs, a plugin's one default or one template): another that takes one is refused, naming the trash.
    - 14.5. **Events.** Trashing fires what deleting fired: `entry.deleted` (paths forget its addresses, reviews are
      withdrawn, search drops it; plugins hear it in `on`). Restoring fires `entry.saved`.
      Deleting forever fires nothing: every listener acted at the trash.
    - 14.6. **Permissions and audit.** The collection's `delete` action, or `media.delete`, for trashing, restoring and
      deleting forever; the Trash lists only what the team member may delete. Audited as `collections.<slug>.trash`,
      `.untrash` and `.purge`, and `media.trash`, `media.untrash` and `media.purge` (`collections.<slug>.restore` is
      restoring a version).
    - 14.7. **The admin.** One Trash screen under Content lists entries and media together, newest first, with a filter
      by type, Restore, Delete forever and Empty trash (both confirmed). Deleting an entry or a media item asks nothing:
      it loses nothing, and the toast right after has Undo. The API: `/api/trash` (list, empty), `/api/trash/entries/:slug/:id` and
      `/api/trash/media/:id` (restore, delete forever).
    - 14.8. **Who owns what.** Each owner keeps its mark and its own trashing, restoring and deleting forever: entries
      `entry_trash` (`features/entries/server/trash.ts`), media its row (`features/media/server/trash.ts`). The Trash
      screen, "Empty trash" and retention's `trash` kind are the `trash` feature's (`features/trash`), a part above
      entries and media that lists both through their services and empties each item through its owner's.

15. **Importing entries into one collection, and exporting them** (Dimitri, 14 November 2026; kernel additions KA13;
    moved into the official `import` plugin in batch E5, 18 November 2026, as [0049](0049-what-belongs-in-core.md)
    says entry import and export are plugins). A team member imports a CSV or JSON file into one collection: each row
    becomes a new draft, or a new draft version of the entry it names. Nothing is published or deleted, and a dry run
    comes first. This is not the instance import of [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
    point 11.7, which fills an empty instance and stays in core. Core keeps what the plugin builds on, in the SDK
    (experimental): `checkEntryWrite`, how a field reads and writes a cell (`fieldFromText`, `fieldToText`),
    `findEntriesBySlug`, `getEntryText`, `entryTitle`, `roomForEntries` and `mediaIdsByFilename`.
    - 15.1. **The file.** CSV in the dialect SHADE's own exports write (UTF-8, an optional byte order mark, a header
      row, commas, RFC 4180 quotes with newlines in cells, CRLF or LF, and the `'` before a value a spreadsheet would
      take for a formula taken off again), or JSON, an array of objects. At most 5 MB and 5,000 rows. The admin reads
      the file as UTF-8 and sends its text; the plugin's routes take a body of 6 MB (`bodyLimit`, a session route's
      own limit instead of the default one). Columns map to the collection's top-level fields by name; a column that
      names no field, or in CSV a field one cell can't hold (groups, repeaters, many relations, emails, rich text,
      links, json), is reported and ignored. Each field type says how a cell's text becomes its value (`fromText` on
      its server part) and how its value is written in one (`toText`): numbers with a dot for decimals, money in euros
      (cents in JSON, as in the API), yes or no as `true`/`false`, `yes`/`no`, `ja`/`nee` or `1`/`0`, dates as the API
      takes them; an empty cell is no value. A relation names its entry by id or by its collection's slug, a file or
      image by id or by its file name; one not found, or found twice, is the row's error.
    - 15.2. **Which entry, which language.** A row updates the entry its `id` column names (one that doesn't exist, or
      is in the trash, is an error), else the one whose slug field holds its slug (in the row's language first, then
      the default one), which then stays as it is; otherwise it is a new entry. An update keeps what the row leaves out.
      The language is a `locale` column, else the one chosen for the whole file, else the default; a row in another
      language is that language's text of an existing entry, so it must find one, and takes only fields with text per
      language.
    - 15.3. **The dry run** (`POST /api/plugins/import/check`) checks every row as the save would
      (`checkEntryWrite`): the action, the data, the field rules of the member's role (decision
      [0006](0006-accounts-roles-and-permissions.md) point 16), its entry limit for an update (point 17), the owner's save
      checks, references and unique values,
      with point 14.4's message for a value an entry in the trash keeps. It adds what only the whole file can break:
      a unique value twice in it, and the entries limit ([0002](0002-an-instance-anywhere-docker-runs.md) point 17)
      for its new entries. It answers per row: a new draft, an update of which entry, or each error with its field.
      Nothing is written.
    - 15.4. **The run** (`POST /api/plugins/import/imports`) checks the file again. Rows with errors refuse it, unless
      the member chose to skip them (off by default): they are then kept as skipped, with why. The rows to save wait on
      a row of the plugin's `import_runs`, and its job `batch` saves them 100 per job, each through `createEntry` or
      `saveEntry`, as the member who started it with their role as it is when the row runs
      ([0050](0050-one-permission-model.md) point 11: the member run starts in the session route and is read again for
      every row): permissions, field rules, versions (note "Imported") and the audit log are a save's, never the
      plugin's. A member no longer active stops the import. A row that fails is recorded with why and the rest goes
      on. Each row's progress is kept as soon as it is saved, under a claim of the import rather than a lock, so a
      worker that stops redoes at most that one row. The plugin keeps this batching of its own: KA11's data migrations
      (background data tasks) don't fit, since they are registered in code, one per release, not started by a member
      with a file (Dimitri, 18 November 2026). Starting is audited as `import.start`.
    - 15.5. **Who.** Read on the collection, and create or update: per row, a new entry needs create and an update
      update. Singletons and collections without drafts (where every save is live) are refused. A session only, never
      a token. The result (`GET /api/plugins/import/imports/:id`) and the CSV of the rows that were skipped or failed,
      with their errors (`GET …/imports/:id/problems.csv`, SHADE's CSV dialect), are for the member who started it and
      for admins: they hold what was in the file. An import is deleted 30 days after it ended, through retention (the
      plugin's kind `import.imports`, set by admins like the others, [0018](0018-privacy-and-the-european-market.md));
      one still running stays.
    - 15.6. **The admin.** The plugin's button on every collection's list (the `admin` part's `listActions`), Import
      and export, opens its page for that collection: the file, the language of its rows, Check, the table of what
      each row does, "Skip the rows with errors", then Import, for members with create or update. The result screen
      follows the job every 2 seconds and lists the rows that were not imported, with the CSV to download.
    - 15.7. **The export** (`GET /api/plugins/import/export.csv?collection=<slug>&locale=<code>`), on the same page for
      members who may read the collection: every entry's working copy as CSV in SHADE's dialect, `id`, `locale`, then
      each top-level field one cell can hold, written as the import reads it, so the file goes back in. The fields the
      member's role hides are left out. In another language than the default, only the fields with text per language,
      in that language's stored text.

## Rejected alternatives
- **One `entries` table with a JSON blob per row.** Simple, but unstructured: no typed columns, indexes, foreign keys or
  join tables, hard to query and relate.
- **Plugins adding field kinds.** Field kinds are a fixed, typed table the planner, the admin's editors, translations
  and validation all know; a plugin's kind would touch all of them. A decision of its own if ever needed.
- **Adding translations after launch.** Every collection's tables change; after launch that means migrating every
  client.
- **Pages choosing their own languages.** Languages are the site's; every entry exists in every language.
- **Custom queries or code from team members in data sources.** Parameters, filters and bindings only, all validated.
- **Media and settings importing entries** to ask what refers to them: against the layers. The references registry
  answers instead.
- **A `deleted_at` column on every collection's table** (point 14): every plugin's migrations would carry it, and the
  generator with them. One table of entries keeps it once.
- **Renaming a trashed entry's slug** to free it (point 14): restoring could then clash or need a new address; a slug
  kept until the entry is deleted forever restores safely.
- **A second database for a plugin's or a client's data.** Loses transactions, foreign keys, privacy and retention
  queries and the single backup ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
- **Keeping `ILIKE` for search** (point 12): no stemming, no ranking, no other languages, and a full table read per
  search.
- **A generated `tsvector` column on each collection's table** (point 12): the other languages are in the `_locales`
  tables, json fields need a plugin's code, and every collection's migration would carry it. One index table is simpler.
- **Trigram search (`pg_trgm`) now** (point 12): finds typos and parts of words, which suits "find as you type" in the
  admin; deferred, since it needs the extension (not every hosted Postgres allows it) and ranks words poorly. Possible
  later beside the full-text index.
- **An outside search service (Meilisearch, Typesense, Elasticsearch, OpenSearch)** (point 12): better typo tolerance
  and facets, but a second store to run, back up and keep in step
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 1). Deferred: a client that needs one gets it
  as a client service ([0002](0002-an-instance-anywhere-docker-runs.md) point 14) fed from the same events.
- **Pagefind for every frontend** (point 12): it indexes built HTML; an app, a server-rendered site or the admin has
  none.
- **Keeping the AWS SDK for S3** (point 13): it works, AWS maintains it, Cloudflare recommends it for R2, and a
  developer taking an instance over knows it. But 26 packages run with the API's rights on every instance for a few
  requests whose signing is a published algorithm.
- **`aws4fetch`** (signing only, point 13): it would remove most of the packages, but is still a dependency outside our
  control for about a hundred lines that are easy to test against published examples.
- **The MinIO client (`minio`)** (point 13): built for any S3-compatible service, but a large dependency of its own.
- **Bun's built-in S3 client** (point 13): SHADE runs on Node.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An oversized request body | The API refuses bodies over its limit with 413 | `apps/api/test/bootstrap/app.test.ts`: "rejects bodies over the limit with 413" |
| Prototype keys or an oversized tree in a page's content | The website plugin's check (`readTree`) refuses `__proto__` before any schema reads the input, and size and depth on the raw input | `packages/tree/test/validate.test.ts`: "refuses __proto__ and constructor keys in attributes, props and texts", "refuses a deeply nested input before parsing it, without overflowing the stack", "refuses a huge flat input cheaply" |
| A value that doesn't fit its column: an option not offered, media of the wrong kind, a reference to nothing | Each field kind validates; the collection service checks references and media kinds | `shade/test/features/entries/server/collections.test.ts`: "validates select options and enforces collection permissions", "checks that media is the kind its field takes; a json field's check decides for its value", "checks references exist on save and alt text on publish"; `plugins/website/test/server/trees.test.ts`: "takes media of the type each place takes, and refuses an image that isn't in the media library" |
| Two team members overwriting each other | Concurrent edits are guarded | `collections.test.ts`: "guards concurrent edits and skips snapshots for unchanged saves" |
| A draft reaching the content API, or filtering on private fields to learn them | Public reads give published versions and public fields only | `collections.test.ts`: "keeps drafts off the public API until published, and restores old versions as new ones", "lets the public API filter, search and sort only on public fields" |
| A data source returning drafts, private fields or more than 100 items | Resolvers read published, public fields; parameters validated and capped | `shade/test/features/data/server/sources.test.ts`: "offers a source per public collection, with settings and item fields", "resolves published items with validated, capped settings, in a language" |
| A switched-off plugin's source still answering | Sources of a plugin that is off disappear | `sources.test.ts`: "takes plugin sources, which disappear while their plugin is off" |
| A loop over a source that doesn't exist, or with parameters it refuses | The website plugin's check looks an Each's source, and a component's `source` property, up in the registry (`findDataSource`, `dataSourceParameterIssues`) | `sources.test.ts`: "finds a source by name for a check, and says what its settings refuse"; `plugins/website/test/server/bindings.test.ts`: "checks the loops of a tree over its data sources: Each nodes and component instances" |
| A data token reaching other collections, writing with a read grant, or reaching collections with addresses | Grants per collection; collections with addresses refused | `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token", "needs collections for a data token, and only for a data token" |
| A file claiming to be an image | The type is sniffed from the content | `shade/test/features/media/server/media.test.ts`: "refuses files that are not allowed images, whatever they claim" |
| A page or script uploaded as a video, audio or captions, or a huge file | Signatures checked, never the claimed type; captions served as `text/vtt` with `nosniff` and `default-src 'none'`; 100 MB for video and audio, 20 MB for the rest | `shade/test/features/media/server/sniff.test.ts`: "knows WebVTT: UTF-8 text starting with WEBVTT, after an optional byte order mark"; `media.test.ts`: "keeps video, audio and captions as uploaded, by their signature, with a larger limit for video and audio"; `apps/api/test/http/middleware/uploads.test.ts`: "serves a video for the browser's player, and captions as text/vtt that never runs as a page" |
| Deleting media that is still used | Usage from the references registry guards deletes; entries in the trash guard deleting forever | `media.test.ts`: "reports usage, guards deletes and rebuilds the site when live images change"; `trash.test.ts`: "keeps media used by an entry in the trash from being deleted forever, and lists the trash newest first by type"; `shade/test/features/references/server/references.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| An item in the trash still reached: on the site, by a reference, or deleted forever while something uses it (point 14) | Trashing unpublishes; every read leaves it out; a reference to it is missing; a lock on the row, then the trash read in a statement of its own, so a save under way either commits first and is seen or finds it gone; deleting forever counts users in the trash too | `shade/test/features/entries/server/trash.test.ts`: "moves a deleted page to the trash: off every read, unpublished with a rebuild, and back as a draft with its versions", "refuses to trash what live entries use, and to delete forever what anything uses, the trash included"; `collections.test.ts`: "refuses a link to a page whose delete is under way, rather than linking to a page in the trash (concurrency pass)" |
| Changing the default language under existing content | Settings refuse it once there is content | `shade/test/features/settings/server/settings.languages.test.ts`: "fixes the default language once there is content" |
| A translation changing structure, or two entries with one slug in a language | Other languages write translatable text only; translated slugs unique per language | `shade/test/features/entries/server/translations.test.ts`: "only changes translatable text and refuses anything else", "keeps translated slugs unique per language" |
| A json field's value that no plugin checked: its plugin removed or switched off, or a check that gives no answer | Refused with the field's path, never stored unchecked | `shade/test/features/entries/server/field-checks.test.ts`: "refuses a field whose check no plugin registers", "refuses a field whose check is a plugin's that is switched off" |
| A draft or a hidden field found through the site's search or its highlights (point 12) | The content API's search reads only `published` rows, built from public fields of collections with a public API; highlights come from those fields only | `shade/test/features/search/server/search.test.ts`: "shows drafts only to the admin, and only the published version to the site", "never indexes a field the public API hides, for the site" |
| A token or team member finding entries of a collection they may not read (point 12) | The route leaves out collections the token may not read; admin lists check `collections.<slug>.read` first (no per-entry permission exists) | `search.test.ts`: "searches only the collections the caller may read and a collection that has a public API" |
| A query that costs the database a lot (point 12) | 200 characters, `websearch_to_tsquery`, a rate limit, a 3-second statement timeout, 50 a page and 500 results | `search.test.ts`: "knows websearch syntax: quotes, or and -word, and never fails on odd input", "refuses input past its limits and pages with a cursor"; `e2e/tests/search.spec.ts` |
| Highlights carrying script into a page (point 12) | Plain text with ranges, never HTML | `shade/test/features/search/server/text.test.ts`: "turns marked text into plain text with ranges, never HTML" |
| An erased person's text staying in the index (point 12) | The index follows the entry: deleting or erasing an entry removes its rows; the index is registered with the privacy registry as derived data | `search.test.ts`: "queues one job per entry after a change, and takes the entry out when it is deleted"; `shade/features/search/server/kept-data.ts` |
| A plugin's `searchText` running long or crashing (point 12) | A thread task with a time and memory budget; a failure leaves the field out and is logged | `shade/test/kernel/plugins/search-text-task.test.ts`: "fails the run, not the caller, when the function throws; and refuses a name the plugin does not have" |
| A signing mistake that lets a request through for the wrong key or bucket (point 13) | The signature covers the method, path, query, host and content hash; the in-memory S3 checks each request's signature | `shade/test/features/media/server/files/s3.test.ts`: "signs as AWS's published example for S3 does (GET Object with a range)", "puts, reads, checks and deletes objects, path-style under its prefix" |
| The secret key appearing in an error or log, or keys escaping the prefix (point 13) | Errors are built only from action, key, status and S3's code; the secret only derives the signing key; `checkKey` refuses unsafe keys | `s3.test.ts`: "refuses unsafe keys and reports S3 errors without credentials" |
| A slow or failing S3 service holding requests (point 13) | A time limit per attempt, at most three attempts, never after a refusal; the breaker stops calls once it opens | `s3.test.ts`: "tries again after a busy or failing answer, at most three times, and never after a refusal", "gives an upload time that grows with its size, so a 100 MB video fits on a slow line (codebase review F7)", "counts a request's three attempts as one failure for its breaker, and stops once it opens (decision 0019 point 13)" |
| An upload that fails halfway leaving parts to be paid for (point 13) | A failed part, a broken stream or an aborted signal aborts the multipart upload | `s3.test.ts`: "tries a failing part again, and aborts the upload when a part or the stream fails for good", "stops when its signal aborts, and aborts the upload" |

What the tree's gate refuses beyond this (scripts, embeds, bindings) is in [0014](0014-pages-are-a-typed-node-tree.md).

## Consequences
- Data is organised like an application written for it: real columns, indexes, foreign keys, join tables.
- Schema changes are migrations; renames are confirmed, destructive changes visible in review. Releases only add tables
  and columns ([0002](0002-an-instance-anywhere-docker-runs.md)).
- Every collection has `_locales` tables where it has translatable fields; a one-language site stores nothing extra.
- Plugins mostly contribute data sources and a few specialised components; team members compose the rest (old 0013).
  With components as data ([0014](0014-pages-are-a-typed-node-tree.md)) this holds more than ever.
- `findMediaReferences` (media ids anywhere in stored JSON, `shade/fields/references.ts`) is exported from
  `exports/core.ts` and the SDK, not re-exported by the media service (old 0051).
- What was a compile error between parts is a missing registration: `shade/test/features/references/server/references.test.ts`
  checks that loading SHADE (`exports/core.ts`) registers the entries part's answers, and tests that call media or
  settings directly load entries, as the API does. Lower parts ask, higher parts register: the pattern of address
  sources (`paths`), save and publish checks, the entries' search registry and the manifest's feature parts.
- A plugin brings its collections' tables in its own migrations; core's migrations hold none of a plugin's.
- Search (point 12) brought a part, a table, two queue jobs and a schedule, a content API route, a field option, a
  manifest part beside `fieldChecks` (`searchText`, in the SDK contract,
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md)) and a client function. The index roughly doubles the stored
  size of the text it covers; Postgres handles that well into the hundreds of thousands of entries an instance holds.
- The image carries no AWS SDK (point 13): 26 fewer packages and about 8 MB less on every instance, and fewer entries in
  the dependency audit. SHADE maintains its own signing and request code and its tests; a change to Signature Version 4
  or to how a provider reads it is ours to follow, though both have been stable for years. A developer taking over an
  instance reads SHADE's code for S3 instead of the SDK they may know.

## Revisit when
- Admin-defined content types are wanted: generate the same tables and migrations from the admin.
- A client needs data that must live outside Postgres: a data source over it, not a second database.
- A plugin needs a field kind that isn't there: a decision of its own.
- Live data sources are built with the frontends' server islands.
- A client needs typo tolerance or facets that Postgres does poorly (point 12): then trigrams, or an outside search
  service as a client service.
- An instance's search index grows past a few million rows (point 12).
- SHADE needs much more of S3 (presigned uploads from the browser, lifecycle rules, object versioning; listing is met in
  a small way by point 13.6): then the SDK may be worth its weight again.
- A provider S3 is stored with refuses SHADE's requests in a way the SDK handles (point 13).

## History
- 21 October 2026: paths and names follow naming pull requests 2 and 3.
- 22 October 2026: paths and cited test titles follow the team and users rename (naming pull requests 6 and 7).
- 24 October 2026: media's drivers are the `files` port's (`FilesDriver`, `ctx.files`; naming pull request 11).
- 28 October 2026: pages are tree fields (editor plan C3); bindings and loops in trees checked against the data
  sources (C4a); a component's `source` property (C5b).
- 29 October 2026: blocks removed (editor plan C9): the blocks field, the block registry and data blocks; the fixture
  collections' blocks fields became tree fields.
- 7 November 2026: video, audio and captions in the media library (point 8), each of its kind in a tree (point 6).
- 7 November 2026: the json field, checked by the plugin that registers its check (point 6a; points 2 and 5 list
  it), the first step of moving the website editor's engine out of core.
- 7 November 2026 (step 2 of that move): the tree field is gone (points 5 and 6): a node tree is a json field the
  website plugin checks; the check gets the entry's other values; `jsonValueType` types a json field's value; item
  templates and the visual editor need a json field their plugin checks (point 6a).
- 7 November 2026 (step 6 of that move): a json field's check says what changed between two versions (point 6a).
- 11 November 2026: full-text search in Postgres accepted and built, its points 1 to 7; Pagefind stays (point 12; was
  0005 point 12). It replaced the `ILIKE` filter in the admin's lists and the content API.
- 11 November 2026: SHADE's own S3 client accepted and built, and the AWS SDK removed (point 13; was 0037). This
  reversed the rejection of "our own S3 signer" from old 0022.
- 11 November 2026: S3 requests go through a circuit breaker per bucket host (point 13.2).
- 11 November 2026: multipart upload, listing and streamed reads in the S3 client, with backups (point 13.6).
- 13 November 2026: an upload's time limit grows with its size (point 13.2; codebase review F7).
- 13 November 2026: 0036 and 0037 folded in (points 12 and 13); statuses and paths checked against the code.
- 14 November 2026: a trash for entries and media (point 14; kernel additions KA1).
- 14 November 2026: importing entries into one collection (point 15; kernel additions KA13).
- 14 November 2026: out-of-date translations per field, marked as done by editors (point 7.1; kernel additions KA14).
- 15 November 2026: the Trash screen and its period moved to a `trash` feature above entries and media (point 14.8;
  [0049](0049-what-belongs-in-core.md), batch S1).
- 15 November 2026: the "who uses this?" registries are `features/references` again (point 9;
  [0049](0049-what-belongs-in-core.md), batch S3).
- 16 November 2026: the search index hears entries through the event bus, its deliveries written in the entry's transaction
  (point 12.4; [0051](0051-one-event-bus.md), P2b part 2).
- 17 November 2026: the hooks `onEntryDelete` and `onEntrySave`, aliases of the entry events until 0.1.0, removed:
  plugins hear the events in `on` (point 14.5), batch K2 (mess review rank 2).
- 17 November 2026: published reads are indexed: the versions tables get the main table's indexes as plain ones, and
  `published_version_id` a unique one (point 3; read and publish speed RP1).
- 17 November 2026: the light published read, `listPublishedSummaries`, for lists of addresses (point 3; read and
  publish speed RP2).
- 18 November 2026: point 15 moved into the official `import` plugin (batch E5): its routes, table, job, retention kind
  and screens are the plugin's, core keeps the SDK parts it builds on, and the entries CSV export is added (15.7). The
  run saves as its member through [0050](0050-one-permission-model.md) point 11; its own batching stays, not data
  migrations (15.4).
- 18 November 2026: core has no built-in collection: `forms` moved to the forms plugin as `forms-forms` (Context; batch E3a).
- 19 November 2026: a search ranks only its 2,000 newest matches, and one word being typed comes newest first
  (point 12.6; batch G2a, from the performance review of 14 November 2026).
