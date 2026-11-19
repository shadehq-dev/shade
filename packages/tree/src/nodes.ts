import * as z from 'zod'
import { embedProblem } from './embed.ts'
import { EventHandlers, PluginName, ROUTE_METHODS, RoutePath, type EventHandler, type RouteMethod } from './events.ts'
import { Expression } from './expression.ts'
import { ClassId, ComponentName, Name, NodeId } from './names.ts'
import { isVoid } from './html.ts'
import { EntryLink, ImageLiteral, SourceLiteral, Translated, valueOf, type JsonValue, type Value } from './values.ts'

/*
 * The node tree (decision 0014): a page, a layout part or a component's own tree is a list of nodes, each with an id
 * unique in its tree. Eight node types; the first seven match what a developer writes in code one to one:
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
 * | `embed`     | raw HTML, sanitised, behind its own permission   | `{@html …}`                       |
 *
 * The shapes are strict: a key that isn't listed here is refused, never carried along. Styles (B3) and interactions
 * (B5) are kept outside the tree, keyed by class id and node id, so the tree stays the structure only. Every node may
 * carry `locks` (editor plan C6), which validation checks the shape of and C6 enforces.
 *
 * Every node with children holds them in named lists (`ListName`): an element's `children`, an If's `then` and `else`,
 * an Each's `children` and `empty`, an island's `children`, a slot's `fallback`, and a component instance's slots as
 * `slot:<name>`. `childLists` lists them, so code that walks the tree never needs to know each type.
 */

/**
 * The tree format's version. Each change to the format raises it and comes with a migration (`migrations.ts`).
 * - 1: the first format, with expressions as `{ expr }` placeholders;
 * - 2: expressions are `@shadestack/expressions`' AST (decision 0014); elements inside client islands answer events with
 *   actions (`events`); a list state may say what its items are (`items`).
 */
export const SCHEMA_VERSION = 2

/** The most children one list holds. */
export const MAX_CHILDREN = 1000

/**
 * An attribute's literal: a string, number or boolean, text per language for translatable attributes, a media
 * library image for an image's `src`, or a page (an entry with an address) for a link's `href`.
 */
export type AttributeLiteral = string | number | boolean | ImageLiteral | EntryLink | Translated

/**
 * What an editor without the right to change them may not change on a node (editor plan rule 4 and C6). Stored with
 * the node so a lock moves, copies and versions with it. Only the shape is checked here (`validateTree` also checks
 * that each locked field exists on the node's type); who may set, lift or ignore a lock, and the check against the
 * stored version when a tree is saved, are `rights.ts`'s (C6, decision 0022).
 * - `structure`: the node stays where it is, with its child lists as they are: it can't be moved, removed or
 *   duplicated, and nothing is added to, moved in or removed from its lists (a locked section of a page);
 * - `properties`: its own fields, by the dotted names `diffTrees` reports changes with: `tag`, `attributes.href` (or
 *   `attributes` for all of them), `props.title`, `variant`, `value` (a text in every language), `condition`, `source`.
 *   A name covers what `diffTrees` reports under it (`value` covers `value.nl`);
 * - `styles`: its style classes (`classes`, and B3's styles keyed by its id).
 */
export interface NodeLocks {
  structure?: boolean | undefined
  properties?: string[] | undefined
  styles?: boolean | undefined
}

/**
 * An HTML element: an allow-listed `tag` (`html.ts`) with allow-listed `attributes`, style `classes` (B3's ids, in
 * order) and `children`. A void element (`img`, `br`, `input`) has no children. Inside a client island it may answer
 * `events` with actions (events.ts), never with an `on*` attribute.
 */
export interface ElementNode {
  id: NodeId
  type: 'element'
  tag: string
  attributes?: Record<string, Value<AttributeLiteral>> | undefined
  classes?: ClassId[] | undefined
  events?: EventHandler[] | undefined
  children?: TreeNode[] | undefined
  locks?: NodeLocks | undefined
}

/** Plain text, escaped when rendered: per language as a literal, or bound (an entry's title). */
export interface TextNode {
  id: NodeId
  type: 'text'
  value: Value<Translated>
  locks?: NodeLocks | undefined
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
  locks?: NodeLocks | undefined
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
  locks?: NodeLocks | undefined
}

/**
 * Repeats `children` for each item of what `source` gives, with the item in scope as `item` (and its position as
 * `index`, when named). `key` identifies an item among the others (`product.id`), so renderers and the editor keep
 * each item's nodes when the list changes. `empty` shows when there are no items.
 *
 * `source` is either a data source with its parameters, written in the tree (`{ kind: 'literal', value: { source:
 * 'collection:posts', parameters } }`: the renderer fetches its items on the server, decision 0005), or a binding
 * whose expression gives a list (`entry.products`) or a source (`props.feed`, a component's `source` property: its
 * items, fetched the same way). Either way an item is one of the source's or the list's items.
 */
export interface EachNode {
  id: NodeId
  type: 'each'
  source: Value<SourceLiteral>
  item: Name
  index?: Name | undefined
  key: Expression
  children: TreeNode[]
  empty?: TreeNode[] | undefined
  locks?: NodeLocks | undefined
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
  locks?: NodeLocks | undefined
}

/**
 * A piece of state a client island holds: its type and its first value; for a list, its items' type (default text).
 * A list of `searchResult` items holds `searchSite`'s results (events.ts), and starts empty. An `answer` holds what a
 * plugin's visitor route answered (`callRoute`'s `result`), typed by what the route declares it answers, and starts
 * as nothing; `route` names that route. Text, number and on/off state may be `kept` in the visitor's browser: it starts
 * from what the browser kept under its name, and every island on the site with a kept state of that name and type
 * shares it (a cart's id on every page). `kept: true` lasts (local storage); `kept: 'session'` lasts until the browser
 * closes (session storage), for what is personal, such as a typed address. Islands that share a name use the same kind. An `account` holds who is signed in (`name`, `email`), as the account action
 * reads it, and starts as nothing. A `socket` holds what `listenSocket` hears (`{ status, messages }`, events.ts), and starts as nothing.
 */
export interface StateDeclaration {
  type: 'text' | 'number' | 'boolean' | 'list' | 'answer' | 'account' | 'socket'
  items?: 'text' | 'number' | 'boolean' | 'searchResult' | undefined
  route?: RouteRef | undefined
  kept?: true | 'session' | undefined
  initial: Value<JsonValue>
}

/** A plugin's visitor route, as an `answer` state names it. */
export interface RouteRef {
  plugin: string
  method: RouteMethod
  route: string
}

/**
 * A part of the page that is not static:
 * - `server`: rendered on the server for each visitor, with their session (personal content, decision 0017); the rest
 *   of the page stays static, and a placeholder shows meanwhile. Only inside a server island may bindings read
 *   `visitor`;
 * - `client`: rendered with the page and hydrated in the browser, holding `state`, which only bindings inside it may
 *   read. It doesn't read `visitor`: what a client island holds reaches the browser as it is.
 * Islands don't nest. The elements inside a client island answer events with actions on its state (events.ts).
 */
export interface IslandNode {
  id: NodeId
  type: 'island'
  render: 'server' | 'client'
  state?: Record<Name, StateDeclaration> | undefined
  children: TreeNode[]
  locks?: NodeLocks | undefined
}

/**
 * Raw HTML (editor plan rule 1): what no element or component covers. Saving one needs a separate permission, the
 * stored string is refused when it holds a script, an event handler attribute or a script URL (`embed.ts`), and
 * every renderer sanitises it before it reaches the page (B4). It has no children and stands only where flow content
 * may, outside any link, button or form.
 */
export interface EmbedNode {
  id: NodeId
  type: 'embed'
  html: string
  locks?: NodeLocks | undefined
}

/** Any node. Narrow on `type`. */
export type TreeNode = ElementNode | TextNode | ComponentNode | IfNode | EachNode | SlotNode | IslandNode | EmbedNode
export type NodeType = TreeNode['type']
export const NODE_TYPES: readonly NodeType[] = ['element', 'text', 'component', 'if', 'each', 'slot', 'island', 'embed']

/** A tree as stored: its format's version and its top-level nodes in order. */
export interface NodeTree {
  version: typeof SCHEMA_VERSION
  nodes: TreeNode[]
}

/** A named list of children (see the top of this file). */
export type ListName = 'children' | 'then' | 'else' | 'empty' | 'fallback' | `slot:${string}`

// Schemas. `lazy` lets the node schema refer to itself; the limits keep one request from holding a huge tree.

const AttributeLiteral: z.ZodType<AttributeLiteral> = z.union([z.string().max(2000), z.number().finite(), z.boolean(), ImageLiteral, EntryLink, Translated])
/** Attribute names as written: lowercase letters, digits and dashes (`aria-label`). Which ones a tag takes: `html.ts`. */
const AttributeName = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/i, 'An attribute name such as href or aria-label')
const Classes = z.array(ClassId).max(32)
const NodeList: z.ZodType<TreeNode[]> = z.lazy(() => z.array(TreeNode).max(MAX_CHILDREN))
const Json: z.ZodType<JsonValue> = z.json() as z.ZodType<JsonValue>

/** The most fields one node locks. */
export const MAX_LOCKED_PROPERTIES = 64

export const NodeLocks: z.ZodType<NodeLocks> = z.strictObject({
  structure: z.boolean().optional(),
  properties: z.array(z.string().min(1).max(130).regex(/^[a-z][A-Za-z]*(\.[A-Za-z][\w-]*)?$/, 'A field such as tag, attributes.href or props.title'))
    .max(MAX_LOCKED_PROPERTIES)
    .refine(names => new Set(names).size === names.length, 'Each field is locked once')
    .optional(),
  styles: z.boolean().optional()
})

export const ElementNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('element'),
  tag: z.string().min(1).max(16).regex(/^[a-z][a-z0-9]*$/, 'A lowercase tag name such as section'),
  attributes: z.record(AttributeName, valueOf(AttributeLiteral)).optional(),
  classes: Classes.optional(),
  events: EventHandlers.optional(),
  children: NodeList.optional(),
  locks: NodeLocks.optional()
})

export const TextNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('text'),
  value: valueOf(Translated),
  locks: NodeLocks.optional()
})

export const ComponentNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('component'),
  component: ComponentName,
  variant: z.string().min(1).max(64).optional(),
  props: z.record(Name, valueOf(Json)).optional(),
  slots: z.record(Name, NodeList).optional(),
  classes: Classes.optional(),
  locks: NodeLocks.optional()
})

export const IfNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('if'),
  condition: valueOf(z.boolean()),
  then: NodeList,
  else: NodeList.optional(),
  locks: NodeLocks.optional()
})

export const EachNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('each'),
  source: valueOf(SourceLiteral),
  item: Name,
  index: Name.optional(),
  key: Expression,
  children: NodeList,
  empty: NodeList.optional(),
  locks: NodeLocks.optional()
})

export const SlotNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('slot'),
  name: Name,
  fallback: NodeList.optional(),
  locks: NodeLocks.optional()
})

const RouteRefSchema: z.ZodType<RouteRef> = z.strictObject({ plugin: PluginName, method: z.enum(ROUTE_METHODS), route: RoutePath })

const StateDeclaration: z.ZodType<StateDeclaration> = z.strictObject({
  type: z.enum(['text', 'number', 'boolean', 'list', 'answer', 'account', 'socket']),
  items: z.enum(['text', 'number', 'boolean', 'searchResult']).optional(),
  route: RouteRefSchema.optional(),
  kept: z.union([z.literal(true), z.literal('session')]).optional(),
  initial: valueOf(Json)
})
  .refine(state => state.items === undefined || state.type === 'list', { message: 'Only a list says what its items are', params: { key: 'tree.errors.itemsOnlyOnList' }, path: ['items'] })
  .refine(state => (state.route !== undefined) === (state.type === 'answer'), { message: 'A route\'s answer names its route, and only it does', params: { key: 'tree.errors.answerNamesRoute' }, path: ['route'] })
  .refine(state => !state.kept || state.type === 'text' || state.type === 'number' || state.type === 'boolean', { message: 'Only text, a number or on/off is kept in the browser', params: { key: 'tree.errors.keptTypes' }, path: ['kept'] })

export const IslandNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('island'),
  render: z.enum(['server', 'client']),
  state: z.record(Name, StateDeclaration).optional(),
  children: NodeList,
  locks: NodeLocks.optional()
})

export const EmbedNodeSchema = z.strictObject({
  id: NodeId,
  type: z.literal('embed'),
  html: z.string().min(1).superRefine((html, context) => {
    const problem = embedProblem(html)
    if (problem) context.addIssue({ code: 'custom', message: problem })
  }),
  locks: NodeLocks.optional()
})

/** The structure of any node (shape only: what `validateTree` checks beyond it is in validate.ts). */
export const TreeNode: z.ZodType<TreeNode> = z.lazy(() => z.discriminatedUnion('type', [
  ElementNodeSchema,
  TextNodeSchema,
  ComponentNodeSchema,
  IfNodeSchema,
  EachNodeSchema,
  SlotNodeSchema,
  IslandNodeSchema,
  EmbedNodeSchema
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
    case 'text':
    case 'embed': return []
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
    case 'component': {
      const name = list.slice(5)
      return list.startsWith('slot:') && node.slots && Object.hasOwn(node.slots, name) ? node.slots[name] ?? [] : []
    }
    case 'text':
    case 'embed': return []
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
    case 'text':
    case 'embed': return []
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
    case 'text':
    case 'embed': return node
  }
}
