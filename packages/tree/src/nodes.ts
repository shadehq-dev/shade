import * as z from 'zod'
import { Expression } from './expression'
import { ClassId, ComponentName, Name, NodeId } from './names'
import { isVoid } from './html'
import { Binding, Translated, valueOf, type JsonValue, type Value } from './values'

/*
 * The node tree (decision 0060): a page, a layout part or a component's own tree is a list of nodes, each with an id
 * unique in its tree. Seven node types, each matching what a developer writes in code one to one:
 *
 * | Node        | Is                                               | In code                           |
 * | ----------- | ------------------------------------------------ | --------------------------------- |
 * | `element`   | an allow-listed HTML tag with attributes         | `<section class="…">`             |
 * | `text`      | plain text, per language                         | `Welcome`                         |
 * | `component` | an instance of a component, its slots filled     | `<Card title="…"><p>…</p></Card>` |
 * | `if`        | a condition with a `then` and an `else` branch   | `{#if}…{:else}…{/if}`             |
 * | `each`      | a loop over a list, with an item name and a key  | `{#each items as product (id)}`   |
 * | `slot`      | where an instance's content goes (components)    | `<slot name="…">`                 |
 * | `island`    | a part rendered per visitor or in the browser    | `server:defer`, `client:load`     |
 *
 * The shapes are strict: a key that isn't listed here is refused, never carried along. Styles (B3) and interactions
 * (B5) are kept outside the tree, keyed by class id and node id, so the tree stays the structure only.
 *
 * Every node with children holds them in named lists (`ListName`): an element's `children`, an If's `then` and `else`,
 * an Each's `children` and `empty`, an island's `children`, a slot's `fallback`, and a component instance's slots as
 * `slot:<name>`. `childLists` lists them, so code that walks the tree never needs to know each type.
 */

/** The tree format's version. Each change to the format raises it and comes with a migration (`migrations.ts`). */
export const SCHEMA_VERSION = 1

/** The most children one list holds. */
export const MAX_CHILDREN = 1000

/** An attribute's literal: a string, number or boolean, or text per language for translatable attributes. */
export type AttributeLiteral = string | number | boolean | Translated

/**
 * An HTML element: an allow-listed `tag` (`html.ts`) with allow-listed `attributes`, style `classes` (B3's ids, in
 * order) and `children`. A void element (`img`, `br`, `input`) has no children.
 */
export interface ElementNode {
  id: NodeId
  type: 'element'
  tag: string
  attributes?: Record<string, Value<AttributeLiteral>> | undefined
  classes?: ClassId[] | undefined
  children?: TreeNode[] | undefined
}

/** Plain text, escaped when rendered: per language as a literal, or bound (an entry's title). */
export interface TextNode {
  id: NodeId
  type: 'text'
  value: Value<Translated>
}

/**
 * An instance of a component. `props` set its properties (literal or bound; the component's defaults fill the rest),
 * `slots` hold the nodes each of its slots shows, `variant` picks one of its variants.
 */
export interface ComponentNode {
  id: NodeId
  type: 'component'
  component: ComponentName
  variant?: string | undefined
  props?: Record<Name, Value<JsonValue>> | undefined
  slots?: Record<Name, TreeNode[]> | undefined
  classes?: ClassId[] | undefined
}

/**
 * Shows `then` when `condition` holds, else `else` (an else-if is an If in `else`). Content that fails a condition is
 * not rendered on the server; it is never hidden in the browser (editor plan rule 2).
 */
export interface IfNode {
  id: NodeId
  type: 'if'
  condition: Value<boolean>
  then: TreeNode[]
  else?: TreeNode[] | undefined
}

/**
 * Repeats `children` for each item of the list `source` gives, with the item in scope as `item` (and its position as
 * `index`, when named). `key` identifies an item among the others (`product.id`), so renderers and the editor keep
 * each item's nodes when the list changes. `empty` shows when the list is empty.
 */
export interface EachNode {
  id: NodeId
  type: 'each'
  source: Binding
  item: Name
  index?: Name | undefined
  key: Expression
  children: TreeNode[]
  empty?: TreeNode[] | undefined
}

/**
 * Where an instance's content for slot `name` goes, in a component's own tree only. `fallback` shows when an instance
 * leaves the slot empty.
 */
export interface SlotNode {
  id: NodeId
  type: 'slot'
  name: Name
  fallback?: TreeNode[] | undefined
}

/** A piece of state a client island holds: its type and its first value. */
export interface StateDeclaration {
  type: 'text' | 'number' | 'boolean' | 'list'
  initial: Value<JsonValue>
}

/**
 * A part of the page that is not static:
 * - `server`: rendered on the server for each visitor, with their session (personal content, decision 0014); the rest
 *   of the page stays static, and a placeholder shows meanwhile;
 * - `client`: rendered with the page and hydrated in the browser, holding `state` (and, with editor plan C4, actions).
 * Only inside an island may bindings read `visitor`, and only inside a client island `state`. Islands don't nest.
 */
export interface IslandNode {
  id: NodeId
  type: 'island'
  render: 'server' | 'client'
  state?: Record<Name, StateDeclaration> | undefined
  children: TreeNode[]
}

/** Any node. Narrow on `type`. */
export type TreeNode = ElementNode | TextNode | ComponentNode | IfNode | EachNode | SlotNode | IslandNode
export type NodeType = TreeNode['type']
export const NODE_TYPES: readonly NodeType[] = ['element', 'text', 'component', 'if', 'each', 'slot', 'island']

/** A tree as stored: its format's version and its top-level nodes in order. */
export interface NodeTree {
  version: typeof SCHEMA_VERSION
  nodes: TreeNode[]
}

/** A named list of children (see the top of this file). */
export type ListName = 'children' | 'then' | 'else' | 'empty' | 'fallback' | `slot:${string}`

// Schemas. `lazy` lets the node schema refer to itself; the limits keep one request from holding a huge tree.

const AttributeLiteral: z.ZodType<AttributeLiteral> = z.union([z.string().max(2000), z.number().finite(), z.boolean(), Translated])
/** Attribute names as written: lowercase letters, digits and dashes (`aria-label`). Which ones a tag takes: `html.ts`. */
const AttributeName = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/i, 'An attribute name such as href or aria-label')
const Classes = z.array(ClassId).max(32)
const NodeList: z.ZodType<TreeNode[]> = z.lazy(() => z.array(TreeNode).max(MAX_CHILDREN))
const Json: z.ZodType<JsonValue> = z.json() as z.ZodType<JsonValue>

export const ElementNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('element'),
  tag: z.string().min(1).max(16).regex(/^[a-z][a-z0-9]*$/, 'A lowercase tag name such as section'),
  attributes: z.record(AttributeName, valueOf(AttributeLiteral)).optional(),
  classes: Classes.optional(),
  children: NodeList.optional()
})

export const TextNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('text'),
  value: valueOf(Translated)
})

export const ComponentNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('component'),
  component: ComponentName,
  variant: z.string().min(1).max(64).optional(),
  props: z.record(Name, valueOf(Json)).optional(),
  slots: z.record(Name, NodeList).optional(),
  classes: Classes.optional()
})

export const IfNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('if'),
  condition: valueOf(z.boolean()),
  then: NodeList,
  else: NodeList.optional()
})

export const EachNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('each'),
  source: Binding,
  item: Name,
  index: Name.optional(),
  key: Expression,
  children: NodeList,
  empty: NodeList.optional()
})

export const SlotNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('slot'),
  name: Name,
  fallback: NodeList.optional()
})

const StateDeclaration: z.ZodType<StateDeclaration> = z.strictObject({
  type: z.enum(['text', 'number', 'boolean', 'list']),
  initial: valueOf(Json)
})

export const IslandNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('island'),
  render: z.enum(['server', 'client']),
  state: z.record(Name, StateDeclaration).optional(),
  children: NodeList
})

/** The structure of any node (shape only: what `validateTree` checks beyond it is in validate.ts). */
export const TreeNode: z.ZodType<TreeNode> = z.lazy(() => z.discriminatedUnion('type', [
  ElementNodeSchema,
  TextNodeSchema,
  ComponentNodeSchema,
  IfNodeSchema,
  EachNodeSchema,
  SlotNodeSchema,
  IslandNodeSchema
]))

/** The structure of a stored tree, at the current version. Older versions go through `migrateTree` first. */
export const NodeTree: z.ZodType<NodeTree> = z.strictObject({
  version: z.literal(SCHEMA_VERSION),
  nodes: NodeList
})

/** A tree with no nodes, at the current version. */
export const emptyTree = (): NodeTree => ({ version: SCHEMA_VERSION, nodes: [] })

/** The lists a node of this type can have children in; for a component, `slot:<name>` for any slot name. */
export function listNames(node: TreeNode): readonly ListName[] {
  switch (node.type) {
    case 'element': return isVoid(node.tag) ? [] : ['children']
    case 'if': return ['then', 'else']
    case 'each': return ['children', 'empty']
    case 'island': return ['children']
    case 'slot': return ['fallback']
    case 'component': return Object.keys(node.slots ?? {}).map(name => `slot:${name}` as const)
    case 'text': return []
  }
}

/** Whether `node` can hold children in `list` (any well-formed slot name on a component). */
export function hasList(node: TreeNode, list: ListName): boolean {
  if (node.type === 'component') return list.startsWith('slot:') && Name.safeParse(list.slice(5)).success
  return listNames(node).includes(list)
}

/** The nodes in one of `node`'s lists ([] when it has none there yet). */
export function childrenIn(node: TreeNode, list: ListName): TreeNode[] {
  switch (node.type) {
    case 'element': return list === 'children' ? node.children ?? [] : []
    case 'if': return list === 'then' ? node.then : list === 'else' ? node.else ?? [] : []
    case 'each': return list === 'children' ? node.children : list === 'empty' ? node.empty ?? [] : []
    case 'island': return list === 'children' ? node.children : []
    case 'slot': return list === 'fallback' ? node.fallback ?? [] : []
    case 'component': return list.startsWith('slot:') ? node.slots?.[list.slice(5)] ?? [] : []
    case 'text': return []
  }
}

/** Every list `node` has children in, with them: `[['then', [...]], ['else', [...]]]`. */
export function childLists(node: TreeNode): [ListName, TreeNode[]][] {
  switch (node.type) {
    case 'element': return node.children ? [['children', node.children]] : []
    case 'if': return node.else ? [['then', node.then], ['else', node.else]] : [['then', node.then]]
    case 'each': return node.empty ? [['children', node.children], ['empty', node.empty]] : [['children', node.children]]
    case 'island': return [['children', node.children]]
    case 'slot': return node.fallback ? [['fallback', node.fallback]] : []
    case 'component': return Object.entries(node.slots ?? {}).map(([name, nodes]) => [`slot:${name}` as const, nodes])
    case 'text': return []
  }
}

/** A copy of `node` with `list` replaced by `nodes`. The caller checks `hasList` first. */
export function withChildrenIn(node: TreeNode, list: ListName, nodes: TreeNode[]): TreeNode {
  switch (node.type) {
    case 'element': return { ...node, children: nodes }
    case 'if': return list === 'else' ? { ...node, else: nodes } : { ...node, then: nodes }
    case 'each': return list === 'empty' ? { ...node, empty: nodes } : { ...node, children: nodes }
    case 'island': return { ...node, children: nodes }
    case 'slot': return { ...node, fallback: nodes }
    case 'component': return { ...node, slots: { ...node.slots, [list.slice(5)]: nodes } }
    case 'text': return node
  }
}
