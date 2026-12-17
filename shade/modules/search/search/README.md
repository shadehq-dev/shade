# Search

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Search](https://docs.shadehq.dev/guide/content/search) in the docs is made of in the code, and its tests (decision
[0008 point 12](../../../../docs/decisions/0008-content.md)).

## Code

- Table: `server/search.sql.ts`, `search_documents` (migration 0040): one row per entry, language and kind
  (`published` for the content API, `working` for the admin), with the title, the slug, the text by field (`parts`, best
  weight first: what highlights are made from), a weighted `tsvector` with a GIN index, the fingerprint the row was
  built under and the entry's time. `entry_id` is text (a singleton's id is 1). A collection without drafts has the same
  rows for both kinds; one without a public API has no `published` rows. Derived data: it can be emptied and built
  again from the entries. `search_normalize(text)` (same migration) is `unaccent` where the migration could create the
  extension, else the text itself; index and query both pass through it. Registered with the privacy registry as
  `search-index`, finding and erasing nothing of its own.
- The text: `server/text.ts` (which fields count and with what weight; pure): a field's `search: 'A' | 'B' | 'C' |
  'D' | false` (`BaseField.search`; `validateCollections` allows a weight only on text kinds), by default the title
  `A`, text and slug `B`, textarea and rich text (as plain text) `C`, the rest off, through groups and repeaters (a
  repeater's items one part per field path; `false` on a group or repeater leaves its inside out). A part is cut at
  50,000 characters and a document at 400,000; the `published` rows take only `publicApi.fields` (top-level names), the
  title and slug too. `server/language.ts`: the first part of a language's code picks a Postgres configuration (`nl` →
  `dutch`, `en` → `english`, `de` → `german`, `fr` → `french` and the others Postgres ships), `simple` without one or
  when the database lacks it (`pg_ts_config`). `server/search-text.ts` and `server/manifest.ts`: a trusted module's
  `searchText` for json fields (`{ <field check name>: (value, { language }) => string }`, each name one of its own
  `fieldChecks`; type `SearchText` in the SDK contract; a json field weighs `C` or its own `search`), run as the thread
  task `searchText:<name>` with 5 seconds and 128 MB per field and language; a failure leaves the field out with a
  warning.
- Upkeep: `server/indexer.ts` (`indexEntry` writes an entry's rows from its state, reading and writing in one
  transaction under the advisory lock `search.entry:<collection>:<id>`, so two jobs of one entry take turns and the later
  one never writes back what an unpublish took out; `rebuildPage` builds a collection a
  page at a time, `fingerprintOf` is what rows were built under) and `server/jobs.ts` (the queue `search.rebuild`, the durable
  subscriber `search.index` of the entry events `entries.entry.saved`, `.published`, `.unpublished` and `.deleted`
  (decision 0014; its deliveries wait while search is off), and the schedule `search.reconcile`, every minute on the
  worker, which queues the build of a collection that has entries and no rows, or rows of another fingerprint (its
  fields, a `searchText`, public fields, titles or the site's languages changed; `INDEX_VERSION` for the way text is
  made); a build is one chain of jobs per collection, 20 entries a page (`jobUnfinished` keeps it to one chain), and
  its last page removes rows of the old fingerprint; each chain of `search.rebuild` carries when it began, `startedAt`).
- Rebuilding from Settings: `server/rebuild.ts`: `rebuildSearchIndex` (admins only, `settings.update`; queues a build of
  every collection beside the chains under way, audited as `search.rebuild`) and `searchRebuildStatus` (whether a build
  is under way and how many entries it indexed, `SearchRebuildStatus`); `GET` and `POST /api/search/rebuild`
  (`apps/api/src/http/controllers/search.ts`, while the feature is on); the card `admin/components/SearchIndexCard.vue`
  on the Settings screen, which polls every 2 seconds while a build runs; texts in `admin/locales`.
- Searching: `server/query.ts`: `searchPublished` (the content API's route) and the searcher the entries' lists use
  (`registerEntrySearch` in `modules/content/entries/server/search-registry.ts`; a list uses its own text filter while the
  feature is off), both ordered by `matches`: one word being typed newest first, anything else ranked among the newest
  `RANKED_MATCHES` (2,000). Schemas in `shared/search.ts`.
- The admin's search palette: `searchEntries` (`GET /api/search/entries?q=`, behind `moduleOn('search')`,
  `EntrySearchQuery`: `q` 2 to 200 characters) over the `working` rows in the default language of every collection the
  team member may read (`content.read`, then each `collections.<slug>.read`), best first, at most five, each
  `{ id, title, detail, to }` opening the entry in its editor with its collection's name beside it; nothing while the
  feature is off. The admin asks it beside contacts and the modules' search sources (decision 0012 point 12).
- The entries give the index what it reads (`readSearchSource`, `entryIdsPage`, `modules/content/entries/server/searching.ts`).
- Route: `GET /api/v1/content/search?q=&lang=&collections=&limit=&cursor=` (`apps/api/src/routes/content.ts`, in the
  OpenAPI document), behind `moduleOn('search')`, rate limit `content.search` (120 a minute per token), which a
  collection list with `search` counts against too. `SearchQuery`: `q` 1 to 200 characters, `lang` a visible language,
  `collections` slugs, `limit` 1 to 50, `cursor` the offset of the next page as text, within the first 500 results; a
  3-second statement timeout answers UNAVAILABLE. Queries go through `websearch_to_tsquery`; the last word, cut out as
  letters and digits, is bound with `to_tsquery(word:*)` and normalised like the index (not after a `-` or inside a quote
  still open; a stem matches by its prefix: `ru` finds running, `runn` does not). Ranking is `ts_rank_cd`, then the
  entry's time, then the id. Each result has the collection, the entry's id, slug, title and highlights: up to two
  fields per hit, `ts_headline` with one fragment of at most 30 words, as `{ field, text, ranges }` (`[start, end)`),
  control characters as the marks (the index holds none), and an accent-free match given back in the field's own text
  when the two are as long. The client's `search(query, options)` (`createShadeClient`, `shade/sdk/index.ts`; exported
  with its types by `@shadestack/client`). A field's `search` option is in `fields/base.ts`.
- The admin and MCP: `listEntries` asks for the `working` rows of the default language, the 500 best matches, best
  first when the list has no sort of its own, after its own `collections.<slug>.read` check; MCP's list tools go through
  it. `listPublicEntries` (the content API's collection list, its `search` parameter) asks for the `published` rows of
  the language asked for.
- Switchable module: `shade/exports/modules.ts` has `switch: true` for it, so an admin can switch it off (decision 0003 point 20.5).

## Tests

- `test/modules/search/search/server/search.test.ts` (Postgres): stems, ranking (only the newest matches, one word being typed newest first) and highlights; quotes, `or` and `-word`;
  accents; drafts and the published version; a field the public API hides; collections the caller may read; limits and
  the cursor; the job per entry and the rebuild, also through the queue's jobs, a page at a time; the feature off.
- `test/modules/search/search/server/search-text.test.ts`: a json field's text from its module's `searchText`, none from a
  module that is off or a check without one, and a failing one left out and logged.
- `test/modules/search/search/server/text.test.ts`: weights, groups and repeaters, public fields, json text, control
  characters, the language configurations and the highlights' ranges.
- `test/kernel/modules/search-text-task.test.ts`: a module's `searchText` in the manifest and as a thread task.
- `test/modules/search/search/server/rebuild.test.ts` (Postgres): a build of every collection from Settings, its count until
  it is done, a second ask beside the chains under way, the audit entry, admins only.
- `e2e/tests/search.spec.ts`: the admin's list search and the site's search with a read token; the Settings card's
  rebuild with its progress, and the card gone with the feature off.
