import type { BlockNode, BlockTree } from '../types'
import { getBlock } from '../registry'
import { textLists } from '../define'
import { isAvailable } from '../../platform/plugins/switch'

/** Random block id: 12 url-safe characters (~71 bits). */
export function createBlockId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  let id = ''
  for (const byte of bytes) id += alphabet[byte & 63]
  return id
}

const isItem = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * A block's props with a unique `id` on every item of its repeater props (existing ids kept, missing or repeated ones
 * new), so translations of an item's text stay with that item when items move (decision 0015). Returns the same
 * object when every item already has its own id.
 */
export function withItemIds(type: string, props: Record<string, unknown>): Record<string, unknown> {
  let out = props
  const definition = getBlock(type)
  const lists = [...(definition?.fields ?? []).filter(field => field.kind === 'repeater').map(field => field.name), ...textLists(definition).map(list => list.name)]
  for (const name of lists) {
    const field = { name }
    const items = props[field.name]
    if (!Array.isArray(items)) continue
    const seen = new Set<string>()
    let changed = false
    const next = items.map((item: unknown) => {
      if (!isItem(item)) return item
      if (typeof item.id === 'string' && !seen.has(item.id)) {
        seen.add(item.id)
        return item
      }
      changed = true
      const id = createBlockId()
      seen.add(id)
      return { ...item, id }
    })
    if (!changed) continue
    if (out === props) out = { ...props }
    out[field.name] = next
  }
  return out
}

/**
 * The tree without the blocks of plugins that are off, children included: what the public site may show. Pages keep
 * those blocks ("hidden", decision 0011) and show them again when the plugin is switched back on. Returns the same
 * tree when nothing was left out.
 */
export function withoutUnavailableBlocks(tree: BlockTree): BlockTree {
  let changed = false
  const next = tree.flatMap((node) => {
    if (!isAvailable(node.type)) {
      changed = true
      return []
    }
    const children = node.children ? withoutUnavailableBlocks(node.children) : undefined
    if (children === node.children) return [node]
    changed = true
    return [{ ...node, children: children! }]
  })
  return changed ? next : tree
}

/** `withItemIds` for every block of a tree. Returns the same tree when nothing changed. */
export function withTreeItemIds(tree: BlockTree): BlockTree {
  let changed = false
  const next = tree.map((node) => {
    const props = withItemIds(node.type, node.props)
    const children = node.children ? withTreeItemIds(node.children) : undefined
    if (props === node.props && children === node.children) return node
    changed = true
    return { ...node, props, ...(children ? { children } : {}) }
  })
  return changed ? next : tree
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
