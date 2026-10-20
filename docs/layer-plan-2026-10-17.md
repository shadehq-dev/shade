# Layer plan (October 2026)

*Decision numbers in this document were changed on 20 October 2026 to the records that now hold those decisions;
the table under "Earlier records" in [the decisions index](decisions/index.md) maps each old number to its new record.*

The plan to bring the layer lines of the architecture test (decision 0004) from 39 to 0, by giving each layer small
lower-level parts the layer above can use, instead of parts reaching sideways or upwards into whole features. It
follows the third front-door pass of the second architecture review (`architecture-review-2026-10-17.md`); the 48
front-door lines are a separate cleanup and not part of this plan.

## The rule for what goes where

- **Platform** stays thin: mechanisms that decide nothing about the product and use no other part (database,
  context, errors, permissions, hooks, jobs, vault, the plugin switch, actors). Everything may use it and plugins see
  it as the kernel API, so every addition there is a promise.
- **A part sits in the lowest layer whose parts it needs.** When a part needs a higher one, the higher one plugs in
  through a registry or a hook (as plugins already do) instead of being imported.

## Target map

```
platform     kernel + identity (users table, roles, via, user summary)
foundation   audit · settings · services · users · email · media · privacy · retention
             · consent (moved down) · references (new)
content      fields · blocks · entries · data · pages · layout · forms · paths (new) · preview (new)
publishing   publishing (workflow, delivery, frontends) · redirects · rendering (new)
capabilities scheduling · payments · visitors · ai · plugin-manager (the layer was: services)
```

## Steps

One pull request each, in this order. Every step: typecheck, lint, unit tests, the architecture test (its baseline
only shrinks: `pnpm architecture:baseline`), the browser tests, and the plugins' and the site's checks in the
workspace whenever a moved file is one the plugin SDK or `@shadecms/astro` reaches (the SDK's surface of decision
0009 stays the same; only the paths behind it change). No migration may change: where a table definition moves,
`drizzle-kit generate` must produce nothing.

### 1. Small fixes and consent (10 lines, about half a day)

Done: layer lines 39 to 29, and front-door lines 48 to 41 with them.

- Import from where things live, not through a re-export:
  - `data/shared/sources.ts` and `blocks/render.ts` take `PublicMedia` from `media/shared`, not publishing;
  - `audit/shared/audit.ts` and `entries/shared/define.ts` take `Via` and `Role` from `platform/actor`, not users.
- `PublicSettings` (the site settings minus the private ones) moves from `publishing/shared/public.ts` to
  `settings/shared`; publishing re-exports it.
- **Visitor accounts on?** Blocks and publishing ask the service registry they already may use (the services part,
  where `registerService({ name, enabled })` is) instead of importing `isVisitorAccountsOn` from visitors.
- **consent moves to foundation** (a map change only: it uses nothing but platform). Forms and publishing may then
  use it.

### 2. Identity in platform (2 lines, about half a day)

Done: in `platform/identity/identity.sql.ts`, without a migration (`drizzle-kit generate` finds no change).
Layer lines 29 to 27, front-door lines 41 to 39.

- The `users` table and the `role` and `via` enums (and `custom_roles`, if `users` refers to it) move from
  `users/server/users.sql.ts` to `platform/db/identity.sql.ts`. Sign-in tables (`auth_*`), tokens and all user
  management stay in `users`.
- A `UserSummary` type (id, name, email) in `platform/actor`, for the audit screen.
- Audit then uses no users code: it is the true bottom of foundation.

### 3. Rename the services layer to `capabilities` (0 lines, an hour)

The foundation part "the store of service settings and secrets" shares its name with the services layer, which makes
the map read as if services were split from platform.

Done, differently than first planned: the layer is renamed, not the part. The part's code is all about services
(`registerService`, `serviceStatus`, the `service_settings` table, decision 0010's foundation services), so renaming
its folder would have put it out of step with itself; the layer's name lives only in the map and the docs. Its parts
(payments, scheduling, visitor accounts, AI, the plugin manager) are abilities an instance switches on.

### 4. paths (1 line, about half a day)

Done: `features/paths`, with `PublicPageSummary` in its shared half. The address sources stay registered by
publishing's read model, so publishing's front door keeps giving `publicAddresses` (redirects use it there); the
item-page test stays in publishing, since it tests the read model. Layer lines 27 to 26, front-door lines 39 to 38.

- New content part `features/paths`: `addresses.ts` and `items.ts` from publishing (`languagesOf`, `pathOf`, the
  address-source registry, `publicAddresses`, `itemTemplates`, `itemPathsOf`). Uses entries and settings.
- The two `Languages` types become one: publishing's `{ default, visible }` is renamed `PublicLanguages` (it is the
  public subset of settings' `Languages`).
- Data, publishing and redirects use paths through its front door.

### 5. preview (9 lines, about a day)

Done: `features/preview` with the protocol, `PreviewLink` and `PreviewTokenPayload` (publishing re-exports the
last two), and the theme screen with its custom CSS card (texts under `preview.theme`). `preview-layout.ts` stayed in
publishing: it is the body of publishing's `/preview/layout` route and uses layout, which in turn uses preview, so
moving it would have made the two parts use each other. Layer lines 26 to 17, front-door lines 38 to 29.

- New content part `features/preview`: the preview protocol (`bridge.ts`, `preview-layout.ts`), `PreviewLink` and
  `PreviewTokenPayload`. Uses blocks, media and settings. Issuing preview tokens (`publishing/server/preview.ts`)
  stays in publishing for now.
- The theme screen (`settings/admin/pages/theme.vue`) moves to preview: it is a live-preview screen. The theme's
  values and their service stay in settings. Its route does not change.
- Pages and layout use preview instead of publishing.

### 6. rendering and the AI review hook (3 lines, about half a day)

Done: `features/rendering/shared`, and `@shadecms/shade/blocks` now points at `exports/blocks.ts`, which gives the
blocks and their rendering together, so the frameworks' packages, the site and plugins import as before. Reviews
have `registerPendingAiChanges`; the ai part registers when it loads (`exports/core.ts` loads it in the API).
Layer lines 17 to 14, front-door lines 29 to 26.

- `blocks/render.ts` becomes a part `rendering` in the publishing layer: it renders the public site, so it may use
  data items, forms and media. The plugin SDK (`plugin-sdk/shared.ts`) re-exports it from there.
- Reviews get a hook for pending changes from elsewhere (`registerReviewSource`); ai registers its pending AI
  changes there, instead of reviews importing ai.

### 7. references, with a decision record (4 lines, about a day)

Done: `features/references` (decision 0004). The users part's check asks platform's permission registry instead
(a collection is known by its actions), so the registry holds two questions: media users and whether there is
content. Layer lines 14 to 10, front-door lines 26 to 23.

A foundation registry for "who uses this?" and "is there content?", filled by the parts that know:

- media's usage list (today `findMediaUsers` from entries and `findMediaReferences` from the blocks field);
- the users part's check that a custom role's collections exist (today `getCollection`);
- settings' check whether any entry exists before the default language may change (today `collectionMainTables`).

Entries and blocks register their finders at startup, like address sources. Decision 0004 records the pattern.

### 8. Field kinds, with a decision record (10 lines, 1–2 days)

Done (decision 0005), differently in two places: the blocks field kind stays under `fields/` (field kinds are a
fixed, typed table, so it cannot register itself) and only its editor moved to `shade/blocks/admin`; the block
tree types moved down into fields instead, and its server half finds block fields through `setBlockFields`. The
line below about plugins was wrong: plugins cannot add field kinds, today or after this step. Layer lines 10 to 0,
front-door lines 23 to 15.

- **Field kinds describe; entries plans.** `fields/types.ts` only needs types from entries (`ColumnPlan`,
  `ColumnType`, `TablePlan`, `EntrySchemaMode`, `CollectionConfig`): the column and schema types move into fields
  (they describe what a field produces), and a field kind's checks get a narrow view of the model instead of
  `CollectionConfig`.
- **The blocks field kind moves into blocks** (`fields/blocks` → `blocks/field`) and registers itself as a field
  kind; blocks already may use fields, so the dependency turns the right way round.
- **The relation field's picker** (`fields/relation/admin/FieldRelation.vue`, which lists entries) moves into
  entries' admin and is registered as the relation kind's editor, the way plugins supply field editors.
- ~~Afterwards a plugin's field kind plugs in exactly as a core one does.~~ Plugins cannot add field kinds (see above).
  Decision 0005 records it.

### 9. Close

Done with step 8: the layer baseline is empty, decision 0004's map is the code's, and the layer map artifact shows it.

- The layer baseline is empty: the architecture test forbids every crossing instead of tolerating known ones.
- Update `map.ts`'s comments and roles, decision 0004, the review document and the layer map artifact.

## Lines per step

| Step | Lines fixed | Left |
| --- | --- | --- |
| Start | | 39 |
| 1. Small fixes and consent | 10 | 29 |
| 2. Identity | 2 | 27 |
| 3. Rename | 0 | 27 |
| 4. paths | 1 | 26 |
| 5. preview | 9 | 17 |
| 6. rendering, AI hook | 3 | 14 |
| 7. references | 4 | 10 |
| 8. field kinds | 10 | 0 |

## Risks

- **The plugin SDK reaches into core files by relative path** (decision 0020). Every move checks
  `plugin-sdk/` and `@shadecms/astro` and runs the plugins' checks in the workspace.
- **Table definitions moving (step 2)** must not change a migration: `drizzle-kit generate` produces nothing.
- **Registries replace imports (steps 6–8)**: what was a compile error becomes a missing registration. Each registry
  gets a test that core's own registrations are there after startup.
- **Admin routes (step 5)** must stay the same; the browser tests cover the theme screen.
