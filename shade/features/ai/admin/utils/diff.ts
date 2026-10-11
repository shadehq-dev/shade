import type { BlockNode, BlockTree } from '../../../../blocks/types'

/** One difference between two block trees, by block id. */
export type BlockChange
  = | { kind: 'added', block: BlockNode }
    | { kind: 'removed', block: BlockNode }
    | { kind: 'moved', block: BlockNode }
    | { kind: 'changed', block: BlockNode, props: string[], variant: boolean }

interface Placed { node: BlockNode, parentId: string | null, index: number }

function flatten(tree: BlockTree): Map<string, Placed> {
  const out = new Map<string, Placed>()
  const visit = (nodes: BlockTree, parentId: string | null) => nodes.forEach((node, index) => {
    out.set(node.id, { node, parentId, index })
    if (node.children) visit(node.children, node.id)
  })
  visit(tree, null)
  return out
}

/**
 * What changed from `before` to `after`, block by block (for reviewing AI changes): blocks added and removed,
 * blocks moved to another parent or position, and blocks whose props or style changed (with the prop names).
 * In tree order of `after`, removed blocks last.
 */
export function diffBlocks(before: BlockTree, after: BlockTree): BlockChange[] {
  const old = flatten(before)
  const now = flatten(after)
  const changes: BlockChange[] = []
  for (const [id, { node, parentId, index }] of now) {
    const previous = old.get(id)
    if (!previous) {
      changes.push({ kind: 'added', block: node })
      continue
    }
    const props = [...new Set([...Object.keys(node.props), ...Object.keys(previous.node.props)])]
      .filter(name => JSON.stringify(node.props[name]) !== JSON.stringify(previous.node.props[name]))
    const variant = node.variant !== previous.node.variant
    if (props.length || variant) changes.push({ kind: 'changed', block: node, props, variant })
    if (previous.parentId !== parentId || previous.index !== index) changes.push({ kind: 'moved', block: node })
  }
  for (const [id, { node }] of old) if (!now.has(id)) changes.push({ kind: 'removed', block: node })
  return changes
}
