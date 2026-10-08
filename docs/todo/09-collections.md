# Phase 09 — Collections: todo

Implemented already: new field kinds; `defineCollection`, `defineContentConfig` and type inference
(`EntryData`, with type tests); naming helpers; the collection registry; built-in `pages`, `navigation` and
`footer` collections; the hand-written reference schema `collections.generated.ts` (applied to Postgres 16
and checked: constraints, cascades, restricts, no identifier truncation, no drift); collection permissions
(registration + `ActionRegistry` typing, tested); admin and read-API routes; the SDK `collection()` client
(tested); generic MCP tool specs; admin list/edit screens, `EntryForm` and field component shells.

## 1. Generator — done
- [x] `validateCollections` (called at API startup and by `pnpm db:collections`), `planCollection`,
      `renderDrizzleSchema` with a byte-for-byte golden test against `collections.generated.ts`.
      Adding a collection: define it, `pnpm db:collections && pnpm db:generate`, review the migration.

## 2. Validation — done
- [x] `buildEntrySchema` for every field kind and mode, with tests (`zod.test.ts`).

## 3. Collection service — done
- [x] `services/collections.ts` on top of `services/entries/` (model, row ↔ data mapping, filters, references);
      integration tests in `services/collections.test.ts`, mapping tests in `services/entries/mapping.test.ts`.
- `listPublicEntries`/`getPublicEntry` call `getPublicMedia` (phase 04) for entries that reference media; until
  that is implemented they throw for such entries.
- Collections that are not built in need their own integration tests once they exist (relations, many
  relations and numbers/dates are covered by the mapping tests, not yet against Postgres).

## 4. Facades and dependants
- [x] Re-implement the pages service (`services/pages.ts`) on top of the collection service (the globals service
      was removed, ADR 0008)
- [ ] `getMediaUsage` over the media foreign keys (`services/media.ts` JSDoc)
- [ ] Collection hooks (`onEntrySave`, …) in the hook runner (phase 07)

## 5. Admin UI — `apps/cms/app`
- [x] `pages/collections/[slug]/index.vue` — fetch, filters, sort, bulk actions
- [x] `pages/collections/[slug]/[id].vue` — load/save/publish/delete, conflict flow, history
- [x] `components/entry/EntryForm.vue` — validation issues per field
- [ ] Field shells: `FieldDate`, `FieldRelation`, `FieldGroup` (done), `FieldFile`, `FieldBlocks`, slug derivation in `FieldText`

## 6. MCP — `packages/mcp/src/collection-tools.ts`
- [ ] Handlers for `list_collections`, `list_entries`, `get_entry`, `create_draft_entry`, `update_draft_entry`
- [ ] `createMcpServer`: computed actions and the `MCP_COLLECTION_VERBS` guard (JSDoc in server.ts)
