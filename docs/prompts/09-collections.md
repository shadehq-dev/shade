# Phase 09: Collections

Read CLAUDE.md and docs/ (including docs/decisions) first. Scaffolding mode.

## Goal
Let each instance define its own content types in code. A collection definition is the single source of truth for validation, database tables, versions, permissions, the API, the admin screens, the SDK types and MCP access.

## Definitions (code-first)
- `packages/collections`: `defineCollection()` and `CollectionConfig` (slug, labels, fields, singleton, drafts/versions, admin options such as list columns, title field, group and editor, public API exposure, AI exposure, hooks).
- New field kinds next to the existing ones: email, url, slug, date, relation (one/many), group, file, blocks. Field options `index`, `unique`, `required`, `defaultValue`.
- `packages/config`: the instance's content model. `@shadecms/config/collections` is browser- and site-safe; `@shadecms/config/modules` is server-only.

## Real tables, not JSON blobs
- Mapping: scalars → typed columns; select → text + check constraint; image/file → FK to media; relation one → FK; relation many → join table with `position`; repeater → child table with `parent_id` + `position`; group → prefixed columns; link → prefixed columns (kind, page FK, url, anchor, new tab); richtext and blocks → jsonb (documents and page trees are validated JSON by design).
- Drafts: the main table holds the working copy; `<slug>_versions` (+ version child tables) hold immutable typed snapshots; `published_version_id` points at the live one.
- Generator (stub): config → Drizzle source in `packages/db/src/schema/collections.generated.ts`, then drizzle-kit migrations reviewed in PRs. Hand-write the expected output for the built-in collections as the reference and golden test.
- Field → Zod builder (stub) for create, update and draft validation.

## Built-in collections
- `pages` (with the `blocks` field and the visual editor), `navigation` and `footer` (singletons) are collections. The pages and globals services stay as typed facades over the collection service. Remove the hand-written pages/globals tables.
- Modules can contribute collections.

## Services, permissions, API
- Generic collection service (stubs): list with typed filters (eq, ne, in, gt, gte, lt, lte, contains, exists) on real columns, sort, pagination, relation depth; get, create, update draft (conflict on stale base version), publish, unpublish, delete, versions, restore; public published reads.
- Actions `collections.<slug>.<read|create|update|publish|delete>`, registered at startup, typed through `ActionRegistry`; default grants per collection.
- Admin and public routes in apps/api; SDK `collection(slug)` client (implement — thin fetch).

## Admin UI
- Sidebar groups from config; generic list page (columns, filters, search) and edit page (`EntryForm` built on FieldRenderer) with new field components as shells.

## MCP
- Generic tools for collections with `ai` exposure enabled (read, draft writes only); off by default.

## Done when
- Typechecks, tests pass; `docs/collections.md` explains the mapping with an example; `docs/todo/09-collections.md` exists.
