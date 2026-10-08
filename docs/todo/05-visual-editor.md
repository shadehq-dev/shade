# Phase 05 — Visual editor: todo

Implemented already: layout block definitions (section, columns + column, grid, spacer) and their Astro
shells, the nesting rule additions (`childrenPerVariant`, `defaultChildren`, `allowedParents: []`),
`createBlockNode` creating default children, the bridge protocol schemas, preview CSP `frame-ancestors`,
the bridge's origin/shape checks, and the editor UI shells. Added dependency: `vue-draggable-plus`.

`column` is an extra internal block: a columns block needs one container per column to group blocks.

## 1. Tree helpers — `packages/blocks/src/tree/operations.ts` (start here)
Turn each `it.todo` in `packages/blocks/src/tree/operations.test.ts` into a real test as you go.
- [ ] `findBlock`
- [ ] `canContain`
- [ ] `insertBlock`
- [ ] `removeBlock`
- [ ] `moveBlock`
- [ ] `duplicateBlock` (regenerate ids)
- [ ] `updateBlock`
- [ ] Extend `validateBlockTree` (phase 02) with `childrenPerVariant` and `allowedParents: []`

## 2. Editor state — `apps/cms/app/composables/useEditor.ts`
- [ ] private `commit(nextTree)` (history, dirty, autosave scheduling, preview update)
- [ ] `load`, `insert`, `move`, `duplicate`, `remove`
- [ ] `updateProps` (coalesce keystrokes into one history entry)
- [ ] `setVariant` (columns: add/remove column children in one step)
- [ ] `undo`, `redo`
- [ ] `save` (409 → conflict state, 422 → issues)
- [ ] keyboard shortcuts, flush autosave on leave

## 3. Preview bridge
- [ ] `apps/site/src/scripts/preview-bridge.ts` — overlays, click/hover, scroll-sync, `update` handling
- [ ] Fragment endpoint for live updates (e.g. `apps/site/src/pages/preview/fragment.ts`, `prerender = false`,
      same token check) — renders posted content with BlockRenderer
- [ ] `apps/cms/app/components/visual/VisualPreview.vue` — message listener with origin/source checks, token refresh

## 4. Editor UI — `apps/cms/app`
- [ ] `pages/pages/[id].vue` — parallel loading, publish (422 issues → select block), open preview
- [ ] `components/visual/VisualOutline.vue`, `VisualOutlineItem.vue` — drag-and-drop → `editor.move`,
      `put` guard with `canContain`, collapse, context menu, keyboard moves
- [ ] `components/visual/VisualBlockPicker.vue` — nesting filter, search, keyboard
- [ ] `components/visual/VisualInspector.vue` — selected node via `findBlock`, remove confirmation, issues
- [ ] `components/visual/VisualToolbar.vue` — conflict modal

## 5. Layout blocks — `packages/blocks/src/astro/blocks/`
- [ ] `Section.astro`, `Columns.astro`, `Column.astro`, `Grid.astro`, `Spacer.astro` — styles with theme variables
