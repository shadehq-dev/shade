import { childLists, childrenIn, createNodeId, duplicateNode, findNode, idsIn, inputProblem, insertNode, moveNode, removeNode, TreeNode, TreeOperationError, updateNode, type ComponentNode, type ListName, type NodeTree } from '@shadestack/tree'
import { BLOCK_SLOT, blockToNode, nodeToBlock } from '../fields'
import { blockTreeRules } from './components'
import { nestingProblem } from './nesting'
import { getBlock } from './registry'
import { withItemIds } from './tree/utils'

/*
 * The blocks field's tree operations (decision 0014): `@shadestack/tree`'s immutable operations (structure, ids, sizes,
 * the tree's nesting rules, structural sharing for undo and redo), with the blocks' own rules checked first, in their
 * words: where a block may stand (`nesting.ts`: accepts, allowed parents, the top level, no self-nesting) and how many
 * children a container holds (min, max, per variant). The AI tools and the core services use these; the old editors
 * reach them through the block tree adapters in `tree/operations.ts`.
 *
 * Like the tree's, they don't check props: `validateBlocksValue` does that when the tree is saved.
 */

export { TreeOperationError }

/** Where a block goes: inside `parentId` (null: the top level) at `index` (clamped to the list's length). */
export interface BlockPosition {
  parentId: string | null
  index: number
}

/** The list a block's children are in, for the tree's operations: the top level's, or a block's slot. */
const listOf = (parentId: string | null): ListName => (parentId === null ? 'children' : `slot:${BLOCK_SLOT}`)

interface FoundBlockNode {
  node: ComponentNode
  /** Null at the top level. */
  parent: ComponentNode | null
  index: number
  /** The blocks above it, outermost first. */
  ancestors: ComponentNode[]
}

const isBlock = (node: TreeNode | null | undefined): node is ComponentNode => !!node && node.type === 'component'

/** The block `id`, or null when the tree has none. */
export function findBlockNode(tree: NodeTree, id: string): FoundBlockNode | null {
  const found = findNode(tree, id)
  if (!found || !isBlock(found.node)) return null
  return { node: found.node, parent: isBlock(found.parent) ? found.parent : null, index: found.index, ancestors: found.ancestors.map(ancestor => ancestor.node).filter(isBlock) }
}

function mustFind(tree: NodeTree, id: string): FoundBlockNode {
  const found = findBlockNode(tree, id)
  if (!found) throw new TreeOperationError('not-found', `Block "${id}" does not exist`, id)
  return found
}

const childrenOf = (node: ComponentNode): TreeNode[] => childrenIn(node, `slot:${BLOCK_SLOT}`)
const labelOf = (node: ComponentNode) => getBlock(node.component)?.label ?? node.component

/** Child count limits of a container: exact per variant when set, else min/max. */
function childLimits(node: ComponentNode): { min: number, max: number } {
  const rules = getBlock(node.component)?.nesting ?? {}
  const exact = rules.childrenPerVariant?.[node.variant ?? '']
  return exact !== undefined
    ? { min: exact, max: exact }
    : { min: rules.minChildren ?? 0, max: rules.maxChildren ?? Number.POSITIVE_INFINITY }
}

/** The blocks' nesting rules and the parent's maximum, for a block of `type` inside `parentId`. */
function checkPlacement(tree: NodeTree, type: string, parentId: string | null): void {
  const parent = parentId === null ? null : findBlockNode(tree, parentId)
  if (parentId !== null && !parent) throw new TreeOperationError('not-found', `Block "${parentId}" does not exist`, parentId)
  const ancestors = parent ? [...parent.ancestors, parent.node].map(node => node.component) : []
  const problem = nestingProblem(parent?.node.component ?? null, type, ancestors)
  if (problem) throw new TreeOperationError('nesting', problem)
  if (parent) {
    const { max } = childLimits(parent.node)
    if (childrenOf(parent.node).length + 1 > max) throw new TreeOperationError('nesting', `${labelOf(parent.node)} holds at most ${max} blocks`, parent.node.id)
  }
}

function checkMinimum(found: FoundBlockNode): void {
  if (!found.parent) return
  const { min } = childLimits(found.parent)
  if (childrenOf(found.parent).length - 1 < min) throw new TreeOperationError('nesting', `${labelOf(found.parent)} needs at least ${min} blocks`, found.parent.id)
}

const clamp = (index: number, length: number) => Math.max(0, Math.min(Math.trunc(index), length))

/** A block node with an id on every item of its repeater props (translations attach to them, decision 0005). */
function withNodeItemIds(node: ComponentNode): ComponentNode {
  const block = nodeToBlock(node)
  if (!block) return node
  const props = withItemIds(block.type, block.props)
  return props === block.props ? node : { ...node, props: blockToNode({ ...block, props, children: undefined }).props ?? {} }
}

/**
 * Inserts the block `node` (with its children) at `position`. Refused (TreeOperationError) for a node that isn't a
 * block, an unknown parent, a place the blocks' nesting rules refuse, a parent at its maximum, an id already in the
 * tree, and whatever the tree's own `insertNode` refuses (its shape, sizes).
 */
export function insertBlockNode(tree: NodeTree, node: TreeNode, position: BlockPosition): NodeTree {
  if (!isBlock(node) || typeof node.component !== 'string') throw new TreeOperationError('component', 'Only blocks can be added to a blocks field')
  checkPlacement(tree, node.component, position.parentId)
  return insertNode(tree, withNodeItemIds(node), { parentId: position.parentId, list: listOf(position.parentId), index: position.index }, blockTreeRules())
}

/**
 * Moves block `id` (with its children) to `position`; `index` counts in the destination after the block left its old
 * place (what drag and drop reports). Moving it to where it is returns the same tree. Refused for an unknown id, a
 * place inside the block itself, the nesting rules, and a container that would drop below its minimum.
 */
export function moveBlockNode(tree: NodeTree, id: string, position: BlockPosition): NodeTree {
  const found = mustFind(tree, id)
  if (position.parentId !== null && idsIn([found.node]).has(position.parentId)) throw new TreeOperationError('cycle', 'A block cannot be moved into itself', id)
  const sameParent = (found.parent?.id ?? null) === position.parentId
  const siblings = found.parent ? childrenOf(found.parent) : tree.nodes
  if (sameParent && clamp(position.index, siblings.length - 1) === found.index) return tree
  if (!sameParent) checkMinimum(found)
  checkPlacement(removeNode(tree, id), found.node.component, position.parentId)
  return moveNode(tree, id, { parentId: position.parentId, list: listOf(position.parentId), index: position.index }, blockTreeRules())
}

/** Removes block `id` with its children. Refused for an unknown id, or a container that would drop below its minimum. */
export function removeBlockNode(tree: NodeTree, id: string): NodeTree {
  checkMinimum(mustFind(tree, id))
  return removeNode(tree, id)
}

/**
 * Copies block `id` with its children, every id new and every prop a copy, right after the original. Refused for an
 * unknown id or a parent at its maximum.
 * @returns the new tree and the copy's id (the editor selects it).
 */
export function duplicateBlockNode(tree: NodeTree, id: string): { tree: NodeTree, id: string } {
  const found = mustFind(tree, id)
  checkPlacement(tree, found.node.component, found.parent?.id ?? null)
  return duplicateNode(tree, id, blockTreeRules())
}

/**
 * Pastes copied blocks (with their children) at `position`, in order, every id new so they never meet the originals:
 * what the website editor's clipboard holds, which may come from another page or another tab. Each is checked as
 * `insertBlockNode` checks a block (only blocks, their shape and sizes, the nesting rules, the parent's maximum); the
 * first refusal refuses the whole paste.
 * @returns the new tree and the pasted blocks' ids (the editor selects them).
 */
export function pasteBlockNodes(tree: NodeTree, nodes: readonly unknown[], position: BlockPosition): { tree: NodeTree, ids: string[] } {
  let next = tree
  const ids: string[] = []
  nodes.forEach((given, offset) => {
    // The copy comes from outside (the clipboard): its size and shape are checked before it is cloned.
    const raw = inputProblem(given, blockTreeRules())
    if (raw) throw new TreeOperationError(raw.code, raw.message)
    const parsed = TreeNode.safeParse(given)
    if (!parsed.success) throw new TreeOperationError('structure', 'Only blocks can be pasted')
    const copy = parsed.data
    const stack: TreeNode[] = [copy]
    while (stack.length) {
      const node = stack.pop()!
      node.id = createNodeId()
      for (const [, children] of childLists(node)) stack.push(...children)
    }
    next = insertBlockNode(next, copy, { parentId: position.parentId, index: position.index + offset })
    ids.push(copy.id)
  })
  return { tree: next, ids }
}

/**
 * Changes a block's props (merged into the ones it has) and/or its variant. Changing the variant of a container with
 * `childrenPerVariant` doesn't add or remove children: the editor does that as its own step.
 */
export function updateBlockNode(tree: NodeTree, id: string, patch: { props?: Record<string, unknown>, variant?: string }): NodeTree {
  const found = mustFind(tree, id)
  const block = nodeToBlock(found.node)!
  const props = patch.props ? withItemIds(block.type, { ...block.props, ...patch.props }) : undefined
  return updateNode(tree, id, {
    ...(patch.variant !== undefined ? { variant: patch.variant } : {}),
    ...(props ? { props: blockToNode({ id: block.id, type: block.type, props }).props } : {})
  }, blockTreeRules())
}
