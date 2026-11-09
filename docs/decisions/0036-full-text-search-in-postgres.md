# 0036 — Full-text search in Postgres

**Status: Proposed** (9 November 2026). Builds on [0005](0005-collections-fields-languages-and-media.md)
(collections, field kinds, languages; json fields checked by their plugin), [0017](0017-frontends-and-the-rendering-core.md)
(point 10, search on SHADE's own site), [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) (point 1,
Postgres the only database) and [0026](0026-later-work-on-one-queue.md) (later work on one queue). Once accepted, it
amends [0005](0005-collections-fields-languages-and-media.md) (a field's part in search),
[0017](0017-frontends-and-the-rendering-core.md) (point 10) and [0004](0004-the-code-and-the-api.md) (point 15, a
route of the content API) in the pull request that builds it. Written ahead of its first user; nothing is built until
a client needs it.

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
| A draft or a hidden field found through the site's search or its highlights | The content API's search reads only published rows of public fields of collections with a public API; highlights come from those fields only | to be built |
| A team member finding entries of a collection they may not read | Admin search filters by the member's read permissions, then checks each result | to be built |
| A query that costs the database a lot | 200 characters, `websearch_to_tsquery`, rate limit, statement timeout, a limit per page | to be built |
| Highlights carrying script into a page | Plain text with ranges, never HTML | to be built |
| An erased person's text staying in the index | The index follows the entry: erasing or deleting an entry removes its rows; the index registers as derived data with the privacy registry | to be built |
| A plugin's `searchText` running long or crashing | A thread task with a time and memory budget; a failure leaves the field out and is logged | to be built |

## Consequences
- Sites in any framework, the admin and MCP get one search with stemming, ranking and every language, without another
  service.
- A new part (`features/search`), a table, a queue job, a content API route, a field option, a manifest key beside
  `fieldChecks` (`searchText`, in the SDK contract with a release note until 0.1.0,
  [0009](0009-the-sdk-contract-and-where-plugins-appear.md)) and a client function.
- The index roughly doubles the stored size of the text it covers; Postgres handles that well into the hundreds of
  thousands of entries an instance of this size holds.
- About four days of work with tests; admin search (point 7) can follow the site search as its own pull request.

## Open questions for Dimitri
- Its own part (`features/search`) or inside entries? A part of its own is easier to switch off
  ([0032](0032-features-as-locked-boxes.md)).
- Accent folding (`café` = `cafe`) needs Postgres' `unaccent` extension. Use it where the database allows it, or
  leave accents as they are?
- Who is the first user: a client's server-rendered site, the admin's lists, or the website plugin's pages (which
  needs `searchText` on its tree first)?
- Should plugins be able to put their own records into the index (products, appointments' services), through a
  manifest part `search`, or only collections for now?

## Revisit when
- A client needs typo tolerance or facets that Postgres does poorly: then trigrams, or an outside search service as a side
  container.
- An instance's index grows past a few million rows.
