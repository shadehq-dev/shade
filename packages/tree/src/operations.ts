import { DEFAULT_MAX_DEPTH, DEFAULT_MAX_NODES, inputProblem } from './limits.ts'
import { createNodeId, type NodeId } from './names.ts'
import { subtreeProblem, type Problem, type TreeRules } from './nesting.ts'
import { childLists, childrenIn, hasList, TreeNode, withChildrenIn, type ListName, type NodeTree } from './nodes.ts'
import { findNode, idsIn, measure, placeBelow, type FoundNode } from './walk.ts'

/*
 * Immutable tree operations for the editor (undo and redo rely on old trees staying intact), its `postMessage`
 * patches (editor plan C1) and the AI tools. Every operation returns a new tree and never changes its input;
 * untouched subtrees are shared. They replace the old block tree's (`shade/blocks/tree`) when platform step 6 adopts
 * this package.
 *
 * They check structure (the node's shape, ids exist and are unique, no cycles, the list exists), the size limits
 * (`rules.maxNodes`, `rules.maxDepth`, as `validateTree`'s) and the nesting rules through `nesting.ts`, the same rules
 * `validateTree` applies. A node they are given is untrusted (the AI tools pass what a model wrote): it goes through
 * `inputProblem` before its schema reads it, and every walk is iterative, so no input can overflow the stack. They
 * don't check attribute values, texts, expressions or locks: `validateTree` does that when the tree is saved, and
 * `editProblems` (`rights.ts`) the locks.
 */

/** Where a node goes: in `list` (default `children`) of `parentId` (null: the top level), at `index` (clamped). */
export interface Position {
  parentId: NodeId | null
  list?: ListName | undefined
  index: number
}

/** Why an operation was refused. */
export type OperationErrorCode = 'not-found' | 'duplicate-id' | 'cycle' | 'list' | 'structure' | 'field' | 'too-large' | Problem['code']

/** Thrown for an operation that can't be done (an unknown id, a forbidden place, moving a node into itself). */
export class TreeOperationError extends Error {
  override readonly name = 'TreeOperationError'
  readonly code: OperationErrorCode
  readonly nodeId: NodeId | undefined
  constructor(code: OperationErrorCode, message: string, nodeId?: NodeId) {
    super(message)
    this.code = code
    this.nodeId = nodeId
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

/** The tree with the node `found` replaced by `next`, or removed for null: a new path from the top, the rest shared. */
function replaceAt(tree: NodeTree, found: FoundNode, next: TreeNode | null): NodeTree {
  const chain = found.ancestors
  const listAt = (depth: number): TreeNode[] => depth === 0 ? tree.nodes : childrenIn(chain[depth - 1]!.node, chain[depth - 1]!.list)
  let nodes = listAt(chain.length)
  nodes = next ? nodes.with(found.index, next) : nodes.toSpliced(found.index, 1)
  for (let depth = chain.length - 1; depth >= 0; depth--) {
    const { node, list, index } = chain[depth]!
    nodes = listAt(depth).with(index, withChildrenIn(node, list, nodes))
  }
  return { ...tree, nodes }
}

/** The tree with the list at `position` replaced by `update(list)`. */
function replaceList(tree: NodeTree, position: Position, update: (nodes: TreeNode[]) => TreeNode[]): NodeTree {
  if (position.parentId === null) return { ...tree, nodes: update([...tree.nodes]) }
  const list = position.list ?? 'children'
  const parent = mustFind(tree, position.parentId)
  return replaceAt(tree, parent, withChildrenIn(parent.node, list, update([...childrenIn(parent.node, list)])))
}

/**
 * Checks that `nodes` may stand in the list at `position` of `tree`, and throws why not: the list, the size limits
 * (`adding`: whether the nodes are new to the tree, so they count towards `maxNodes`) and the nesting rules.
 */
function checkPlacement(tree: NodeTree, nodes: readonly TreeNode[], position: Position, rules: TreeRules, adding: boolean): void {
  const list = position.list ?? 'children'
  let parent: FoundNode | null = null
  if (position.parentId === null) {
    if (list !== 'children') throw new TreeOperationError('list', 'The top level has only one list, children')
  } else {
    parent = mustFind(tree, position.parentId)
    if (!hasList(parent.node, list)) throw new TreeOperationError('list', `This ${parent.node.type} node has no list ${list}`, parent.node.id)
    if (parent.node.type === 'component' && rules.components) {
      const slots = rules.components(parent.node.component)?.slots
      if (slots && !Object.hasOwn(slots, list.slice(5))) throw new TreeOperationError('list', `Component "${parent.node.component}" has no slot ${list.slice(5)}`, parent.node.id)
    }
  }

  const maxNodes = rules.maxNodes ?? DEFAULT_MAX_NODES
  const maxDepth = rules.maxDepth ?? DEFAULT_MAX_DEPTH
  const { count, height } = measure(nodes)
  if (adding && measure(tree.nodes).count + count > maxNodes) throw new TreeOperationError('too-large', `A tree may hold at most ${maxNodes} nodes`)
  const depth = parent ? parent.ancestors.length + 1 : 0
  if (depth + height > maxDepth) throw new TreeOperationError('too-large', `Nodes may be nested at most ${maxDepth} levels deep`)

  const above = parent ? [...parent.ancestors, { node: parent.node, list }] : []
  const problem = subtreeProblem(nodes, placeBelow(above, rules), rules)
  if (problem) throw new TreeOperationError(problem.code, problem.message, problem.nodeId)
}

/** Reads untrusted input as a node: the size limits first, without recursion, then the strict schema. */
function parseNode(node: unknown, rules: TreeRules): TreeNode {
  const raw = inputProblem(node, rules)
  if (raw) throw new TreeOperationError(raw.code, raw.message)
  const parsed = TreeNode.safeParse(node)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new TreeOperationError('structure', `${issue?.path.join('.') || 'node'}: ${issue?.message ?? 'not a node'}`)
  }
  return parsed.data
}

/**
 * Inserts `node` (with its subtree) at `position`. Refused (TreeOperationError) when the node's shape is wrong or it
 * is too large or deep (`too-large`, `structure`), an id in it is already in the tree or used twice in it, the
 * parent or its list doesn't exist, the tree would pass its limits, or the nesting rules refuse it there.
 */
export function insertNode(tree: NodeTree, node: TreeNode, position: Position, rules: TreeRules = {}): NodeTree {
  const inserted = parseNode(node, rules)
  const existing = idsIn(tree.nodes)
  const own = new Set<string>()
  const stack: TreeNode[] = [inserted]
  while (stack.length) {
    const child = stack.pop()!
    if (existing.has(child.id) || own.has(child.id)) throw new TreeOperationError('duplicate-id', `The id "${child.id}" is already used`, child.id)
    own.add(child.id)
    for (const [, children] of childLists(child)) stack.push(...children)
  }
  checkPlacement(tree, [inserted], position, rules, true)
  return replaceList(tree, position, (nodes) => {
    nodes.splice(clamp(position.index, nodes.length), 0, inserted)
    return nodes
  })
}

/**
 * Moves node `id` (with its subtree) to `position`. `position.index` counts in the destination list after the node
 * has left its old place (what drag and drop reports). Moving it to where it is returns the same tree, so callers can
 * skip the history entry. Refused for an unknown id, a position inside the node itself, a place deeper than the limit
 * allows, or a place the nesting rules refuse.
 */
export function moveNode(tree: NodeTree, id: NodeId, position: Position, rules: TreeRules = {}): NodeTree {
  const found = mustFind(tree, id)
  const list = position.list ?? 'children'
  if (position.parentId !== null && idsIn([found.node]).has(position.parentId)) {
    throw new TreeOperationError('cycle', 'A node cannot be moved into itself', id)
  }
  const siblings = found.parent ? childrenIn(found.parent, found.list) : tree.nodes
  if (found.parentId === position.parentId && found.list === list && clamp(position.index, siblings.length - 1) === found.index) return tree
  const without = replaceAt(tree, found, null)
  checkPlacement(without, [found.node], position, rules, false)
  return replaceList(without, position, (nodes) => {
    nodes.splice(clamp(position.index, nodes.length), 0, found.node)
    return nodes
  })
}

/** Removes node `id` and its subtree. Refused for an unknown id. */
export function removeNode(tree: NodeTree, id: NodeId): NodeTree {
  return replaceAt(tree, mustFind(tree, id), null)
}

/**
 * Copies node `id` with its subtree, every id in the copy new, and inserts the copy right after the original. Refused
 * when the copy would take the tree past `rules.maxNodes`.
 * @returns the new tree and the copy's id (the editor selects it).
 */
export function duplicateNode(tree: NodeTree, id: NodeId, rules: TreeRules = {}): { tree: NodeTree, id: NodeId } {
  const found = mustFind(tree, id)
  // The subtree comes from the tree as given: check it before cloning, which would recurse through it.
  const raw = inputProblem(found.node, rules)
  if (raw) throw new TreeOperationError(raw.code, raw.message, id)
  const duplicate = structuredClone(found.node)
  const stack: TreeNode[] = [duplicate]
  while (stack.length) {
    const node = stack.pop()!
    node.id = createNodeId()
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return { tree: insertNode(tree, duplicate, { parentId: found.parentId, list: found.list, index: found.index + 1 }, rules), id: duplicate.id }
}

/**
 * Changes node `id`'s own fields (`patch` replaces each field it names; a field set to `undefined` is removed). Its
 * id, type and children can't be changed here: use the other operations. Refused when the result has the wrong shape
 * or is too large, or the nesting rules refuse it where it stands (a tag changed to one that can't hold its children,
 * a link made inside another link).
 */
export function updateNode(tree: NodeTree, id: NodeId, patch: NodePatch, rules: TreeRules = {}): NodeTree {
  const found = mustFind(tree, id)
  for (const field of Object.keys(patch)) {
    if (LIST_FIELDS.has(field)) throw new TreeOperationError('field', `${field} cannot be changed with updateNode`, id)
  }
  const merged = Object.fromEntries(Object.entries({ ...found.node, ...patch }).filter(([, value]) => value !== undefined))
  const updated = parseNode(merged, rules)
  const problem = subtreeProblem([updated], placeBelow(found.ancestors, rules), rules)
  if (problem) throw new TreeOperationError(problem.code, problem.message, problem.nodeId)
  return replaceAt(tree, found, updated)
}
