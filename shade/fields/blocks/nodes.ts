import { migrateTree, SCHEMA_VERSION, type ComponentNode, type JsonValue, type NodeTree, type TreeNode, type Value } from '@shadestack/tree'
import type { BlockNode, BlockTree } from './tree'

/*
 * The blocks field stores node trees (decision 0058, platform plan step 6): `@shadestack/tree`'s `{ version, nodes }`.
 * Until the website editor rebuilds SHADE's site (editor plan C9), the old blocks keep working unchanged: each block is
 * a **component node** naming its registered node type (the block type), with its props as literal values and its
 * child blocks in the slot `children`:
 *
 *   { id, type, variant?, props, children? }                                  (a block, before)
 *   { id, type: 'component', component: type, variant?, props: { name: { kind: 'literal', value } },
 *     slots?: { children: [...] } }                                           (the same block as a node)
 *
 * Nothing else changes: ids, types, variants and prop values are kept exactly, a block without `children` has no
 * slots and one with `children` (even empty) has the slot. So the two forms convert into each other without loss:
 * `toBlockTree(toNodeTree(blocks))` is `blocks`, which the database migration checks for every stored value.
 *
 * The **block view** (`toBlockTree`) is what the old block consumers read until C9: the public API (the site and the
 * framework packages render it as before), the old editors, translations by block id and references. It holds only
 * what a block can be: a node that isn't a component, a property that isn't a literal, and any slot but `children` are
 * left out of it (the blocks field refuses them on save, `blockProfileIssues`, so only a tree stored past validation
 * can hold them).
 *
 * Browser-safe, and iterative: a stored value is converted without recursion, however deep.
 */

/** The slot a block's child blocks stand in. */
export const BLOCK_SLOT = 'children'

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** A block's props as literal values. `Object.fromEntries` writes own keys only, so no key reaches a prototype. */
const literalProps = (props: Record<string, unknown> | undefined): Record<string, Value<JsonValue>> =>
  Object.fromEntries(Object.entries(props ?? {}).map(([name, value]) => [name, { kind: 'literal' as const, value: value as JsonValue }]))

/** A node's literal properties as a block's props; bound ones are left out (a block has none). */
const blockProps = (props: Record<string, Value<JsonValue>> | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(props ?? {}).flatMap(([name, value]) => isRecord(value) && value.kind === 'literal' ? [[name, value.value]] : []))

/** One block as a node, without its children (`toNodes` adds them). */
function nodeShell(block: BlockNode): ComponentNode {
  return {
    id: block.id,
    type: 'component',
    component: block.type,
    ...(block.variant !== undefined ? { variant: block.variant } : {}),
    props: literalProps(block.props)
  }
}

/** Blocks as nodes, children included. */
export function toNodes(blocks: readonly BlockNode[]): TreeNode[] {
  const out: TreeNode[] = []
  const stack: { blocks: readonly BlockNode[], into: TreeNode[] }[] = [{ blocks, into: out }]
  while (stack.length) {
    const { blocks: list, into } = stack.pop()!
    for (const block of list) {
      const node = nodeShell(block)
      if (Array.isArray(block.children)) {
        const children: TreeNode[] = []
        node.slots = { [BLOCK_SLOT]: children }
        stack.push({ blocks: block.children, into: children })
      }
      into.push(node)
    }
  }
  return out
}

/** One block (with its children) as a node. */
export const blockToNode = (block: BlockNode): ComponentNode => toNodes([block])[0] as ComponentNode

/** A block tree (the stored value before decision 0058) as the node tree the blocks field stores. */
export function toNodeTree(blocks: readonly BlockNode[]): NodeTree {
  return { version: SCHEMA_VERSION, nodes: toNodes(blocks) }
}

/** Nodes as blocks, children included: what is not a block is left out (see the top of this file). */
export function toBlocks(nodes: readonly TreeNode[]): BlockNode[] {
  const out: BlockNode[] = []
  const stack: { nodes: readonly TreeNode[], into: BlockNode[] }[] = [{ nodes, into: out }]
  while (stack.length) {
    const { nodes: list, into } = stack.pop()!
    for (const node of list) {
      if (!isRecord(node) || node.type !== 'component') continue
      const block: BlockNode = {
        id: node.id,
        type: node.component,
        ...(node.variant !== undefined ? { variant: node.variant } : {}),
        props: blockProps(node.props)
      }
      const slots = isRecord(node.slots) ? node.slots : undefined
      if (slots && Object.hasOwn(slots, BLOCK_SLOT) && Array.isArray(slots[BLOCK_SLOT])) {
        const children: BlockNode[] = []
        block.children = children
        stack.push({ nodes: slots[BLOCK_SLOT]!, into: children })
      }
      into.push(block)
    }
  }
  return out
}

/** One node as a block, or null when it isn't one. */
export const nodeToBlock = (node: TreeNode): BlockNode | null => toBlocks([node])[0] ?? null

/** The block view of a node tree: what the old block consumers read until editor plan C9. */
export function toBlockTree(tree: NodeTree): BlockTree {
  return toBlocks(tree.nodes)
}

/** Whether a value is a stored node tree (`{ version, nodes }`), as opposed to an old block tree (a list). */
export function isNodeTree(value: unknown): value is NodeTree {
  return isRecord(value) && typeof value.version === 'number' && Array.isArray(value.nodes)
}

/** A tree with no nodes: a blocks field's empty value. */
export const emptyNodeTree = (): NodeTree => ({ version: SCHEMA_VERSION, nodes: [] })

/**
 * A blocks field's value as a node tree, whatever form it has: a node tree (an older schema version migrated), an old
 * block tree (a list, from a table no migration converted, such as a plugin's, or from a caller still sending the old
 * form: converted), or nothing (empty). Never checks the content: `validateBlocksValue` does that on save.
 */
export function asNodeTree(value: unknown): NodeTree {
  if (Array.isArray(value)) return toNodeTree(value as BlockTree)
  if (!isNodeTree(value)) return emptyNodeTree()
  if ((value as { version: number }).version === SCHEMA_VERSION) return value
  // An older version (none is stored yet: the blocks field starts at version 2) is migrated; one that can't be stays
  // as it is, and the gate refuses it on the next save.
  const migrated = migrateTree(value)
  return (migrated.ok ? migrated.tree : value) as NodeTree
}

/** A blocks field's value in the block view, whatever form it has (see `asNodeTree`). */
export function blockView(value: unknown): BlockTree {
  if (Array.isArray(value)) return value as BlockTree
  return isNodeTree(value) ? toBlockTree(asNodeTree(value)) : []
}

/**
 * A node tree issue's path in the block view, so the old editors find the field it is about:
 * `nodes.2.slots.children.0.props.title.value` → `2.children.0.props.title`. A path that leaves the block view (a slot
 * other than `children`) is kept as it is from there.
 */
export function blockPath(path: string): string {
  const parts = path.split('.').filter(Boolean)
  const out: string[] = []
  let at = parts[0] === 'nodes' ? 1 : 0
  while (at < parts.length) {
    const part = parts[at]!
    if (part === 'slots' && parts[at + 1] === BLOCK_SLOT) {
      out.push('children')
      at += 2
    } else if (part === 'props' && parts[at + 1] !== undefined) {
      out.push('props', parts[at + 1]!)
      // `props.title.value` (a literal's value) and `props.title.value.0` are the prop itself and inside it.
      at += parts[at + 2] === 'value' ? 3 : 2
    } else if (part === 'component') {
      out.push('type')
      at++
    } else {
      out.push(part)
      at++
    }
  }
  return out.join('.')
}
