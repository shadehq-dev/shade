# 0036 — Full-text search in Postgres

**Status: Accepted** (11 November 2026; proposed 9 November 2026). Dimitri answered its questions on 11 November 2026. Builds on [0005](0005-collections-fields-languages-and-media.md)
(collections, field kinds, languages; json fields checked by their plugin), [0017](0017-frontends-and-the-rendering-core.md)
(point 10, search on SHADE's own site), [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) (point 1,
Postgres the only database) and [0026](0026-later-work-on-one-queue.md) (later work on one queue). Once accepted, it
amends [0005](0005-collections-fields-languages-and-media.md) (a field's part in search),
[0017](0017-frontends-and-the-rendering-core.md) (point 10) and [0004](0004-the-code-and-the-api.md) (point 15, a
route of the content API) in the pull request that builds it. Built on 11 November 2026, points 1 to 7 (see
[As built](#as-built-11-november-2026)); point 8 needs no code.

## Context
Entry search today is a filter (`searchSql`, `shade/features/entries/server/filters.ts`): a case-insensitive `ILIKE`
on the title field and every other top-level `text`, `textarea`, `slug`, `email` and `url` field, in the default
language only. Fields inside groups and repeaters, rich text, json fields and the other languages (kept in each
table's `<table>_locales`, `shade/features/entries/server/translations.ts`) are not searched. There is no stemming
("fiets" doesn't find "fietsen"), no ranking (results come in the list's sort order) and no highlighting, and every
search reads the whole table. The same filter serves the admin's lists (`shade/features/entries/server/collections.ts`,
the `search` parameter) and the content API (`shade/features/entries/server/published.ts`, which searches only a
collection's public fields; `GET /api/v1/content/collections/:slug` in `apps/api/src/routes/content.ts`).

SHADE's own site searches with Pagefind: after the build, `@shadestack/astro` indexes the built pages into static
files and search runs in the visitor's browser with no server
([0017](0017-frontends-and-the-rendering-core.md) point 10). That suits a static site. It doesn't help a frontend that
renders on the server, an app, the admin, or MCP, and it can't search across collections that have no page.

The entries part already fires a hook when an entry is published, unpublished or deleted (`onEntryPublish`,
`onEntryUnpublish`, `onEntryDelete`, `shade/features/entries/server/hooks.ts`), and core has a queue for later work
([0026](0026-later-work-on-one-queue.md)).

## Decision
1. **A search index in Postgres**, owned by one part (`features/search`, in the content layer): a table
   `search_documents` with one row per published entry per language (collection, entry id, language, the published
   version, its text by field, and a weighted `tsvector`), with a GIN index. It is derived data: it can be emptied and
   built again from the published entries at any time.
2. **The right text search configuration per language.** Each site language maps to a Postgres configuration
   (`nl` → `dutch`, `en` → `english`, `de` → `german`, `fr` → `french`, and the others Postgres ships); a language
   without one uses `simple` (no stemming). The document's language and the query's language pick the same one.
3. **Which fields count.** Each field has a search weight: `A` for the title, `B` for short text fields (`text`,
   `slug`), `C` for longer text (`textarea`, `richtext`, as plain text), off for the rest (`email`, `url`, numbers,
   dates, references), inside groups and repeaters too. A collection may change a field's weight or turn it off
   (`search: 'A' | 'B' | 'C' | 'D' | false` on the field). Only public fields (`publicApi.fields`) go into what the
   content API searches; a hidden field is never indexed for it. **json fields** are opaque to core: the plugin whose
   check the field names (`<plugin>:<check>`, the manifest's `fieldChecks`) may also give a `searchText` for it, a
   function from the value to text per language (the website plugin: the text of a page's tree). Without one, the
   field is not searched. It runs in a thread task ([0010](0010-services-shade-gives-plugins.md) point 26) with a
   budget, since it is a plugin's code over stored data.
4. **Kept current by events.** A publish, an unpublish or a delete queues a job (`search.index`, on the queue through
   the outbox, so it is never lost and never slows the publish); the job writes or removes that entry's rows. A
   change to a collection's fields, a language added or a plugin's `searchText` changed queues a rebuild of the
   collection. Searches may lag a publish by seconds.
5. **A search route for sites**: `GET /api/v1/content/search?q=&lang=&collections=&limit=&cursor=` on the content API,
   with a read token, over published entries and public fields of collections with a public API. Queries are parsed
   with `websearch_to_tsquery` (quotes, `or` and `-word`; any input is safe), at most 200 characters, under a rate
   limit per token and a statement timeout. `@shadestack/client` gets a `search` function.
6. **Ranking and highlighting.** Results are ordered by `ts_rank_cd` over the weighted vector, newer first on a tie,
   and each carries the collection, the entry's id, slug, title and a few highlights: the matched field's text around
   the match, as plain text with the matched ranges (`{ field, text, ranges }`), never HTML, so a frontend marks them
   itself. Highlights are made for the returned page only.
7. **Search in the admin and over MCP**: the same index searches every collection a team member may read, including
   drafts (a second set of rows for the latest version, kept by the save hook), with each result checked against the
   member's permissions. It replaces the `ILIKE` filter in the admin's lists; the content API's `search` parameter on a
   collection list uses the index too.
8. **Pagefind stays** for static sites built with `@shadestack/astro`: it needs no server at all. The API's search is
   for everything else.

## Rejected alternatives
- **Keeping `ILIKE`**: no stemming, no ranking, no other languages, and a full table read per search.
- **A generated `tsvector` column on each collection's table**: the other languages are in the `_locales` tables,
  json fields need a plugin's code, and every collection's migration would carry it. One index table is simpler.
- **Trigram search (`pg_trgm`) now**: finds typos and parts of words, which suits "find as you type" in the admin;
  deferred, since it needs the extension (not every hosted Postgres allows it) and ranks words poorly. Possible later
  beside the full-text index.
- **An outside search service (Meilisearch, Typesense, Elasticsearch, OpenSearch)**: better typo tolerance and facets, but a
  second store to run, back up and keep in step ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
  point 1). Deferred: a client that needs one gets it as a side container
  ([0002](0002-an-instance-anywhere-docker-runs.md) point 9) fed from the same events.
- **Pagefind for every frontend**: it indexes built HTML; an app, a server-rendered site or the admin has none.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| A draft or a hidden field found through the site's search or its highlights | The content API's search reads only published rows of public fields of collections with a public API; highlights come from those fields only | `test/features/search/server/search.test.ts`: drafts and hidden fields |
| A team member finding entries of a collection they may not read | Admin search filters by the member's read permissions, then checks each result | `test/features/search/server/search.test.ts`: collections the caller may read (the list's read check; no per-entry permission exists) |
| A query that costs the database a lot | 200 characters, `websearch_to_tsquery`, rate limit, statement timeout, a limit per page | `test/features/search/server/search.test.ts`: syntax and limits; `e2e/tests/search.spec.ts` |
| Highlights carrying script into a page | Plain text with ranges, never HTML | `test/features/search/server/text.test.ts`: `rangesOf` |
| An erased person's text staying in the index | The index follows the entry: erasing or deleting an entry removes its rows; the index registers as derived data with the privacy registry | `test/features/search/server/search.test.ts`: a deleted entry; `features/search/server/kept-data.ts` |
| A plugin's `searchText` running long or crashing | A thread task with a time and memory budget; a failure leaves the field out and is logged | `shade/test/kernel/plugins/search-text-task.test.ts` |

## Consequences
- Sites in any framework, the admin and MCP get one search with stemming, ranking and every language, without another
  service.
- A new part (`features/search`), a table, a queue job, a content API route, a field option, a manifest key beside
  `fieldChecks` (`searchText`, in the SDK contract with a release note until 0.1.0,
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md)) and a client function.
- The index roughly doubles the stored size of the text it covers; Postgres handles that well into the hundreds of
  thousands of entries an instance of this size holds.
- About four days of work with tests; admin search (point 7) can follow the site search as its own pull request.

## Answered (11 November 2026)
- A part of its own, `features/search`, switchable under [0032](0032-features-as-locked-boxes.md).
- `unaccent` where the database allows it; otherwise search works, accent-sensitive.
- The first user is the admin's lists; the search route for sites follows in the same step.
- Collections only for now; a manifest part `search` for plugins' records when a plugin needs it.

## Revisit when
- A client needs typo tolerance or facets that Postgres does poorly: then trigrams, or an outside search service as a side
  container.
- An instance's index grows past a few million rows.

## As built (11 November 2026)
Points 1 to 7, in the pull request with the docs' [Search](https://docs.shadehq.dev/guide/content/search) page.

- **The part.** `features/search` (content layer; `feature.ts`: needs entries, errors, fields, privacy, queue and settings; `optional: true`, so the ninth feature an admin can switch, 0032 point 5). It uses the entries and the entries never use it: the entries' lists ask through a registry (`registerEntrySearch`, `features/entries/server/search-registry.ts`) that the search fills at import. While the feature is off a list falls back to its own `ILIKE` filter (`searchSql`), so `search` still answers. The entries give what the index reads through `readSearchSource` (the working copy and the published version in every site language, with the default language's text where a translation is missing) and `entryIdsPage`.
- **Point 1, the table.** `search_documents` (migration 0040, `search.sql.ts`): per entry, language and kind (`published` or `working`) one row with the title, the slug, the text by field (`parts`, best weight first: what highlights are made from), a `tsvector` with a GIN index, the fingerprint the row was built under and the entry's time. `entry_id` is text (a singleton's id is 1). A collection without drafts has the same rows for both kinds; a collection without a public API has no `published` rows.
- **Point 2, languages.** `language.ts`: the first part of the language code picks the configuration (`nl` dutch, `en` english, and the other languages Postgres ships; `simple` otherwise, or when the database lacks it: looked up in `pg_ts_config` by name). Every site language is indexed for every collection. Accents: the migration creates `unaccent` where the database lets it and defines `search_normalize(text)` as `unaccent` or, without the extension, as the text itself; the index and the query both pass text through it. A highlight of an accent-free match is given back in the field's own text when the two are as long.
- **Point 3, fields.** `BaseField.search` (`A` to `D` or `false`; `validateCollections` allows a weight only on text kinds). `text.ts`: the title `A`, text and slug `B`, textarea and rich text `C`, the rest off, through groups and repeaters (a repeater's items are one part per field path); `false` on a group or repeater leaves its inside out; a part is cut at 50,000 characters and a document at 400,000. The published rows take `publicApi.fields` only (top-level names, as the public list does), the title and slug columns too. A json field is searched with `C` (or its own `search`) only through the manifest part `searchText` (`features/search/server/manifest.ts`: `{ <field check name>: (value, { language }) => string }`, trusted plugins only, each name one of the plugin's own `fieldChecks`). It runs as the thread task `searchText:<name>` (`threadTaskOf` in the loader and in the task thread resolve it), 5 seconds and 128 MB per field and language; a failure leaves the field out and writes a warning. It is in the SDK contract with a release note and the type `SearchText`.
- **Point 4, upkeep.** One job per entry, `search.index` (key `index:<collection>:<id>`, so a second change before it runs replaces it), written by listeners of the core events `entry.saved`, `entry.published`, `entry.unpublished` and `entry.deleted`, and run on the worker. It writes the entry's rows from its state at that time (or removes them), so order and repeats do no harm. The listeners have no `feature`, so while the feature is off the jobs queue and wait (0032 point 5) and the index is current when it is on again. A schedule, `search.reconcile` (every minute, on the worker), queues `search.rebuild` for a collection that has entries and no rows, or rows built under another fingerprint (its fields, a `searchText`, public fields, titles or the site's languages changed; `INDEX_VERSION` for the way text is made). A rebuild is one chain of jobs per collection, 20 entries a page (`jobUnfinished` in the queue's front door keeps it to one chain); the last page removes rows of the old fingerprint. This also fills the index of an instance that had entries before the migration.
- **Point 5, the route.** `GET /api/v1/content/search` (`apps/api/src/routes/content.ts`, in the OpenAPI document): `featureOn('search')`, the rate limit `content.search` (120 a minute per token), `SearchQuery` (`q` 1 to 200 characters, `lang` a visible language, `collections` slugs, `limit` 1 to 50, `cursor`), `websearch_to_tsquery` and a 3 second statement timeout (UNAVAILABLE when it fires). The last word of the query matches as a prefix (find as you type, `abo` finds About): `websearch_to_tsquery` for the rest and `to_tsquery(word:*)` for that word, which is cut out as letters and digits and bound as a parameter, normalised like the index; not when it follows a `-` or sits in a quote still open, and a stem is matched by its prefix (`ru` finds running, `runn` does not). The cursor is the offset of the next page as text, and a search reaches the first 500 results. Collections without a public API, ones the token may not read and unknown slugs are left out alike. `createShadeClient` has `search(query, options)`, and `@shadestack/client` exports it and its types.
- **Point 6, ranking.** `ts_rank_cd` over the weighted vector, then the entry's time (newer first), then the id. Highlights are made for the returned page only: up to two fields per hit, the matched text around the match (`ts_headline`, one fragment of at most 30 words; control characters are the marks, turned into `[start, end)` ranges, and the index never holds control characters).
- **Point 7, the admin and MCP.** `listEntries` asks the index for the `working` rows of the default language (the 500 best matches, best first when the list has no sort of its own) after its own `collections.<slug>.read` check; MCP's list tools go through `listEntries`. `listPublicEntries` (the collection list of the content API) asks for the `published` rows of the language asked for. SHADE has no per-entry permission, so the collection's read check is the check.
- **Privacy.** The index is registered with the privacy registry as `search-index`, finding and erasing nothing of its own: the entry is where a person's text is found and erased, and the index follows it.
- **Departures.** The job is written after the entry's transaction commits, in the listener of the core event (the entries do not call the search), not inside it. A crash between the commit and the job loses that one job, and the entry stays out of date until it changes again or its collection is built again. The manifest part `search` for plugins' own records is not built, as answered.
- **Tests.** `test/features/search/server/search.test.ts` (Postgres) and `text.test.ts`; `e2e/tests/search.spec.ts`; `collections.test.ts` runs with the feature off, as the lists' own filter.

**Next.** A button in the admin to build the index again; a job written inside the entry's transaction, so no change can miss its job; the manifest part `search` for plugins' own records; a `searchText` for the website plugin (the text of a page's tree), in that plugin's repository.
