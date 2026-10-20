import { blockToNode, toBlockTree, toNodeTree } from '../../fields'
import type { BlockNode, BlockTree } from '../types'
import { nestingProblem } from '../nesting'
import { duplicateBlockNode, insertBlockNode, moveBlockNode, removeBlockNode, updateBlockNode, type BlockPosition } from '../operations'

/*
 * The old block tree's operations, kept as a thin adapter over the node tree's (decision 0014): each converts the
 * block view to the node tree, runs the blocks field's operation (`../operations.ts`: the blocks' rules, then
 * `@shadestack/tree`'s `insertNode`, `moveNode`…) and converts back. Only the old editors call them (the page editor's
 * `useEditor` and `FieldBlocks`, which edit the block view until the website editor replaces them, editor plan C9);
 * the AI tools and core's services use the node tree's operations directly. Every operation returns a new tree and
 * never changes its input.
 */

export { TreeOperationError, type BlockPosition } from '../operations'

export interface FoundBlock {
  node: BlockNode
  /** `null` for top-level blocks. */
  parent: BlockNode | null
  index: number
  /** Indices from the root, e.g. `[2, 0]`. */
  path: number[]
}

/**
 * Whether a block of `childType` may be placed directly inside `parentType` (`null` = top level), according to both
 * definitions' `nesting` rules. `ancestors` (outermost first) is needed for `noSelfNesting`. Unknown types → false.
 * Does not check child counts.
 */
export function canContain(parentType: string | null, childType: string, ancestors: readonly string[] = []): boolean {
  return nestingProblem(parentType, childType, ancestors) === null
}

/** Depth-first search by id in the block view. Returns `null` when absent. */
export function findBlock(tree: BlockTree, id: string): FoundBlock | null {
  const stack: { nodes: BlockTree, parent: BlockNode | null, base: number[] }[] = [{ nodes: tree, parent: null, base: [] }]
  while (stack.length) {
    const { nodes, parent, base } = stack.pop()!
    for (const [index, node] of nodes.entries()) {
      const path = [...base, index]
      if (node.id === id) return { node, parent, index, path }
    }
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index]!
      if (node.children) stack.push({ nodes: node.children, parent: node, base: [...base, index] })
    }
  }
  return null
}

/** Runs a node tree operation on the block view; the same tree back when nothing changed. */
function viaNodes(tree: BlockTree, operation: (nodes: ReturnType<typeof toNodeTree>) => ReturnType<typeof toNodeTree>): BlockTree {
  const nodes = toNodeTree(tree)
  const next = operation(nodes)
  return next === nodes ? tree : toBlockTree(next)
}

/** Inserts `node` at `position` (`insertBlockNode`). */
export function insertBlock(tree: BlockTree, inserted: BlockNode, position: BlockPosition): BlockTree {
  return viaNodes(tree, nodes => insertBlockNode(nodes, blockToNode(inserted), position))
}

/** Moves block `id` to `position` (`moveBlockNode`); the same tree when it stays where it is. */
export function moveBlock(tree: BlockTree, id: string, position: BlockPosition): BlockTree {
  return viaNodes(tree, nodes => moveBlockNode(nodes, id, position))
}

/** Removes block `id` and its children (`removeBlockNode`). */
export function removeBlock(tree: BlockTree, id: string): BlockTree {
  return viaNodes(tree, nodes => removeBlockNode(nodes, id))
}

/** Copies block `id` right after itself (`duplicateBlockNode`); the copy's id for the editor to select. */
export function duplicateBlock(tree: BlockTree, id: string): { tree: BlockTree, id: string } {
  const result = duplicateBlockNode(toNodeTree(tree), id)
  return { tree: toBlockTree(result.tree), id: result.id }
}

/** Merges `patch.props` into a block's props and/or sets its variant (`updateBlockNode`). */
export function updateBlock(tree: BlockTree, id: string, patch: { props?: Record<string, unknown>, variant?: string }): BlockTree {
  return viaNodes(tree, nodes => updateBlockNode(nodes, id, patch))
}
