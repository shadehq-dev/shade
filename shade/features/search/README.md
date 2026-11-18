# Search

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Search](https://docs.shadehq.dev/guide/content/search) in the docs is made of in the code, and its tests (decision
[0005 point 12](../../../docs/decisions/0005-collections-fields-languages-and-media.md)).

## Code

- Table: `server/search.sql.ts`, `search_documents`: one row per entry, language and kind (`published`
  for the content API, `working` for the admin), with the text by field (`parts`) and a weighted `tsvector`. Derived
  data: it can be emptied and built again from the entries. `search_normalize(text)` (same migration) removes accents
  where the database has `unaccent`.
- The text: `server/text.ts` (which fields count and with what weight; pure), `server/language.ts` (the language's
  configuration), `server/search-text.ts` and `server/manifest.ts` (a plugin's `searchText` for json fields, run as the
  thread task `searchText:<name>`).
- Upkeep: `server/indexer.ts` (`indexEntry` writes an entry's rows from its state, reading and writing in one
  transaction under the advisory lock `search.entry:<collection>:<id>`, so two jobs of one entry take turns and the later
  one never writes back what an unpublish took out; `rebuildPage` builds a collection a
  page at a time, `fingerprintOf` is what rows were built under) and `server/jobs.ts` (the queue `search.rebuild`, the durable
  subscriber `search.index` of the entry events `entries.entry.saved`, `.published`, `.unpublished` and `.deleted`
  (decision 0051; its deliveries wait while search is off), and the schedule `search.reconcile`, which queues the build of a collection that needs one; each
  chain of `search.rebuild` carries when it began, `startedAt`).
- Rebuilding from Settings: `server/rebuild.ts`: `rebuildSearchIndex` (admins only, `settings.update`; queues a build of
  every collection beside the chains under way, audited as `search.rebuild`) and `searchRebuildStatus` (whether a build
  is under way and how many entries it indexed, `SearchRebuildStatus`); `GET` and `POST /api/search/rebuild`
  (`apps/api/src/http/controllers/search.ts`, while the feature is on); the card `admin/components/SearchIndexCard.vue`
  on the Settings screen, which polls every 2 seconds while a build runs; texts in `admin/locales`.
- Searching: `server/query.ts`: `searchPublished` (the content API's route) and the searcher the entries' lists use
  (`registerEntrySearch` in `features/entries/server/search-registry.ts`; a list uses its own text filter while the
  feature is off), both ordered by `matches`: one word being typed newest first, anything else ranked among the newest
  `RANKED_MATCHES` (2,000). Schemas in `shared/search.ts`.
- The entries give the index what it reads (`readSearchSource`, `entryIdsPage`, `features/entries/server/searching.ts`).
- Route: `GET /api/v1/content/search` (`apps/api/src/routes/content.ts`), rate limit `content.search`, which a
  collection list with `search` counts against too; the client's
  `search` (`shade/sdk/index.ts`). A field's `search` option is in `fields/base.ts`.
- Optional feature: `feature.ts` has `optional: true`, so an admin can switch it off (decision 0004 point 20.5).

## Tests

- `test/features/search/server/search.test.ts` (Postgres): stems, ranking (only the newest matches, one word being typed newest first) and highlights; quotes, `or` and `-word`;
  accents; drafts and the published version; a field the public API hides; collections the caller may read; limits and
  the cursor; the job per entry and the rebuild, also through the queue's jobs, a page at a time; the feature off.
- `test/features/search/server/search-text.test.ts`: a json field's text from its plugin's `searchText`, none from a
  plugin that is off or a check without one, and a failing one left out and logged.
- `test/features/search/server/text.test.ts`: weights, groups and repeaters, public fields, json text, control
  characters, the language configurations and the highlights' ranges.
- `test/kernel/plugins/search-text-task.test.ts`: a plugin's `searchText` in the manifest and as a thread task.
- `test/features/search/server/rebuild.test.ts` (Postgres): a build of every collection from Settings, its count until
  it is done, a second ask beside the chains under way, the audit entry, admins only.
- `e2e/tests/search.spec.ts`: the admin's list search and the site's search with a read token; the Settings card's
  rebuild with its progress, and the card gone with the feature off.
