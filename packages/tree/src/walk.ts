import { TOP, placeInside, type Place, type TreeRules } from './nesting.ts'
import { childLists, type ListName, type NodeTree, type TreeNode } from './nodes.ts'

/*
 * Walking a tree. Every helper here is iterative, with its own stack, so a tree nested deeper than the call stack
 * allows (an unchecked input) can't make it throw.
 */

/** Where a node stands: `parentId` (null for the top level), the list it is in and its index there. */
export interface Location {
  parentId: string | null
  list: ListName
  index: number
}

/** A node above another: the list it leads down through, and its own index in the list it stands in. */
export interface Ancestor {
  node: TreeNode
  list: ListName
  index: number
}

export interface FoundNode extends Location {
  node: TreeNode
  /** Its parent node, or null at the top level. */
  parent: TreeNode | null
  /** Every node above it, outermost first, each with the list it leads down through. */
  ancestors: Ancestor[]
}

/** One step down, for the stacks below: the node, where it stands, and the steps above it. */
interface Step {
  node: TreeNode
  list: ListName
  index: number
  depth: number
  up: Step | null
}

/** Pushes `node`'s children onto `stack` so they pop in tree order. */
function pushChildren(stack: Step[], step: Step): void {
  const lists = childLists(step.node)
  for (let at = lists.length - 1; at >= 0; at--) {
    const [list, children] = lists[at]!
    for (let index = children.length - 1; index >= 0; index--) stack.push({ node: children[index]!, list, index, depth: step.depth + 1, up: step })
  }
}

const topSteps = (nodes: readonly TreeNode[]): Step[] => nodes.map((node, index) => ({ node, list: 'children' as ListName, index, depth: 0, up: null })).reverse()

/** Depth-first search by id. Null when the tree has no such node. */
export function findNode(tree: NodeTree, id: string): FoundNode | null {
  const stack = topSteps(tree.nodes)
  while (stack.length) {
    const step = stack.pop()!
    if (step.node.id === id) {
      const ancestors: Ancestor[] = []
      for (let up = step.up, list = step.list; up; list = up.list, up = up.up) ancestors.push({ node: up.node, list, index: up.index })
      ancestors.reverse()
      return { node: step.node, parent: step.up?.node ?? null, parentId: step.up?.node.id ?? null, list: step.list, index: step.index, ancestors }
    }
    pushChildren(stack, step)
  }
  return null
}

export interface WalkContext extends Location {
  parent: TreeNode | null
  /** 0 for top-level nodes. */
  depth: number
}

/**
 * Depth-first, pre-order traversal of every node, in every list. Return `false` from the visitor to skip a node's
 * children.
 */
export function walkNodes(
  tree: NodeTree,
  // `void` keeps visitors that return nothing valid; `false` skips the node's children.
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  visitor: (node: TreeNode, context: WalkContext) => void | false
): void {
  const stack = topSteps(tree.nodes)
  while (stack.length) {
    const step = stack.pop()!
    const parent = step.up?.node ?? null
    if (visitor(step.node, { parent, parentId: parent?.id ?? null, list: step.list, index: step.index, depth: step.depth }) === false) continue
    pushChildren(stack, step)
  }
}

/** Every id in these nodes and their subtrees. */
export function idsIn(nodes: readonly TreeNode[], out = new Set<string>()): Set<string> {
  const stack = [...nodes]
  while (stack.length) {
    const node = stack.pop()!
    out.add(node.id)
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return out
}

/** How many nodes these subtrees hold, and how many levels the deepest goes below them (0 for nodes without children). */
export function measure(nodes: readonly TreeNode[]): { count: number, height: number } {
  const stack = nodes.map(node => ({ node, level: 0 }))
  let count = 0
  let height = 0
  while (stack.length) {
    const { node, level } = stack.pop()!
    count++
    if (level > height) height = level
    for (const [, children] of childLists(node)) for (const child of children) stack.push({ node: child, level: level + 1 })
  }
  return { count, height }
}

/** The place (nesting.ts) of the nodes in `list` of the node `ancestors` ends with, or the top for none. */
export function placeBelow(ancestors: readonly { node: TreeNode, list: ListName }[], rules: TreeRules = {}): Place {
  return ancestors.reduce((place, { node, list }) => placeInside(place, node, list, rules), TOP)
}
