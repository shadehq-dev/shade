import { TOP, placeInside, type Place, type TreeRules } from './nesting'
import { childLists, type ListName, type NodeTree, type TreeNode } from './nodes'

/** Where a node stands: `parentId` (null for the top level), the list it is in and its index there. */
export interface Location {
  parentId: string | null
  list: ListName
  index: number
}

export interface FoundNode extends Location {
  node: TreeNode
  /** Its parent node, or null at the top level. */
  parent: TreeNode | null
  /** Every node above it, outermost first, each with the list it leads down through. */
  ancestors: { node: TreeNode, list: ListName }[]
}

/** Depth-first search by id. Null when the tree has no such node. */
export function findNode(tree: NodeTree, id: string): FoundNode | null {
  const ancestors: { node: TreeNode, list: ListName }[] = []
  const visit = (nodes: readonly TreeNode[], parent: TreeNode | null, list: ListName): FoundNode | null => {
    for (const [index, node] of nodes.entries()) {
      if (node.id === id) return { node, parent, parentId: parent?.id ?? null, list, index, ancestors: [...ancestors] }
      for (const [inner, children] of childLists(node)) {
        ancestors.push({ node, list: inner })
        const found = visit(children, node, inner)
        ancestors.pop()
        if (found) return found
      }
    }
    return null
  }
  return visit(tree.nodes, null, 'children')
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
  const visit = (nodes: readonly TreeNode[], parent: TreeNode | null, list: ListName, depth: number) => {
    nodes.forEach((node, index) => {
      if (visitor(node, { parent, parentId: parent?.id ?? null, list, index, depth }) === false) return
      for (const [inner, children] of childLists(node)) visit(children, node, inner, depth + 1)
    })
  }
  visit(tree.nodes, null, 'children', 0)
}

/** Every id in these nodes and their subtrees. */
export function idsIn(nodes: readonly TreeNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    out.add(node.id)
    for (const [, children] of childLists(node)) idsIn(children, out)
  }
  return out
}

/** The place (nesting.ts) of the nodes in `list` of the node `ancestors` ends with, or the top for none. */
export function placeBelow(ancestors: readonly { node: TreeNode, list: ListName }[], rules: TreeRules = {}): Place {
  return ancestors.reduce((place, { node, list }) => placeInside(place, node, list, rules), TOP)
}
