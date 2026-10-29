import { childLists, type ListName, type NodeTree, type TreeNode } from './nodes'

/** Where a node stands, for a change: its parent (null: the top level) and the list it is in. */
export interface Parent {
  parentId: string | null
  list: ListName
}

/**
 * One difference between two versions of a tree, by node id (reviews, version history and AI changes, decision 0012):
 * - `added`, `removed`: with the node (and its subtree) as it is in the version that has it;
 * - `moved`: to another parent or list, or reordered among the siblings it kept (adding or removing a node next to it
 *   doesn't move it);
 * - `changed`: its own fields, by `fields`: dotted names such as `tag`, `attributes.href`, `props.title`, and for text
 *   per language the language too (`value.nl`), so a translator's change reads as one language's.
 * A node can be both changed and moved.
 */
export type NodeChange
  = | { kind: 'added', node: TreeNode, to: Parent }
    | { kind: 'removed', node: TreeNode, from: Parent }
    | { kind: 'moved', node: TreeNode, from: Parent, to: Parent }
    | { kind: 'changed', node: TreeNode, previous: TreeNode, fields: string[] }

interface Placed extends Parent {
  node: TreeNode
  index: number
}

const parentKey = (placed: Parent) => `${placed.parentId ?? ''}\u0000${placed.list}`

/** Every node by id with where it stands, in tree order (iterative: a deep tree can't overflow the stack). */
function flatten(tree: NodeTree): Map<string, Placed> {
  const out = new Map<string, Placed>()
  const stack: Placed[] = tree.nodes.map((node, index) => ({ node, parentId: null, list: 'children' as ListName, index })).reverse()
  while (stack.length) {
    const placed = stack.pop()!
    out.set(placed.node.id, placed)
    const lists = childLists(placed.node)
    for (let at = lists.length - 1; at >= 0; at--) {
      const [list, children] = lists[at]!
      for (let index = children.length - 1; index >= 0; index--) stack.push({ node: children[index]!, parentId: placed.node.id, list, index })
    }
  }
  return out
}

/**
 * Each node's position among the siblings that share its list in both trees: adding or removing a node changes it for
 * none of the others, only a real reordering does.
 */
function stablePositions(tree: Map<string, Placed>, other: Map<string, Placed>): Map<string, number> {
  const byList = new Map<string, Placed[]>()
  for (const placed of tree.values()) {
    const there = other.get(placed.node.id)
    if (!there || parentKey(there) !== parentKey(placed)) continue
    const key = parentKey(placed)
    byList.set(key, [...(byList.get(key) ?? []), placed])
  }
  const out = new Map<string, number>()
  for (const siblings of byList.values()) siblings.sort((a, b) => a.index - b.index).forEach((placed, position) => out.set(placed.node.id, position))
  return out
}

/** A node's own fields, without its child lists (they are compared node by node). */
function ownFields(node: TreeNode): Record<string, unknown> {
  const { children: _children, then: _then, else: _else, empty: _empty, fallback: _fallback, slots: _slots, ...own } = node as TreeNode & Record<string, unknown>
  return own
}

/** Deep equality of JSON values, whatever the order of their keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]))
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]))
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Fields that are a record of values, compared key by key. */
const RECORDS = new Set(['attributes', 'props', 'state', 'locks'])

/**
 * What differs in a value: '' for the whole value, or the languages whose text differs when both are literal text per
 * language (`{ kind: 'literal', value: { nl, en } }`).
 */
function valueChanges(before: unknown, after: unknown): string[] {
  if (same(before, after)) return []
  const textOf = (value: unknown) => isRecord(value) && value.kind === 'literal' && isRecord(value.value) && Object.values(value.value).every(text => typeof text === 'string') ? value.value : null
  const old = textOf(before)
  const now = textOf(after)
  if (!old || !now) return ['']
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(code => old[code] !== now[code])
}

/** The dotted names of the own fields that differ between two versions of a node. */
export function changedFields(previous: TreeNode, node: TreeNode): string[] {
  const before = ownFields(previous)
  const after = ownFields(node)
  const fields: string[] = []
  const add = (base: string, parts: string[]) => parts.forEach(part => fields.push(part ? `${base}.${part}` : base))
  for (const field of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const old = before[field]
    const now = after[field]
    if (same(old, now)) continue
    if (RECORDS.has(field) && (isRecord(old) || old === undefined) && (isRecord(now) || now === undefined)) {
      const oldRecord = (old ?? {}) as Record<string, unknown>
      const newRecord = (now ?? {}) as Record<string, unknown>
      for (const key of [...new Set([...Object.keys(oldRecord), ...Object.keys(newRecord)])].sort()) add(`${field}.${key}`, valueChanges(oldRecord[key], newRecord[key]))
    } else if (field === 'value') {
      add(field, valueChanges(old, now))
    } else {
      fields.push(field)
    }
  }
  return fields
}

/**
 * What changed from `before` to `after`, node by node: in tree order of `after`, removed nodes last. Nodes are matched
 * by id, so a node that was removed and added again with a new id reads as removed and added.
 */
export function diffTrees(before: NodeTree, after: NodeTree): NodeChange[] {
  const old = flatten(before)
  const now = flatten(after)
  const oldPositions = stablePositions(old, now)
  const newPositions = stablePositions(now, old)
  const changes: NodeChange[] = []
  for (const [id, placed] of now) {
    const to = { parentId: placed.parentId, list: placed.list }
    const previous = old.get(id)
    if (!previous) {
      changes.push({ kind: 'added', node: placed.node, to })
      continue
    }
    const fields = previous.node.type === placed.node.type ? changedFields(previous.node, placed.node) : ['type']
    if (fields.length) changes.push({ kind: 'changed', node: placed.node, previous: previous.node, fields })
    if (parentKey(previous) !== parentKey(placed) || oldPositions.get(id) !== newPositions.get(id)) {
      changes.push({ kind: 'moved', node: placed.node, from: { parentId: previous.parentId, list: previous.list }, to })
    }
  }
  for (const [id, placed] of old) if (!now.has(id)) changes.push({ kind: 'removed', node: placed.node, from: { parentId: placed.parentId, list: placed.list } })
  return changes
}

/** What a change is about, as a person reads it: the node's kind, its tag or component, and some of its words. */
export interface ChangedNode {
  id: string
  type: TreeNode['type']
  /** An element's tag. */
  tag?: string
  /** A component instance's component. */
  component?: string
  /** The first words it shows, in the language asked for or the first one it has, at most 60 characters. */
  text?: string
}

/**
 * One change between two versions of a tree, as the history, reviews and AI changes list it (editor plan C8): a node
 * added or removed (its subtree with it: the nodes inside it aren't listed again), moved, or changed in `fields`
 * (`diffTrees`' dotted names: `attributes.href`, `value.nl`). Small enough to send with every version compared.
 */
export interface TreeChange {
  kind: NodeChange['kind']
  node: ChangedNode
  fields?: string[]
}

/** The most changes `summarizeChanges` lists; past it, `more` says how many it left out. */
export const MAX_SUMMARIZED_CHANGES = 200

/** The first words under `node`, in `locale` or the first language each text has. */
function wordsOf(node: TreeNode, locale: string | undefined): string | undefined {
  const stack: TreeNode[] = [node]
  const words: string[] = []
  while (stack.length && words.join(' ').length < 60) {
    const next = stack.shift()!
    if (next.type === 'text' && next.value.kind === 'literal') {
      const texts = next.value.value
      const text = (locale && texts[locale]) || Object.values(texts)[0]
      if (text) words.push(text.trim())
    }
    for (const [, children] of childLists(next)) stack.push(...children)
  }
  const text = words.filter(Boolean).join(' ')
  return text ? (text.length > 60 ? `${text.slice(0, 59)}…` : text) : undefined
}

function changedNode(node: TreeNode, locale: string | undefined): ChangedNode {
  const text = wordsOf(node, locale)
  return {
    id: node.id,
    type: node.type,
    ...(node.type === 'element' ? { tag: node.tag } : {}),
    ...(node.type === 'component' ? { component: node.component } : {}),
    ...(text ? { text } : {})
  }
}

/**
 * What changed from `before` to `after` (`diffTrees`), node by node, for a person: a removed or added subtree is one
 * change, of its top node. At most `MAX_SUMMARIZED_CHANGES`; `more` counts the rest.
 */
export function summarizeChanges(before: NodeTree, after: NodeTree, locale?: string): { changes: TreeChange[], more: number } {
  const all = diffTrees(before, after)
  const added = new Set(all.filter(change => change.kind === 'added').map(change => change.node.id))
  const removed = new Set(all.filter(change => change.kind === 'removed').map(change => change.node.id))
  const listed = all.filter((change) => {
    if (change.kind === 'added') return change.to.parentId === null || !added.has(change.to.parentId)
    if (change.kind === 'removed') return change.from.parentId === null || !removed.has(change.from.parentId)
    return true
  })
  const changes = listed.slice(0, MAX_SUMMARIZED_CHANGES).map((change): TreeChange => ({
    kind: change.kind,
    node: changedNode(change.node, locale),
    ...(change.kind === 'changed' ? { fields: change.fields } : {})
  }))
  return { changes, more: Math.max(0, listed.length - MAX_SUMMARIZED_CHANGES) }
}
