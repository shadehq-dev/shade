# Entries

A map of the code and tests for collections and their entries. Keep it true in the same pull request as the code it
describes. The `content` module's parts (entries, fields, paths, preview, presence, references, trash) were ported to
`shade/modules/content/` in RS9d; the money field kind's type and formatting moved to the runtime library (`kernel/money.ts`),
and the data sources' registry (`kernel/content-sources.ts` was) moved to `shared/content-sources.ts` here.

Entries are the content of an instance: each collection has a table per declaration, optional drafts and published
versions, history, languages, field rules, entry limits and a trash. Modules add their own collections and checks.
The guides are [Collections](https://docs.shadehq.dev/guide/content/collections),
[Versions](https://docs.shadehq.dev/guide/content/versions), [Languages](https://docs.shadehq.dev/guide/content/languages)
and [Trash](https://docs.shadehq.dev/guide/content/trash); the developer page is
[Collections](https://docs.shadehq.dev/developers/collections).

## Code (`shade/modules/content/entries/`)

| Folder or file | What it holds |
| --- | --- |
| `feature.ts` | The feature's registration. |
| `shared/define.ts`, `registry.ts`, `builtin/` | Collection definitions (`CollectionConfig`), registration and validation, built-in collections. |
| `shared/entries.ts`, `zod.ts`, `infer.ts`, `publish-state.ts`, `translation.ts`, `diff.ts`, `plan.ts`, `naming.ts` | Entry shapes and schemas (including the published shape the content API serves), inferred types, publish state, translations, diffs. |
| `shared/permissions.ts` | The `content.read` gate, collection actions, field rules and entry limits. |
| `server/collections.ts` | The admin and public services: list, get, create, save, publish, unpublish and restore a version. |
| `server/entry-rows.ts`, `validate.ts`, `published.ts`, `versions.ts`, `title.ts`, `filters.ts`, `searching.ts` | Row reads, validation, the public read (with relations), history, titles, filters and search. |
| `server/content-model.ts`, `model.ts`, `collections.generated.sql.ts`, `collection-columns.sql.ts`, `generate/` | Registration at start and the generated tables (`pnpm db:collections`). |
| `server/save-checks.ts`, `publish-checks.ts`, `field-checks.ts`, `field-rules.ts` | Checks that modules and owners add to saves and publishes. |
| `server/publish-many.ts`, `waiting.ts` | Publishing several at once and versions waiting to be published. |
| `server/deferred.ts`, `announce.ts` | A deferred context for publishes inside a caller's transaction, and the reasons given to rebuilds. |
| `server/translations.ts`, `diff.ts` | Language rows and field-by-field comparison. |
| `server/entry-groups.ts`, `limit-counts.ts` | Entry groups and entry limits. |
| `server/trash.ts`, `trash.sql.ts` | The trash: delete (to the trash), restore, purge. |
| `server/events.ts`, `briefs.ts`, `refs.ts`, `recent.ts`, `last-save.ts` | Events on the bus, short reads for other parts, references, recent entries. |
| `server/export-rows.ts`, `import-rows.ts`, `import-support.ts`, `mapping.ts` | What an instance export and the import module build on. |
| `server/ai-versions.ts`, `alt-text.ts`, `search-registry.ts`, `kept-data.ts` | AI-made versions, alt text, search registration, kept data. |
| `admin/` | `pages/collections/[slug]/index.vue` (list) and `[id].vue` (editor), `EntryForm.vue`, version history and change lists, entry groups, `useFieldRules.ts`. |

Related code elsewhere: `apps/api/src/http/controllers/collections.ts`, `content.ts` and `trash.ts` (the routes),
`shade/modules/content/fields/<kind>/` (field types), `shade/modules/ai/ai/server/mcp/collection-tools.ts` (MCP tools).

## Tests

- Server and shared tests are in `shade/test/modules/content/entries/`, mirroring the source paths: for example
  `server/collections.test.ts`, `published.test.ts`, `publish-checks.test.ts`, `translations.test.ts`,
  `trash.test.ts`, `waiting.test.ts` and `shared/zod.test.ts`.
- Routes and access: `apps/api/test/`; browser tests: `e2e/` specs for the collection editor, versions and the trash.

## Decision records

- [0008 Content](../../../../docs/decisions/0008-content.md): collections, drafts and versions, languages, the trash.
- [0014 One event bus and realtime](../../../../docs/decisions/0014-one-event-bus-and-realtime.md): the entry events.
- [0010 Permissions](../../../../docs/decisions/0010-permissions.md): collection actions, field rules, entry limits.
- [0012 The plugin SDK and how plugins connect](../../../../docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md): modules' collections and checks.
- [0007 Postgres and Redis](../../../../docs/decisions/0007-postgres-and-redis.md): export and import.
- [0019 Kernel, modules and flavours](../../../../docs/decisions/0019-kernel-modules-and-flavours.md): the content module's permissions and the scoped handle.
