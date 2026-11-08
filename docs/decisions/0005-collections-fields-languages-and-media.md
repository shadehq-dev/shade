# 0005 — Collections, field kinds, languages, media and data sources

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates SHADE's
data model: old records 0003 (collections as tables), old 0052 (field kinds and the blocks field, which the tree field
replaced), old 0015 (multi-language), old 0022 (S3 storage) and old 0013 (data sources), with the parts of old 0058
(point 7 and its amendment of old 0052), old 0043 (point 7), old 0044 (point 9) and old 0051 that are about data.

## Context
Every client keeps different data: team members, products, events, bookings, orders. Writing a module for each kind
would never end, and a generic table of entries with a JSON blob per row would be simple but leave the data
unstructured: hard to query, to index and to relate. So content types are collections, defined in code and compiled to
real SQL tables.

Translations change the tables of every collection. Adding them after clients have content would mean migrating every
client, so languages were part of the model before launch.

What changed against the old records:
- Pages, navigation, footer and posts are no longer core's built-in collections: they are the website plugin's
  ([0013](0013-website-editing-is-an-official-plugin.md)). Core's one built-in collection is `forms`
  (`shade/features/entries/shared/builtin/forms.ts`) today. It moves to the forms plugin, which owns the form builder;
  core keeps only the forms intake ([0010](0010-services-shade-gives-plugins.md); to be built).
- Pages are not lists of blocks: the blocks field, the block registry and data blocks are gone. A page's content is
  a node tree of HTML elements and components ([0014](0014-pages-are-a-typed-node-tree.md)) in a json field the website
  plugin checks (point 6a); this record keeps what the field is.
- Data blocks became Each nodes, and components with a `source` property, over data sources. Data sources stay in
  core.
- The part that plans tables is named by its own name, entries, so no general word for SHADE's insides creeps in.
- Postgres stays the only database of record; Redis holds only work in flight
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). Nothing in this record lives in Redis.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): team members
  (was editors, as people), the content API (was the read API, `/api/v1/content`), `Published*` shapes (was `Public*`),
  the team part (`features/team`, was the users part), the forms intake (was the form feature).

## Decision
1. **Collections are defined in code.** `defineCollection`, versioned in git, reviewed in pull requests.
   - A generator turns collections into Drizzle tables; drizzle-kit writes SQL migrations, reviewed like any change.
     Renames must be confirmed; destructive changes show in review.
   - Every table, column and constraint name must fit Postgres's 63-byte limit: the generator refuses longer names, and
     shortens an index name that is too long with a stable hash at its end (`shade/features/entries/shared/plan.ts`), so
     the name never drifts between migrations (old 0012). The golden schema test,
     `apps/api/src/console/collections.test.ts`, checks the generated file matches core's built-in collections.
   - Core's generated file (`shade/features/entries/server/collections.generated.sql.ts`) holds core's built-in
     collections only. A plugin's collections are its own: `shade-plugin collections` generates their tables with the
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

   JSON only where the value is a document: rich text, node trees and a plugin's documents (json fields, point 6a). Everything else is real columns, indexes, foreign
   keys and join tables, as in an application written for the data.
3. **Drafts and history.** The main table is the working copy. `<collection>_versions`, with the same typed columns,
   holds immutable snapshots; `published_version_id` points at the live one.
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
     value (point 6a).
6. **No tree field.** Core had one (`shade/fields/tree`, 28 October to 7 November 2026) that ran `validateTree` and
   the manifest parts `treeComponents`, `treeEmbeds`, `treeRoles` and `treeInteractions`. A node tree is now a json
   field's value (point 6a) that the plugin keeping the site checks: the website plugin's `website:tree`, with its
   components, embeds, roles, interactions and media types ([0014](0014-pages-are-a-typed-node-tree.md) points 8 and
   9). Core still finds the links and media inside it, and checks that they exist.
6a. **The json field** (`shade/fields/json`; Dimitri, 7 November 2026, the first step of moving the website editor's
   engine out of core) holds a JSON value that a plugin decides: `{ kind: 'json', name, check: '<plugin>:<name>' }`
   names a check the plugin registers in its manifest's `fieldChecks`, `{ check(value, context, stored), empty() }`.
   Core knows nothing of the value's shape; it is the way a plugin keeps a document of its own in a collection (the
   website plugin's node trees).
   - When an entry is created, saved, restored or published, the collection service runs the check of every json
     field it holds, in groups and repeaters too; a value that is missing is the check's `empty()`. The check gets
     where it runs (the plugin's context, the database, the collection, the entry and its other values as written,
     the field's path, the mode and whether it is a save or a publish; a publish runs it in the precheck and again in
     the publish's transaction, so it does nothing slow) and can read the field's stored value;
     the value it gives back is stored, and any issue refuses the save, under the field's path.
   - Deny by default: a field whose check no installed plugin registers, or whose plugin is switched off, can't be
     saved or published. A plugin's own collection that names a check of that plugin it doesn't have fails the load.
   - Its media and links to entries are found anywhere in it, as in a tree (`findMediaReferences`, `findEntryLinks`);
     a file may be of any kind there, since only the check knows what each place takes.
   - It has no `required` or `defaultValue` (its check decides what is empty and what may be published), is never
     translated, and is for collections only: settings and data source parameters may not hold one. Its column is a
     nullable `jsonb`; `valueType: { name, from }` types it in the generated tables, and made with
     `jsonValueType<V>(name, from)` types the entry's data too (`EntryData`).
   - An item template's collection (point 9, [0013](0013-website-editing-is-an-official-plugin.md)) and the visual
     editor need a top-level json field checked by one of the collection's plugin's own checks. The admin shows how much it
     holds and which plugin checks it, read only: the plugin edits it in a screen of its own.
   - What changed in it between two versions is the check's plugin's to say (7 November 2026, step 6 of moving the
     website editor's engine out of core): a check may have `changes(before, after, { locale })`, which gives plain data
     the version history, reviews and AI changes show as it is (`ValueChanges`: at most 200 changes, each added,
     removed, moved or changed, with what it is, a few of its words and what changed in it, and a note; every text by
     the plugin's admin text key, [0029](0029-error-messages-by-key.md), or as it is). Core compares versions on the
     server (`compareEntryVersions`), since a plugin's code runs there; a field whose check has none, or whose plugin is
     off, is changed as a whole. Core never recognises a value by its shape.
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
     holding a node tree holds both in one value: its texts, and every translatable attribute or property, are `{ [language]: string }`
     ([0014](0014-pages-are-a-typed-node-tree.md)).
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
     language's text, the rest locked. A text view listing every text on a page with the default language alongside and
     missing translations marked (old 0015) is to be built in the website plugin's editor.
   - **Preparing a language**: added in settings as "not visible yet", translated, then made visible. A new language
     appears on every entry at once, with fallback text until translated. Removing a language keeps its text, so adding
     it again brings it back. Entries in a hidden language are not public; preview links can show them.
   - **Addresses**: the default language without a prefix (`/about`), others with one (`/en/about`); the home page is
     `/` and `/<code>`; translated slugs, falling back to the default slug (on a collision the translated one wins and
     the other entry is left out of that language); `hreflang` alternates with `x-default`, `<html lang>`, and a sitemap
     per language, and a language switcher, one of the website plugin's starter components over `page.languages`. The
     website plugin renders these ([0013](0013-website-editing-is-an-official-plugin.md)).
   - Media alt text is per language, falling back to the default. Data sources, item pages, plugin emails and the AI
     tools follow the language asked for.
8. **Media.**
   - Uploads are typed by their content, not by what they claim; image metadata is stripped and variants made; PDFs are
     documents (no variants, no alt text needed); WOFF2 web fonts are kept for plugins that use them. Files are replaced
     and cropped in place (same id, alt text and focal point). A used item cannot be deleted; an unused one goes with
     every stored file, and files the storage would not delete are remembered and deleted later.
   - Amended 7 November 2026: video (MP4, WebM), audio (MP3) and captions (WebVTT) are media too, for the website's
     `video`, `audio`, `source` and `track`. Each is recognised by its signature, never by what it claims: MP4 an
     `ftyp` box at offset 4 with a video brand (not audio-only `M4A ` or QuickTime), WebM an EBML header whose DocType
     is `webm`, MP3 an ID3 tag or a Layer III frame header, WebVTT UTF-8 text starting with `WEBVTT` (after an optional
     byte order mark) (`shade/features/media/server/sniff.ts`). They are kept as uploaded: no re-encoding, no variants,
     and their metadata stays (stripping it would need a new dependency); the upload screen tells editors so. Video and
     audio may be 100 MB a file (`MAX_PLAYABLE_UPLOAD_BYTES`); images, PDFs, fonts and captions keep 20 MB, and a
     request keeps 200 MB, so one video fits. A file is replaced only by one of its own kind (a video by a video).
     `/uploads` serves them with `nosniff`: video and audio without a content policy (opened on their own they play in
     the browser's player, which `default-src 'none'` would block), captions as `text/vtt` with `default-src 'none'`
     (text that never runs as a page) and CORS, which a captions track loaded from another origin needs.
   - Media is stored on the local volume or in an S3-compatible bucket (AWS, Scaleway, Hetzner, Cloudflare R2, MinIO,
     RustFS), behind `FilesDriver`, the `files` port's drivers (`shade/features/media/server/files/`, on the service
     context as `ctx.files`). Nothing outside the driver knows which client it is. The local volume serves one container
     only: once an instance runs more than one container, S3 is required for files
     ([0002](0002-an-instance-anywhere-docker-runs.md), scaling).
   - S3 goes through **`@aws-sdk/client-s3`** (`files/s3.ts`), the SDK AWS maintains and Cloudflare recommends for R2,
     which any developer taking over an instance knows. It uses four commands: PutObject, GetObject, DeleteObject and
     HeadObject.
   - Checksums only where S3 requires them (`requestChecksumCalculation` and `responseChecksumValidation:
     'WHEN_REQUIRED'`): the SDK's default CRC32 headers are refused by some S3-compatible services.
   - Errors name the action, the key, the HTTP status and S3's error code, never the credentials. Each call times out
     after 30 seconds; the SDK retries at most three times. Unsafe keys are refused.
   - A provider that needs something special (a region name, path-style addressing) is configured through
     `STORAGE_S3_*`, not code.
   - Tests answer the SDK's HTTP requests with an in-memory S3. A real-server test runs when `SHADE_TEST_S3_ENDPOINT`
     (with `SHADE_TEST_S3_ACCESS_KEY_ID` and `SHADE_TEST_S3_SECRET_ACCESS_KEY`) is set and makes its own bucket; it was
     run against RustFS (`rustfs/rustfs`, Apache 2.0), since MinIO no longer publishes a public image. CI runs only the
     unit tests: no extra image pull per run.
   - Private file storage per plugin (the capability `files`) will use the same drivers
     ([0010](0010-services-shade-gives-plugins.md); to be built).
9. **"Who uses this?" is answered by the parts that know** (`shade/features/usage`, was `references`). The registry holds questions,
   not data: `findMediaUsers(db, mediaId)` and `hasContent(db)`. A part that can answer registers when it loads
   (`registerMediaUsers`, `registerContentCheck`, by name; registering a name again replaces it); the asking part reads
   every answer without knowing who gave it.
   - Entries answers for every collection, plugins' included, so plugins register nothing for their collections. A
     plugin that keeps media ids elsewhere (the website plugin's web fonts) answers through the `mediaUsers` manifest part.
   - A data token's collections are those with collection actions (`collections.<slug>.read` in the permission
     registry): the team part asks the permission registry, not entries. Data tokens never reach
     collections whose entries have an address of their own (`linkable`), as they never reached pages.
10. **Data sources.** Plugins and core register named sources (`shade/features/data/server/sources.ts`); pages loop
    over them instead of calling APIs themselves. A source declares:
    - **parameters** team members may change, as fields, validated and capped (at most 100 items);
    - **an item shape**: the fields that come out;
    - **a resolver**: server code returning published content and public fields only.

    Built:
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
      starter components are such components. When a tree is saved, the website plugin's check looks every source it names up in
      the registry (`findDataSource`) and checks its settings (`dataSourceParameterIssues`): the source exists and is
      on, and takes those settings. So a build never meets a loop it cannot resolve. Bindings read an item's fields
      with its `id` and its own page's `path` (the website plugin's `sourceItemType`).
    - The site resolves every loop on a page the same way for the static build, `/preview` and the editor's canvas:
      `pageSources` (`@shadestack/render`) finds the sources a tree reads, the site fetches their items with the read
      client's `shade.data(...)`, and the rendering core resolves the page with them
      ([0017](0017-frontends-and-the-rendering-core.md)).
    - Item templates and item pages are the website plugin's ([0013](0013-website-editing-is-an-official-plugin.md));
      core keeps item paths through its paths registry.

    To be built: live sources, whose resolver runs per request (fetched through a rate-limited visitor route or
    rendered as a server island, [0017](0017-frontends-and-the-rendering-core.md)), with a mode per source (at build,
    live or both) and the collections it reads, so publishing its data rebuilds what shows it. No custom queries and no
    code from team members, ever: the AI sets parameters and bindings like any validated setting.
11. **All of it lives in Postgres** ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)): collections,
    versions, translations, media rows and references. A client who needs data that lives elsewhere gets a data source
    over it, not a second database.

## Rejected alternatives
- **One `entries` table with a JSON blob per row.** Simple, but unstructured: no typed columns, indexes, foreign keys or
  join tables, hard to query and relate.
- **Plugins adding field kinds.** Field kinds are a fixed, typed table the planner, the admin's editors, translations
  and validation all know; a plugin's kind would touch all of them. A decision of its own if ever needed.
- **Adding translations after launch.** Every collection's tables change; after launch that means migrating every
  client.
- **Pages choosing their own languages.** Languages are the site's; every entry exists in every language.
- **Our own S3 signer** (about 80 lines with `node:crypto`) and **`aws4fetch`** (signing only). The official SDK is
  maintained by AWS, recommended for R2, and known to whoever takes an instance over; its few MB in the image are the
  price.
- **Custom queries or code from team members in data sources.** Parameters, filters and bindings only, all validated.
- **Media and settings importing entries** to ask what refers to them: against the layers. The references registry
  answers instead.
- **A second database for a plugin's or a client's data.** Loses transactions, foreign keys, privacy and retention
  queries and the single backup ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An oversized request body | The API refuses bodies over its limit with 413 | `apps/api/src/bootstrap/app.test.ts`: "rejects bodies over the limit with 413" |
| Prototype keys or an oversized tree in a page's content | The website plugin's check (`readTree`) refuses `__proto__` before any schema reads the input, and size and depth on the raw input | `packages/tree/src/validate.test.ts`: "refuses __proto__ and constructor keys in attributes, props and texts", "refuses a deeply nested input before parsing it, without overflowing the stack", "refuses a huge flat input cheaply" |
| A value that doesn't fit its column: an option not offered, media of the wrong kind, a reference to nothing | Each field kind validates; the collection service checks references and media kinds | `shade/features/entries/server/collections.test.ts`: "validates select options and enforces collection permissions", "checks that media is the kind its field takes; a json field's check decides for its value", "checks references exist on save and alt text on publish"; `plugins/website/test/server/trees.test.ts`: "takes media of the type each place takes, and refuses an image that isn't in the media library" |
| Two team members overwriting each other | Concurrent edits are guarded | `collections.test.ts`: "guards concurrent edits and skips snapshots for unchanged saves" |
| A draft reaching the content API, or filtering on private fields to learn them | Public reads give published versions and public fields only | `collections.test.ts`: "keeps drafts off the public API until published, and restores old versions as new ones", "lets the public API filter, search and sort only on public fields" |
| A data source returning drafts, private fields or more than 100 items | Resolvers read published, public fields; parameters validated and capped | `shade/features/data/server/sources.test.ts`: "offers a source per public collection, with settings and item fields", "resolves published items with validated, capped settings, in a language" |
| A switched-off plugin's source still answering | Sources of a plugin that is off disappear | `sources.test.ts`: "takes plugin sources, which disappear while their plugin is off" |
| A loop over a source that doesn't exist, or with parameters it refuses | The website plugin's check looks an Each's source, and a component's `source` property, up in the registry (`findDataSource`, `dataSourceParameterIssues`) | `sources.test.ts`: "finds a source by name for a check, and says what its settings refuse"; `plugins/website/test/server/bindings.test.ts`: "checks the loops of a tree over its data sources: Each nodes and component instances" |
| A data token reaching other collections, writing with a read grant, or reaching collections with addresses | Grants per collection; collections with addresses refused | `apps/api/src/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token", "needs collections for a data token, and only for a data token" |
| S3 errors leaking credentials, or keys escaping the prefix | Errors name action, key, status and code only; unsafe keys refused | `shade/features/media/server/files/s3.test.ts`: "refuses unsafe keys and reports S3 errors without credentials" |
| A file claiming to be an image | The type is sniffed from the content | `shade/features/media/server/media.test.ts`: "refuses files that are not allowed images, whatever they claim" |
| A page or script uploaded as a video, audio or captions, or a huge file | Signatures checked, never the claimed type; captions served as `text/vtt` with `nosniff` and `default-src 'none'`; 100 MB for video and audio, 20 MB for the rest | `shade/test/features/media/server/sniff.test.ts`: "knows WebVTT: UTF-8 text starting with WEBVTT, after an optional byte order mark"; `media.test.ts`: "keeps video, audio and captions as uploaded, by their signature, with a larger limit for video and audio"; `apps/api/test/http/middleware/uploads.test.ts`: "serves a video for the browser's player, and captions as text/vtt that never runs as a page" |
| Deleting media that is still used | Usage from the usage registry guards deletes | `media.test.ts`: "reports usage, guards deletes and rebuilds the site when live images change"; `shade/test/features/usage/server/usage.test.ts`: "has the answers of the entries part once SHADE has loaded" |
| Changing the default language under existing content | Settings refuse it once there is content | `shade/features/settings/server/languages.test.ts`: "fixes the default language once there is content" |
| A translation changing structure, or two entries with one slug in a language | Other languages write translatable text only; translated slugs unique per language | `shade/features/entries/server/translations.test.ts`: "only changes translatable text and refuses anything else", "keeps translated slugs unique per language" |
| A json field's value that no plugin checked: its plugin removed or switched off, or a check that gives no answer | Refused with the field's path, never stored unchecked | `shade/test/features/entries/server/field-checks.test.ts`: "refuses a field whose check no plugin registers", "refuses a field whose check is a plugin's that is switched off" |

What the tree's gate refuses beyond this (scripts, embeds, bindings) is in [0014](0014-pages-are-a-typed-node-tree.md).

## Consequences
- Data is organised like an application written for it: real columns, indexes, foreign keys, join tables.
- Schema changes are migrations; renames are confirmed, destructive changes visible in review. Releases only add tables
  and columns ([0002](0002-an-instance-anywhere-docker-runs.md)).
- Every collection has `_locales` tables where it has translatable fields; a one-language site stores nothing extra.
- The image carries the AWS SDK (a few MB of `@aws-sdk/*` and `@smithy/*`), also for clients who store media locally.
- Plugins mostly contribute data sources and a few specialised components; team members compose the rest (old 0013).
  With components as data ([0014](0014-pages-are-a-typed-node-tree.md)) this holds more than ever.
- `findMediaReferences` (media ids anywhere in stored JSON, `shade/fields/references.ts`) is exported from
  `exports/core.ts` and the SDK, not re-exported by the media service (old 0051).
- What was a compile error between parts is a missing registration: `references.test.ts` checks that loading SHADE
  (`exports/core.ts`) registers the entries part's answers, and tests that call media or settings directly load entries,
  as the API does. Lower parts ask, higher parts register: the pattern of address sources (`paths`), save and publish
  checks and the manifest's feature parts.
- A plugin brings its collections' tables in its own migrations; core's migrations hold none of a plugin's.

## Revisit when
- Admin-defined content types are wanted: generate the same tables and migrations from the admin.
- A client needs data that must live outside Postgres: a data source over it, not a second database.
- A plugin needs a field kind that isn't there: a decision of its own.
- Live data sources are built with the frontends' server islands.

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
