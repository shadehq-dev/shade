import { createNodeId, type NodeId } from './names'
import { subtreeProblem, type Problem, type TreeRules } from './nesting'
import { childLists, childrenIn, hasList, TreeNode, withChildrenIn, type ListName, type NodeTree } from './nodes'
import { findNode, idsIn, placeBelow, type FoundNode } from './walk'

/*
 * Immutable tree operations for the editor (undo and redo rely on old trees staying intact), its `postMessage`
 * patches (editor plan C1) and the AI tools. Every operation returns a new tree and never changes its input;
 * untouched subtrees are shared. They replace the old block tree's (`shade/blocks/tree`) when platform step 6 adopts
 * this package.
 *
 * They check structure (the node's shape, ids exist and are unique, no cycles, the list exists) and the nesting rules
 * through `nesting.ts`, the same rules `validateTree` applies. They don't check attribute values, texts or
 * expressions: `validateTree` does that when the tree is saved.
 */

/** Where a node goes: in `list` (default `children`) of `parentId` (null: the top level), at `index` (clamped). */
export interface Position {
  parentId: NodeId | null
  list?: ListName | undefined
  index: number
}

/** Why an operation was refused. */
export type OperationErrorCode = 'not-found' | 'duplicate-id' | 'cycle' | 'list' | 'structure' | 'field' | Problem['code']

/** Thrown for an operation that can't be done (an unknown id, a forbidden place, moving a node into itself). */
export class TreeOperationError extends Error {
  override readonly name = 'TreeOperationError'
  constructor(readonly code: OperationErrorCode, message: string, readonly nodeId?: NodeId) {
    super(message)
  }
}

/** The fields `updateNode` may change: everything but the id, the type and the child lists. */
type OwnFields<T> = Omit<T, 'id' | 'type' | 'children' | 'then' | 'else' | 'empty' | 'fallback' | 'slots'>
export type NodePatch<T extends TreeNode = TreeNode> = T extends TreeNode ? Partial<OwnFields<T>> : never

const LIST_FIELDS = new Set(['id', 'type', 'children', 'then', 'else', 'empty', 'fallback', 'slots'])

const clamp = (index: number, length: number) => Math.max(0, Math.min(Math.trunc(index), length))

function mustFind(tree: NodeTree, id: NodeId): FoundNode {
  const found = findNode(tree, id)
  if (!found) throw new TreeOperationError('not-found', `There is no node "${id}"`, id)
  return found
}

/** The nodes with node `id` replaced by `update(node)`, or removed for null; null when `id` is not in them. */
function replaceIn(nodes: readonly TreeNode[], id: NodeId, update: (node: TreeNode) => TreeNode | null): TreeNode[] | null {
  for (const [index, node] of nodes.entries()) {
    if (node.id === id) {
      const next = update(node)
      return next ? nodes.with(index, next) : nodes.toSpliced(index, 1)
    }
    for (const [list, children] of childLists(node)) {
      const replaced = replaceIn(children, id, update)
      if (replaced) return nodes.with(index, withChildrenIn(node, list, replaced))
    }
  }
  return null
}

function replaceNode(tree: NodeTree, id: NodeId, update: (node: TreeNode) => TreeNode | null): NodeTree {
  const nodes = replaceIn(tree.nodes, id, update)
  if (!nodes) throw new TreeOperationError('not-found', `There is no node "${id}"`, id)
  return { ...tree, nodes }
}

/** The tree with the list at `position` replaced by `update(list)`. */
function replaceList(tree: NodeTree, position: Position, update: (nodes: TreeNode[]) => TreeNode[]): NodeTree {
  if (position.parentId === null) return { ...tree, nodes: update([...tree.nodes]) }
  const list = position.list ?? 'children'
  return replaceNode(tree, position.parentId, parent => withChildrenIn(parent, list, update([...childrenIn(parent, list)])))
}

/** Checks that `nodes` may stand in the list at `position` of `tree`, and throws why not. */
function checkPlacement(tree: NodeTree, nodes: readonly TreeNode[], position: Position, rules: TreeRules): void {
  const list = position.list ?? 'children'
  if (position.parentId === null) {
    if (list !== 'children') throw new TreeOperationError('list', 'The top level has only one list, children')
    const problem = subtreeProblem(nodes, placeBelow([], rules), rules)
    if (problem) throw new TreeOperationError(problem.code, problem.message, problem.nodeId)
    return
  }
  const parent = mustFind(tree, position.parentId)
  if (!hasList(parent.node, list)) throw new TreeOperationError('list', `This ${parent.node.type} node has no list ${list}`, parent.node.id)
  if (parent.node.type === 'component' && rules.components) {
    const slots = rules.components(parent.node.component)?.slots
    if (slots && !Object.hasOwn(slots, list.slice(5))) throw new TreeOperationError('list', `Component "${parent.node.component}" has no slot ${list.slice(5)}`, parent.node.id)
  }
  const problem = subtreeProblem(nodes, placeBelow([...parent.ancestors, { node: parent.node, list }], rules), rules)
  if (problem) throw new TreeOperationError(problem.code, problem.message, problem.nodeId)
}

function parseNode(node: unknown): TreeNode {
  const parsed = TreeNode.safeParse(node)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new TreeOperationError('structure', `${issue?.path.join('.') || 'node'}: ${issue?.message ?? 'not a node'}`)
  }
  return parsed.data
}

/**
 * Inserts `node` (with its subtree) at `position`. Refused (TreeOperationError) when the node's shape is wrong, an id
 * in it is already in the tree or used twice in it, the parent or its list doesn't exist, or the nesting rules refuse
 * it there.
 */
export function insertNode(tree: NodeTree, node: TreeNode, position: Position, rules: TreeRules = {}): NodeTree {
  const inserted = parseNode(node)
  const existing = idsIn(tree.nodes)
  const own = new Set<string>()
  const check = (nodes: readonly TreeNode[]) => nodes.forEach((child) => {
    if (existing.has(child.id) || own.has(child.id)) throw new TreeOperationError('duplicate-id', `The id "${child.id}" is already used`, child.id)
    own.add(child.id)
    for (const [, children] of childLists(child)) check(children)
  })
  check([inserted])
  checkPlacement(tree, [inserted], position, rules)
  return replaceList(tree, position, (nodes) => {
    nodes.splice(clamp(position.index, nodes.length), 0, inserted)
    return nodes
  })
}

/**
 * Moves node `id` (with its subtree) to `position`. `position.index` counts in the destination list after the node
 * has left its old place (what drag and drop reports). Moving it to where it is returns the same tree, so callers can
 * skip the history entry. Refused for an unknown id, a position inside the node itself, or a place the nesting rules
 * refuse.
 */
export function moveNode(tree: NodeTree, id: NodeId, position: Position, rules: TreeRules = {}): NodeTree {
  const found = mustFind(tree, id)
  const list = position.list ?? 'children'
  if (position.parentId !== null && idsIn([found.node]).has(position.parentId)) {
    throw new TreeOperationError('cycle', 'A node cannot be moved into itself', id)
  }
  const siblings = found.parent ? childrenIn(found.parent, found.list) : tree.nodes
  if (found.parentId === position.parentId && found.list === list && clamp(position.index, siblings.length - 1) === found.index) return tree
  const without = replaceNode(tree, id, () => null)
  checkPlacement(without, [found.node], position, rules)
  return replaceList(without, position, (nodes) => {
    nodes.splice(clamp(position.index, nodes.length), 0, found.node)
    return nodes
  })
}

/** Removes node `id` and its subtree. Refused for an unknown id. */
export function removeNode(tree: NodeTree, id: NodeId): NodeTree {
  return replaceNode(tree, id, () => null)
}

/**
 * Copies node `id` with its subtree, every id in the copy new, and inserts the copy right after the original.
 * @returns the new tree and the copy's id (the editor selects it).
 */
export function duplicateNode(tree: NodeTree, id: NodeId, rules: TreeRules = {}): { tree: NodeTree, id: NodeId } {
  const found = mustFind(tree, id)
  const copy = (node: TreeNode): TreeNode => {
    let next: TreeNode = { ...structuredClone(node), id: createNodeId() }
    for (const [list, children] of childLists(node)) next = withChildrenIn(next, list, children.map(copy))
    return next
  }
  const duplicate = copy(found.node)
  return { tree: insertNode(tree, duplicate, { parentId: found.parentId, list: found.list, index: found.index + 1 }, rules), id: duplicate.id }
}

/**
 * Changes node `id`'s own fields (`patch` replaces each field it names; a field set to `undefined` is removed). Its
 * id, type and children can't be changed here: use the other operations. Refused when the result has the wrong shape
 * or the nesting rules refuse it where it stands (a tag changed to one that can't hold its children, a link made
 * inside another link).
 */
export function updateNode(tree: NodeTree, id: NodeId, patch: NodePatch, rules: TreeRules = {}): NodeTree {
  const found = mustFind(tree, id)
  for (const field of Object.keys(patch)) {
    if (LIST_FIELDS.has(field)) throw new TreeOperationError('field', `${field} cannot be changed with updateNode`, id)
  }
  const merged = Object.fromEntries(Object.entries({ ...found.node, ...patch }).filter(([, value]) => value !== undefined))
  const updated = parseNode(merged)
  const problem = subtreeProblem([updated], placeBelow(found.ancestors, rules), rules)
  if (problem) throw new TreeOperationError(problem.code, problem.message, problem.nodeId)
  return replaceNode(tree, id, () => updated)
}
