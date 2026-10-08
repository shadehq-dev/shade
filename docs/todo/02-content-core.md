# Phase 02 — Content core: todo

Implemented already: all schemas, tables, `defineBlock`, the block registry, the five starter block
definitions, `walkBlocks`, `createBlockNode`, `listBlockTypes`, every route file, and the simple field
components (text, textarea, select, toggle, number).

## 0. Before you start
- [ ] Review `packages/db/src/schema/content.ts`, then `pnpm db:generate && pnpm db:migrate`.
- [ ] Review the starter blocks in `packages/blocks/src/definitions/` (props, variants, defaults).
      `pnpm test` already checks every block's `defaultProps` against its own schema.

## 1. Block validation — done
- [x] `validateBlockTree` (`packages/blocks/src/validate.ts`) and its tests. The nesting rules live in
      `packages/blocks/src/nesting.ts`, shared with `canContain` (also done) so editor and server agree.

## 2. Pages service — `packages/core/src/services/pages.ts` (yours)
The engine underneath is done (phase 09 sections 1–3): each function here is a thin facade over
`services/collections.ts` — `createEntry`, `getEntry`, `listEntries`, `saveEntry`, `publishEntry` (which already
re-validates blocks, checks references and alt text), `unpublishEntry`, `deleteEntry` (already refuses while a
page is linked, also from block trees), `listEntryVersions`, `getEntryVersion`, `restoreEntryVersion`,
`listPublicEntries`/`getPublicEntry`. Your part is mapping `Entry` ↔ `Page`/`PageWithDraft`/`PageVersion` and the
permission rule from the file header: check `pages.*` first, then call the collection service with a context it
accepts (e.g. the same actor with role `admin` — `recordAudit` still logs the real user's id and name). The
integration tests in `services/collections.test.ts` show every call.

- [x] `createPage`
- [x] `getPage`
- [x] `listPages`
- [x] `saveDraft` — CONFLICT on stale `baseVersionId`, no-op on unchanged content
- [x] `updatePageMeta`
- [x] `publishPage` — re-validates, requests a deploy
- [x] `unpublishPage`
- [x] `listPageVersions`, `getPageVersion`
- [x] `restorePageVersion` — copy into a new version
- [x] `deletePage` — CONFLICT when linked from other pages, the navigation or the footer
- [x] `listPublishedSlugs`, `getPublishedPage` (public API; response shape revisited in phase 04)
- [x] Integration tests for the conflict and publish rules

## 3. Layout and site — `packages/core/src/services/layout.ts`, `site.ts`
Globals were removed (ADR 0008): navigation and footer are plain singleton entries, edited in the visual builder.
- [x] `getPublishedLayout`
- [x] `getTheme`, `updateTheme`, `getSettings`, `updateSettings`

## 4. Admin UI — `apps/cms/app`
- [x] `composables/useBlockDefinitions.ts` — `load`
- [x] `pages/pages/index.vue` — fetch, search/status filters, sorting, row actions, bulk actions
- [x] `components/editor/EditorCreatePageModal.vue` — slugify, submit, slug conflict
- (The page editor `pages/pages/[id].vue` and its outline were replaced by the visual editor in phase 05 —
  see docs/todo/05-visual-editor.md.)
- [x] `components/editor/EditorPageSettings.vue` — submit
- [x] `components/editor/EditorVersionHistory.vue` — list, preview, restore
- [x] `components/field/FieldRepeater.vue` — add/remove/reorder items
- [x] `components/field/FieldLink.vue` — page/url picker
- [x] `components/field/FieldRichText.vue` — TipTap editor (Nuxt UI `UEditor`)
- [x] `components/block/BlockForm.vue` — show server validation issues per field
- [x] `pages/theme.vue` — load, save, colour picker, reset
- [x] `pages/settings.vue` — load, save

## Notes
- Phase 09 moved pages and the layout onto collections: the tables are now `pages`/`pages_versions` and the
  navigation/footer tables in `collections.generated.ts`; implement the pages service as a facade
  over the collection service (see docs/todo/09-collections.md).
- The public routes created here (`/api/public/pages`, `/api/public/pages/by-slug`)
  are replaced by the phase 04 public API shapes.
- `FieldImage` and `MediaPicker` belong to phase 03.
