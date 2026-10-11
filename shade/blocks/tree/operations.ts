import type { BlockNode, BlockTree } from '../types'
import { nestingProblem } from '../nesting'
import { getBlock } from '../registry'
import { createBlockId, withItemIds, withTreeItemIds } from './utils'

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
export function findBlock(tree: BlockTree, id: string): FoundBlock | null {
  const visit = (nodes: BlockTree, parent: BlockNode | null, base: number[]): FoundBlock | null => {
    for (const [index, node] of nodes.entries()) {
      const path = [...base, index]
      if (node.id === id) return { node, parent, index, path }
      const found = node.children ? visit(node.children, node, path) : null
      if (found) return found
    }
    return null
  }
  return visit(tree, null, [])
}

/** Every id in a subtree. */
function idsOf(nodes: readonly BlockNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(node.id)
    if (node.children) idsOf(node.children, out)
  }
  return out
}

/** Types from the root down to (and including) `parentId`, outermost first. */
function ancestorTypes(tree: BlockTree, parentId: string | null): string[] {
  if (parentId === null) return []
  const found = findBlock(tree, parentId)
  if (!found) return []
  const types: string[] = []
  let nodes = tree
  for (const index of found.path) {
    const node = nodes[index]!
    types.push(node.type)
    nodes = node.children ?? []
  }
  return types
}

/** Child count limits of a container: exact per variant when set, else min/max. */
function childLimits(node: BlockNode): { min: number, max: number } {
  const rules = getBlock(node.type)?.nesting ?? {}
  const exact = rules.childrenPerVariant?.[node.variant ?? '']
  return exact !== undefined
    ? { min: exact, max: exact }
    : { min: rules.minChildren ?? 0, max: rules.maxChildren ?? Number.POSITIVE_INFINITY }
}

const labelOf = (node: BlockNode) => getBlock(node.type)?.label ?? node.type

/** A copy of the tree with the children of `parentId` (or the top level) replaced. */
function withChildren(tree: BlockTree, parentId: string | null, update: (children: BlockNode[]) => BlockNode[]): BlockTree {
  if (parentId === null) return update([...tree])
  const replace = (nodes: BlockTree): BlockTree => nodes.map((node) => {
    if (node.id === parentId) return { ...node, children: update([...node.children ?? []]) }
    return node.children ? { ...node, children: replace(node.children) } : node
  })
  return replace(tree)
}

/** A copy of the tree with block `id` replaced by `update(node)`. */
function withNode(tree: BlockTree, id: string, update: (node: BlockNode) => BlockNode): BlockTree {
  const replace = (nodes: BlockTree): BlockTree => nodes.map((node) => {
    if (node.id === id) return update(node)
    return node.children ? { ...node, children: replace(node.children) } : node
  })
  return replace(tree)
}

const clamp = (index: number, length: number) => Math.max(0, Math.min(Math.trunc(index), length))

/** Nesting rules and the parent's maximum, for placing a block of `type` inside `parentId`. */
function checkPlacement(tree: BlockTree, type: string, parentId: string | null): void {
  const parent = parentId === null ? null : findBlock(tree, parentId)
  if (parentId !== null && !parent) throw new TreeOperationError(`Block "${parentId}" does not exist`)
  const problem = nestingProblem(parent?.node.type ?? null, type, ancestorTypes(tree, parentId))
  if (problem) throw new TreeOperationError(problem)
  if (parent) {
    const { max } = childLimits(parent.node)
    if ((parent.node.children?.length ?? 0) + 1 > max) throw new TreeOperationError(`${labelOf(parent.node)} holds at most ${max} blocks`)
  }
}

function checkMinimum(found: FoundBlock): void {
  if (!found.parent) return
  const { min } = childLimits(found.parent)
  if ((found.parent.children?.length ?? 0) - 1 < min) throw new TreeOperationError(`${labelOf(found.parent)} needs at least ${min} blocks`)
}

function removeAt(tree: BlockTree, found: FoundBlock): BlockTree {
  return withChildren(tree, found.parent?.id ?? null, children => children.filter(child => child.id !== found.node.id))
}

/**
 * Inserts `node` at `position`.
 * - TreeOperationError when `parentId` is not in the tree, when `canContain` refuses, when the parent
 *   would exceed `maxChildren`, or when any id inside `node` already exists in the tree.
 * - `index` is clamped to `[0, children.length]`.
 */
export function insertBlock(tree: BlockTree, inserted: BlockNode, position: BlockPosition): BlockTree {
  // Items of repeater props get their ids (translations attach to them).
  const node = withTreeItemIds([inserted])[0]!
  const existing = idsOf(tree)
  for (const id of idsOf([node])) {
    if (existing.has(id)) throw new TreeOperationError(`Block id "${id}" already exists`)
  }
  checkPlacement(tree, node.type, position.parentId)
  return withChildren(tree, position.parentId, (children) => {
    children.splice(clamp(position.index, children.length), 0, node)
    return children
  })
}

/**
 * Moves block `id` (with its subtree) to `position`.
 * - `position.index` refers to the destination list **after** the block has been removed from its
 *   old place (what drag-and-drop libraries report).
 * - TreeOperationError when `id` is unknown, when `parentId` is the block itself or one of its descendants,
 *   or when nesting rules / `maxChildren` / `minChildren` of the old parent would be violated.
 * - Moving to the same place returns the input tree unchanged (same reference), so callers can skip history.
 */
export function moveBlock(tree: BlockTree, id: string, position: BlockPosition): BlockTree {
  const found = findBlock(tree, id)
  if (!found) throw new TreeOperationError(`Block "${id}" does not exist`)
  if (position.parentId !== null && idsOf([found.node]).has(position.parentId)) {
    throw new TreeOperationError('A block cannot be moved into itself')
  }
  const sameParent = (found.parent?.id ?? null) === position.parentId
  const siblings = found.parent ? found.parent.children ?? [] : tree
  if (sameParent && clamp(position.index, siblings.length - 1) === found.index) return tree
  if (!sameParent) checkMinimum(found)

  const without = removeAt(tree, found)
  checkPlacement(without, found.node.type, position.parentId)
  return withChildren(without, position.parentId, (children) => {
    children.splice(clamp(position.index, children.length), 0, found.node)
    return children
  })
}

/**
 * Removes block `id` and its subtree.
 * - TreeOperationError for unknown ids, or when the parent would drop below `minChildren`
 *   (e.g. the last-but-one column of a columns block — remove the columns block instead).
 */
export function removeBlock(tree: BlockTree, id: string): BlockTree {
  const found = findBlock(tree, id)
  if (!found) throw new TreeOperationError(`Block "${id}" does not exist`)
  checkMinimum(found)
  return removeAt(tree, found)
}

/**
 * Copies block `id` (deep, including children) and inserts the copy right after the original.
 * - Every id in the copy is regenerated with `createBlockId` — duplicate ids would break selection,
 *   the preview bridge and `validateBlockTree`.
 * - Props are deep-cloned (`structuredClone`), never shared with the original.
 * - TreeOperationError for unknown ids or when the parent is at `maxChildren`.
 * @returns the new tree and the copy's id (the editor selects it).
 */
export function duplicateBlock(tree: BlockTree, id: string): { tree: BlockTree, id: string } {
  const found = findBlock(tree, id)
  if (!found) throw new TreeOperationError(`Block "${id}" does not exist`)
  const copy = (node: BlockNode): BlockNode => ({
    ...node,
    id: createBlockId(),
    props: structuredClone(node.props),
    ...(node.children ? { children: node.children.map(copy) } : {})
  })
  const duplicate = copy(found.node)
  return { tree: insertBlock(tree, duplicate, { parentId: found.parent?.id ?? null, index: found.index + 1 }), id: duplicate.id }
}

/**
 * Replaces a block's `props` and/or `variant` (shallow merge of `patch.props` into the existing props).
 * - TreeOperationError for unknown ids.
 * - Changing the variant of a block with `nesting.childrenPerVariant` does not add/remove children here;
 *   the editor does that explicitly so it can be undone as one step.
 */
export function updateBlock(
  tree: BlockTree,
  id: string,
  patch: { props?: Record<string, unknown>, variant?: string }
): BlockTree {
  if (!findBlock(tree, id)) throw new TreeOperationError(`Block "${id}" does not exist`)
  return withNode(tree, id, node => ({
    ...node,
    ...(patch.variant !== undefined ? { variant: patch.variant } : {}),
    ...(patch.props ? { props: withItemIds(node.type, { ...node.props, ...patch.props }) } : {})
  }))
}
