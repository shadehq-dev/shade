import type { BlockNode, BlockTree } from '@shadecms/schema'
import { nestingProblem } from '../nesting'

/*
 * Immutable tree operations used by the visual editor (undo/redo relies on old trees staying intact)
 * and by the MCP write tools. Every operation returns a new tree and never mutates its input;
 * untouched subtrees may be shared (structural sharing).
 *
 * They check structure (ids exist, no cycles) and nesting rules via `canContain`; they do not validate
 * props — `validateBlockTree` does that on save.
 */

/** Where a block goes: inside `parentId` (`null` = top level) at `index` (clamped to the list length). */
export interface BlockPosition {
  parentId: string | null
  index: number
}

export interface FoundBlock {
  node: BlockNode
  /** `null` for top-level blocks. */
  parent: BlockNode | null
  index: number
  /** Indices from the root, e.g. `[2, 0]`. */
  path: number[]
}

/** Thrown for impossible operations (unknown id, forbidden nesting, moving a block into itself). */
export class TreeOperationError extends Error {
  override readonly name = 'TreeOperationError'
}

/**
 * Whether a block of `childType` may be placed directly inside `parentType` (`null` = top level),
 * according to both definitions' `nesting` rules (accepts, allowedParents, allowTopLevel).
 * `ancestors` (outermost first) is needed for `noSelfNesting`. Unknown types → false.
 * Does not check child counts (maxChildren) — the caller passes the current count separately if needed.
 */
export function canContain(parentType: string | null, childType: string, ancestors: readonly string[] = []): boolean {
  return nestingProblem(parentType, childType, ancestors) === null
}

/** Depth-first search by id. Returns `null` when absent. */
export function findBlock(_tree: BlockTree, _id: string): FoundBlock | null {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}

/**
 * Inserts `node` at `position`.
 * - TreeOperationError when `parentId` is not in the tree, when `canContain` refuses, when the parent
 *   would exceed `maxChildren`, or when any id inside `node` already exists in the tree.
 * - `index` is clamped to `[0, children.length]`.
 */
export function insertBlock(_tree: BlockTree, _node: BlockNode, _position: BlockPosition): BlockTree {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}

/**
 * Moves block `id` (with its subtree) to `position`.
 * - `position.index` refers to the destination list **after** the block has been removed from its
 *   old place (what drag-and-drop libraries report).
 * - TreeOperationError when `id` is unknown, when `parentId` is the block itself or one of its descendants,
 *   or when nesting rules / `maxChildren` / `minChildren` of the old parent would be violated.
 * - Moving to the same place returns the input tree unchanged (same reference), so callers can skip history.
 */
export function moveBlock(_tree: BlockTree, _id: string, _position: BlockPosition): BlockTree {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}

/**
 * Removes block `id` and its subtree.
 * - TreeOperationError for unknown ids, or when the parent would drop below `minChildren`
 *   (e.g. the last-but-one column of a columns block — remove the columns block instead).
 */
export function removeBlock(_tree: BlockTree, _id: string): BlockTree {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}

/**
 * Copies block `id` (deep, including children) and inserts the copy right after the original.
 * - Every id in the copy is regenerated with `createBlockId` — duplicate ids would break selection,
 *   the preview bridge and `validateBlockTree`.
 * - Props are deep-cloned (`structuredClone`), never shared with the original.
 * - TreeOperationError for unknown ids or when the parent is at `maxChildren`.
 * @returns the new tree and the copy's id (the editor selects it).
 */
export function duplicateBlock(_tree: BlockTree, _id: string): { tree: BlockTree, id: string } {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}

/**
 * Replaces a block's `props` and/or `variant` (shallow merge of `patch.props` into the existing props).
 * - TreeOperationError for unknown ids.
 * - Changing the variant of a block with `nesting.childrenPerVariant` does not add/remove children here;
 *   the editor does that explicitly so it can be undone as one step.
 */
export function updateBlock(
  _tree: BlockTree,
  _id: string,
  _patch: { props?: Record<string, unknown>, variant?: string }
): BlockTree {
  // TODO(05-visual-editor)
  throw new Error('Not implemented')
}
