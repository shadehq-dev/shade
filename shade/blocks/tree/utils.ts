import type { BlockNode, BlockTree } from '../types'
import { getBlock } from '../registry'

/** Random block id: 12 url-safe characters (~71 bits). */
export function createBlockId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  let id = ''
  for (const byte of bytes) id += alphabet[byte & 63]
  return id
}

/**
 * New node of a registered type with its default variant and a deep copy of its default props.
 * Throws for unknown types.
 */
export function createBlockNode(type: string, overrides: Partial<Pick<BlockNode, 'variant' | 'props'>> = {}): BlockNode {
  const definition = getBlock(type)
  if (!definition) throw new Error(`Unknown block type "${type}"`)
  const accepts = definition.nesting?.accepts
  const node: BlockNode = {
    id: createBlockId(),
    type,
    variant: overrides.variant ?? definition.defaultVariant,
    props: { ...structuredClone(definition.defaultProps as Record<string, unknown>), ...overrides.props }
  }
  if (accepts === '*' || (accepts && accepts.length > 0)) {
    // Containers start with their default children, e.g. columns → two column blocks.
    node.children = (definition.nesting?.defaultChildren ?? []).map(childType => createBlockNode(childType))
  }
  return node
}

export interface WalkContext {
  parent: BlockNode | null
  /** 0 for top-level blocks. */
  depth: number
  /** Index within the parent's children (or the tree). */
  index: number
  /** Path of indices from the root, e.g. `[2, 0]` = first child of the third block. */
  path: number[]
}

/**
 * Depth-first, pre-order traversal. Return `false` from the visitor to skip a node's children.
 */
export function walkBlocks(
  tree: BlockTree,
  // `void` keeps visitors that return nothing valid; `false` skips the node's children.
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  visitor: (node: BlockNode, context: WalkContext) => void | false
): void {
  const visit = (nodes: BlockNode[], parent: BlockNode | null, depth: number, basePath: number[]) => {
    nodes.forEach((node, index) => {
      const path = [...basePath, index]
      const result = visitor(node, { parent, depth, index, path })
      if (result !== false && node.children?.length) visit(node.children, node, depth + 1, path)
    })
  }
  visit(tree, null, 0, [])
}
