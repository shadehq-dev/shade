import { isRecord } from '@shadestack/expressions'
import { diffTrees, type Parent } from './diff.ts'
import { childLists, type NodeTree, type NodeType, type TreeNode } from './nodes.ts'

/*
 * What each editor role may change in a tree (editor plan C6, decision 0022), checked against the stored version when a
 * tree is saved, so the admin, the API and MCP are held to the same rules. Who has which role is the tree's owner's (the
 * website plugin's actions); this file only knows the three roles:
 * - `design`: everything, locks included: a designer sets and lifts them, so locks never stop one;
 * - `build`: what a content editor may, and places, moves and removes component instances (every component of the
 *   library), fills their slots with instances and picks their variants; an instance it adds has literal properties
 *   and no locks;
 * - `content`: texts, media and properties: the literal values of a text, an element's attributes, an instance's
 *   properties and an embed's HTML (who may change that is the embed permission's). Bindings, tags, classes, logic and
 *   locks stay as they are.
 * Locks bind builders and content editors: `structure` keeps a node where it is with its lists as they are,
 * `properties` keeps the fields it names, and `styles` keeps its classes and its own styles (and, once built, its
 * interactions: decision 0015's open question, answered by C6).
 */

/** Who is editing: a designer, a builder or a content editor. */
export type EditorRole = 'design' | 'build' | 'content'

/** What a save's problem is, for an editor to say in its own words (`message` says it in English). */
export const RIGHTS_PROBLEMS = {
  add: 'Only a builder or a designer adds to a page',
  addElement: 'A builder adds components from the library, not elements',
  addLocked: 'This part of the page is locked: nothing can be added to it',
  remove: 'Only a builder or a designer removes parts of a page',
  removeElement: 'A builder removes components, not elements',
  removeLocked: 'This part of the page is locked: it stays where it is',
  move: 'Only a builder or a designer moves parts of a page',
  moveLocked: 'Only components that aren\'t locked move, and not out of or into a locked part',
  locks: 'Only a designer sets or lifts locks',
  fieldLocked: '{field} is locked',
  designOnly: 'Only a designer changes {field}',
  binding: 'Only a designer binds a value to data or changes a binding'
} as const

export type RightsProblemCode = keyof typeof RIGHTS_PROBLEMS

/** Why a save goes beyond its editor's role: the node (and field) it is about, what it is, in plain words. */
export interface RightsProblem {
  nodeId: string
  field?: string
  code: RightsProblemCode
  message: string
}

/** A problem with `code` about node `nodeId` (and `field`). */
function problem(code: RightsProblemCode, nodeId: string, field?: string): RightsProblem {
  const shown = field === 'classes' ? 'styles' : field ?? ''
  return { nodeId, ...(field ? { field } : {}), code, message: RIGHTS_PROBLEMS[code].replace('{field}', shown) }
}

/** The fields whose literal values a content editor (and a builder) may change, per node type. */
const CONTENT_FIELDS: Partial<Record<NodeType, readonly string[]>> = {
  element: ['attributes'],
  text: ['value'],
  component: ['props'],
  embed: ['html']
}

/** The fields only builders add to that: an instance's variant. */
const BUILD_FIELDS: Partial<Record<NodeType, readonly string[]>> = {
  component: ['variant']
}

/** A value a content editor may write or replace: none, a literal, or plain JSON (an embed's HTML). */
const isLiteral = (value: unknown) => value === undefined || !isRecord(value) || value.kind === 'literal'

/** The field a dotted name belongs to: `attributes` for `attributes.href`, `value` for `value.nl`. */
const baseOf = (field: string) => field.split('.')[0]!

/** Whether `node`'s locks keep `field` (`attributes` covers `attributes.href`, `value` covers `value.nl`). */
export function isFieldLocked(node: TreeNode, field: string): boolean {
  return (node.locks?.properties ?? []).some(name => field === name || field.startsWith(`${name}.`))
}

/** The value of a dotted field of a node: `attributes.href` is its href attribute's, `value.nl` the whole text's. */
function valueAt(node: TreeNode, field: string): unknown {
  const [base, key] = field.split('.') as [string, string | undefined]
  const own = (node as unknown as Record<string, unknown>)[base]
  if (base === 'value' || key === undefined) return own
  return isRecord(own) ? own[key] : undefined
}

/**
 * Whether `role` may change `field` of `node` (as stored), for the editor's settings: never a locked one, and for a
 * builder or content editor only a content field (or a builder's variant). Whether the new value is a literal is
 * `editProblems`'.
 */
export function mayChangeField(node: TreeNode, field: string, role: EditorRole): boolean {
  if (role === 'design') return true
  if (isFieldLocked(node, field)) return false
  const base = baseOf(field)
  if (CONTENT_FIELDS[node.type]?.includes(base)) return true
  return role === 'build' && !!BUILD_FIELDS[node.type]?.includes(base)
}

/** Whether `role` may add nodes to the list of `parent` (null: the top level), for the editor's insert menus. */
export function mayAddTo(parent: TreeNode | null, role: EditorRole): boolean {
  if (role === 'design') return true
  return role === 'build' && !parent?.locks?.structure
}

/** Whether `role` may move or remove `node` from the list of `parent` (null: the top level). */
export function mayMoveOrRemove(node: TreeNode, parent: TreeNode | null, role: EditorRole): boolean {
  if (role === 'design') return true
  return role === 'build' && node.type === 'component' && !node.locks?.structure && !parent?.locks?.structure
}

/** Every node of a tree by id, with its parent node (null at the top level). */
function parents(tree: NodeTree): Map<string, TreeNode | null> {
  const out = new Map<string, TreeNode | null>()
  const stack: [TreeNode, TreeNode | null][] = tree.nodes.map(node => [node, null])
  while (stack.length) {
    const [node, parent] = stack.pop()!
    out.set(node.id, parent)
    for (const [, children] of childLists(node)) for (const child of children) stack.push([child, node])
  }
  return out
}

/** Whether the node at `at` stands inside a node that is also in `ids` (a removed or added subtree's inner nodes). */
const insideOf = (at: Parent, ids: ReadonlySet<string>) => at.parentId !== null && ids.has(at.parentId)

/**
 * Why `after` changes more of `before` than `role` may (empty: it may be saved). A designer may change anything. For
 * a builder or a content editor, every node is compared with its stored version (`diffTrees`): see the top of this
 * file for what each may change and what the locks keep. The locks read are the stored version's, so lifting a lock
 * and changing what it kept in one save is refused too.
 */
export function editProblems(before: NodeTree, after: NodeTree, role: EditorRole): RightsProblem[] {
  if (role === 'design') return []
  const problems: RightsProblem[] = []
  const oldParents = parents(before)
  const changes = diffTrees(before, after)
  const added = new Set(changes.filter(change => change.kind === 'added').map(change => change.node.id))
  const removed = new Set(changes.filter(change => change.kind === 'removed').map(change => change.node.id))
  const stored = (id: string | null) => (id === null ? null : findIn(before, id))
  for (const change of changes) {
    const id = change.node.id
    if (change.kind === 'added') {
      if (role === 'content') problems.push(problem('add', id))
      else if (change.node.type !== 'component') problems.push(problem('addElement', id))
      else if (!insideOf(change.to, added) && !mayAddTo(stored(change.to.parentId), role)) problems.push(problem('addLocked', id))
      else problems.push(...addedProblems(change.node))
    } else if (change.kind === 'removed') {
      if (insideOf(change.from, removed) && !change.node.locks?.structure) continue
      if (!mayMoveOrRemove(change.node, oldParents.get(id) ?? null, role)) problems.push(problem(role === 'content' ? 'remove' : change.node.type !== 'component' ? 'removeElement' : 'removeLocked', id))
    } else if (change.kind === 'moved') {
      const into = change.to.parentId !== null && added.has(change.to.parentId) ? null : stored(change.to.parentId)
      if (!mayMoveOrRemove(stored(id) ?? change.node, oldParents.get(id) ?? null, role) || !mayAddTo(into, role)) {
        problems.push(problem(role === 'content' ? 'move' : 'moveLocked', id))
      }
    } else {
      // A node's locks are one thing to the editor: one problem for any of them.
      const fields = change.fields.filter(field => baseOf(field) !== 'locks')
      if (fields.length < change.fields.length) problems.push(problem('locks', id))
      for (const field of fields) {
        const code = fieldProblem(change.previous, change.node, field, role)
        if (code) problems.push(problem(code, id, field))
      }
    }
  }
  return problems
}

/**
 * Why a builder may not add the instance `node` as it is: it sets locks, or binds one of its properties. What fills
 * its slots is added too, and checked as its own change.
 */
function addedProblems(node: TreeNode): RightsProblem[] {
  const problems: RightsProblem[] = []
  if (node.locks !== undefined) problems.push(problem('locks', node.id))
  if (node.type === 'component') {
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (!isLiteral(value)) problems.push(problem('binding', node.id, `props.${name}`))
    }
  }
  return problems
}

/** Why a builder or content editor may not change `field` from `previous` to `node`, or null. */
function fieldProblem(previous: TreeNode, node: TreeNode, field: string, role: EditorRole): RightsProblemCode | null {
  if (isFieldLocked(previous, field)) return 'fieldLocked'
  if (!mayChangeField(previous, field, role)) return 'designOnly'
  if (!isLiteral(valueAt(previous, field)) || !isLiteral(valueAt(node, field))) return 'binding'
  return null
}

/** The node with `id` in a tree, or null. */
function findIn(tree: NodeTree, id: string): TreeNode | null {
  const stack = [...tree.nodes]
  while (stack.length) {
    const node = stack.pop()!
    if (node.id === id) return node
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return null
}
