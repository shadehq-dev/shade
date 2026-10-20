import { diffTrees, type NodeTree, type TreeNode } from '@shadestack/tree'
import { nodeToBlock, toNodeTree } from '../../fields'
import type { BlockNode, BlockTree } from '../types'

/** One difference between two versions of a blocks field, by block id, as the history and the reviews list them. */
export type BlockChange
  = | { kind: 'added', block: BlockNode }
    | { kind: 'removed', block: BlockNode }
    | { kind: 'moved', block: BlockNode }
    | { kind: 'changed', block: BlockNode, props: string[], variant: boolean }

/**
 * A node as a block for showing a change: a node that isn't a block (stored past validation) shows as a block of its
 * node type with nothing in it, so it is never hidden from a review.
 */
const shown = (node: TreeNode): BlockNode => nodeToBlock(node) ?? { id: node.id, type: node.type, props: {} }

/**
 * What changed from `before` to `after`, block by block (decision 0058: the node tree's `diffTrees`, for reviews, AI
 * changes and the version history): blocks added and removed, blocks moved to another parent or reordered among the
 * siblings they kept, and blocks whose fields changed. Every field `diffTrees` reports is listed: a prop by its name
 * (`props.items.0.question` is `items`), the variant as `variant`, and anything else (a changed block type, classes,
 * locks, a node's type) by its own name among the props, so no change can pass a review unseen. In tree order of
 * `after`, removed blocks last.
 */
export function diffBlockNodes(before: NodeTree, after: NodeTree): BlockChange[] {
  return diffTrees(before, after).map((change): BlockChange => {
    if (change.kind !== 'changed') return { kind: change.kind, block: shown(change.node) }
    const props = new Set<string>()
    let variant = false
    for (const field of change.fields) {
      const [base, name] = field.split('.')
      if (base === 'variant') variant = true
      else if (base === 'props' && name !== undefined) props.add(name)
      else props.add(base!)
    }
    return { kind: 'changed', block: shown(change.node), props: [...props], variant }
  })
}

/** `diffBlockNodes` for two block trees (the block view): the old editors' history. */
export function diffBlocks(before: BlockTree, after: BlockTree): BlockChange[] {
  return diffBlockNodes(toNodeTree(before), toNodeTree(after))
}
