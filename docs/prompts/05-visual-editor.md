# Phase 05: Visual editor

Read CLAUDE.md and docs/ first. Scaffolding mode. Propose the component structure first and wait for approval.

## Structure
- Editor state as a typed store or composable: block tree, selected block id, undo/redo stacks, dirty flag, autosave status. Stub every mutation (insert, move, duplicate, remove, updateProps, undo, redo) with JSDoc.
- Tree helpers in packages/blocks: findBlock, insertBlock, moveBlock, removeBlock, duplicateBlock (regenerates ids) — stubs with JSDoc and Vitest test files containing `it.todo()` cases
- postMessage protocol between admin and preview iframe as a typed discriminated union (select, hover, update, reorder, scroll-sync, ready). Include origin validation in the JSDoc.
- Preview bridge script for the Astro preview route (shell, with TODOs for outlines and click handling)

## UI shells (Nuxt UI dashboard panels)
- Three-panel editor: outline (left), preview iframe with device toggle (center), BlockForm from phase 02 (right)
- Block picker modal with categories and search
- Toolbar with undo/redo, autosave indicator, publish
- Outline drag-and-drop: pick a library, but ask me before adding it

## Layout blocks
Definitions (complete) + Astro shells: section, columns (2/3/4), grid, spacer, with nesting rules (columns max one level deep).

## Done when
- Typechecks; `docs/todo/05-visual-editor.md` exists, starting with the tree helpers and their tests
