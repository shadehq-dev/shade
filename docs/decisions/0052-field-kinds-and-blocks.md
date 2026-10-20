# 0052 — Field kinds describe, the engine plans; the blocks field is the block system's

**Status: Accepted, amended by [0058](0058-core-keeps-the-node-tree.md)** (October 2026). Step 8 of the layer plan (`docs/layer-plan-2026-10-17.md`), which the plan
named as needing a decision.

**Amended by** [0058](0058-core-keeps-the-node-tree.md) (point 2: the blocks field stores node trees, the block tree
is their block view; the registry stays for plugins' node types).

Will change with platform plan step 6 (decision 0058): the blocks field stores node trees.

## Context
Field types (decision 0009) sit in the content layer below entries and blocks, yet the last ten layer lines were
theirs:
- `fields/types.ts` took the column and table plan types, the schema modes and `CollectionConfig` from entries:
  a field type described its columns in the engine's terms.
- The blocks field took the block tree types, the block registry (to find a block's fields inside a tree) and the
  tree operations its editor runs from blocks.
- The relation field's picker took entries' `Entry` type.

## Decision
1. **What a field produces is the fields part's**: `fields/plan.ts` holds `ColumnType`, `ColumnPlan`, `IndexPlan`,
   `TablePlan` and `EntrySchemaMode`. Entries plans whole collections from them and re-exports them for its own
   callers. A field type's checks see other collections only as `{ singleton? }`, which is all the relation field asks.
2. **The block tree is a field value**: `BlockNode`, `BlockTree`, `BlockId`, `BlockType` and bindings live in
   `fields/blocks/tree.ts`, beside the other field values; blocks re-exports them (`blocks/types.ts`).
3. **The blocks field finds block types through a hook**: `setBlockFields` (`fields/blocks/catalog.ts`), which the
   block registry sets when it loads, as other lower parts are told about higher ones (address sources, references).
4. **The blocks field's editor is the block system's**: `FieldBlocks` and its rows live in `shade/blocks/admin`, which
   the admin mounts as global components like a field type's folder. The field kind itself (its schema, columns,
   server half) stays a folder under `fields/`.
5. **The relation picker** describes the little it shows of an entry (title, status) itself.

## Consequences
- The layer lines are 0: the architecture test forbids every crossing of the map instead of tolerating known ones.
- Field kinds stay a fixed, typed table (`FIELD_TYPES`); plugins still cannot add field kinds. That would be a
  decision of its own.
- Until the block registry has loaded, a path inside a block tree finds no block fields; everything that reads block
  content loads the blocks first, as it did.
