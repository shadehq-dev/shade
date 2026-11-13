import { tagSpec, type ContentModel } from './html.ts'
import type { ComponentName, Name } from './names.ts'
import { componentFacts, isInteractive, placeInside, TOP, type Place, type TreeRules } from './nesting.ts'
import { childLists, type NodeTree, type TreeNode } from './nodes.ts'

/*
 * What the tree needs to know of a component to check an instance of it: its properties, slots and variants, what it
 * renders as and holds (so the nesting rules see through it), and where each of its slots stands. The component
 * itself (a stored node tree with typed properties in the website plugin's library, or a code component registered
 * in a frontend's repository) is editor plan C5's and platform step 6's; they implement this interface for
 * `validateTree` and the tree operations through a `ComponentLookup`, computing its nesting part from a library
 * component's tree with `describeComponent` (a code component declares it).
 */

/**
 * A component property's type (editor plan, "Components"):
 * - `text`, `richtext`: translatable unless `translatable: false` (decision 0005);
 * - `number`, `toggle` (a boolean), `choice` (one of `choices`);
 * - `link` (a `LinkLiteral`), `image` (an `ImageLiteral`);
 * - `source`: a data source with its parameters (a `SourceLiteral`, decision 0014), which an Each in the component's
 *   tree loops over (`props.feed` as its source); `class`: a style class's id (B3). These two are literal only;
 * - `data`: plain JSON of a **registered node type** (decision 0014: core's blocks, a plugin's own node types), which
 *   that type checks itself (core's block registry, with the block's own schema) and renders with its own code. Literal
 *   only; the tree checks no more than that it is JSON.
 */
export const PROPERTY_TYPES = ['text', 'richtext', 'number', 'toggle', 'choice', 'link', 'image', 'source', 'class', 'data'] as const
export type PropertyType = typeof PROPERTY_TYPES[number]

export interface ComponentProperty {
  type: PropertyType
  /** For `choice`: the values it may take. */
  choices?: readonly string[]
  /** For `text` and `richtext`: whether the text differs per language. Default true. */
  translatable?: boolean
  /** Whether an instance must set it. Default false: the component's default applies. */
  required?: boolean
  /**
   * For `source`: the one data source it takes (`collection:posts`), so the component's tree reads its items' fields
   * (`post.title`) and an instance picks only that source's settings. Absent: any source, whose items have no fields
   * the checker knows.
   */
  source?: string
}

/**
 * One of a component's slots: which components it takes, and where it stands in the component's own tree, so the
 * nodes an instance puts in it are checked as if they stood there (in a link component's slot, no link and no
 * button). `describeComponent` computes the second part; every field is optional, and absent means nothing around
 * the slot restricts it.
 */
export interface ComponentSlot {
  /** The components an editor may put in this slot (Puck's allow list). Absent: any component, element or text. */
  allow?: readonly ComponentName[]
  /**
   * What the slot's content may be, as for an element: `flow` (default), `phrasing` (a slot inside a button or a
   * heading), `text` (inside an `option`), or `{ only }` (a slot directly in a `ul` takes only `li`).
   */
  content?: Exclude<ContentModel, 'transparent'>
  /** The nearest element around the slot in the component's tree (`ul`, `tr`), for content that must stand directly in a tag. */
  parentTag?: string
  /**
   * Tags that may not stand in the slot, each with the element around it that forbids it: `{ a: 'a' }` in a link,
   * `{ form: 'form' }` in a form, `{ label: 'label' }` in a label.
   */
  forbidden?: Readonly<Record<string, string>>
  /** The interactive element around the slot, which forbids interactive content in it, as messages show it: `<a>`, `<button>`. */
  noInteractive?: string
  /** The island around the slot, so no island goes in it. */
  island?: 'server' | 'client'
}

export interface ComponentInterface {
  props: Readonly<Record<Name, ComponentProperty>>
  slots: Readonly<Record<Name, ComponentSlot>>
  /** Its variants' names; an instance names one or none (the component's default). */
  variants?: readonly string[]
  /**
   * The tag the component renders as (its one top element), so the nesting rules see through it: a button component
   * (`button`) is interactive and phrasing, a list item (`li`) may stand in a list, a card (`article`) is flow.
   * Absent: a flow element that is not interactive, unless the fields below say otherwise.
   */
  root?: string
  /** Whether it may stand where only phrasing content may (everything at its top is). Absent: whether `root` is. */
  phrasing?: boolean
  /**
   * Whether it renders interactive content, as its root (a button, a link) or anywhere inside (a card holding a link or
   * a form field): then it can't stand in a link, a button or a summary. Absent: whether `root` is interactive.
   */
  interactive?: boolean
  /** Every tag it renders, so an ancestor's rules see them: a component holding a form can't stand in a form. */
  tags?: readonly string[]
  /** Whether it holds an island (in its own tree or a component's it uses): then it can't stand in an island. Absent: no. */
  islands?: boolean
  /**
   * Whether it holds an embed (in its own tree or a component's it uses): an embed may hold a form, so then it can't
   * stand in a form. Absent: no.
   */
  embeds?: boolean
  /**
   * The components it holds instances of, in its own tree or a component's it uses, so a component can't hold itself
   * through another (`validateComponent`). Absent: none.
   */
  uses?: readonly string[]
}

/** Finds a component by name, or undefined when there is none (an issue for `validateTree`). */
export type ComponentLookup = (name: ComponentName) => ComponentInterface | undefined

/** The part of a `ComponentInterface` that `describeComponent` computes from a component's tree. */
export type ComponentShape = Required<Pick<ComponentInterface, 'phrasing' | 'interactive' | 'tags' | 'islands' | 'embeds' | 'uses'>> & {
  root?: string
  slots: Record<Name, ComponentSlot>
}

/** A slot's description from the place it stands at. */
function slotAt(place: Place): ComponentSlot {
  return {
    ...(place.allow ? { allow: place.allow } : {}),
    ...(place.content !== 'flow' ? { content: place.content } : {}),
    ...(place.parentTag ? { parentTag: place.parentTag } : {}),
    ...(place.forbidden.size ? { forbidden: Object.fromEntries(place.forbidden) } : {}),
    ...(place.noInteractive ? { noInteractive: place.noInteractive } : {}),
    ...(place.island ? { island: place.island } : {})
  }
}

/**
 * What a component's own tree renders as and holds, and where each of its slots stands: the nesting part of its
 * `ComponentInterface`, for C5 to store with the component (its properties, slot allow lists and variants are the
 * component's own). `rules.components` finds the components its tree uses, so it sees through them too. Iterative.
 *
 * - `root`: the tag of its top element, when everything at its top (through If and Each) is an element of one tag,
 *   and no island stands there (an island renders a wrapper element of its own); `phrasing`: whether everything at its top may stand in phrasing content (a slot there counts, its
 *   content being checked where the instance stands);
 * - `interactive`: whether anything in it is interactive content (an embed counts: it may hold anything);
 * - `tags`: every allowed tag in it, and those its components render;
 * - `islands`, `embeds`: whether it holds an island or an embed, itself or in a component it uses;
 * - `uses`: the components it holds instances of, and those they use;
 * - `slots`: for each Slot node, the place it stands at (the first, when a name is placed twice).
 */
export function describeComponent(tree: NodeTree | readonly TreeNode[], rules: TreeRules = {}): ComponentShape {
  const nodes = 'nodes' in tree ? tree.nodes : tree
  const inComponent: TreeRules = { ...rules, kind: 'component' }
  const tags = new Set<string>()
  const uses = new Set<string>()
  const slots: Record<Name, ComponentSlot> = {}
  let interactive = false
  let islands = false
  let embeds = false

  const stack: { node: TreeNode, place: Place }[] = nodes.toReversed().map(node => ({ node, place: TOP }))
  while (stack.length) {
    const { node, place } = stack.pop()!
    switch (node.type) {
      case 'element':
        if (tagSpec(node.tag)) tags.add(node.tag)
        if (isInteractive(node)) interactive = true
        break
      case 'component': {
        const facts = componentFacts(node, inComponent)
        for (const tag of facts.tags) tags.add(tag)
        uses.add(node.component)
        for (const used of facts.found?.uses ?? []) uses.add(used)
        if (facts.interactive) interactive = true
        if (facts.islands) islands = true
        if (facts.embeds) embeds = true
        break
      }
      case 'embed':
        interactive = true
        embeds = true
        break
      case 'island':
        islands = true
        break
      case 'slot':
        if (!Object.hasOwn(slots, node.name)) slots[node.name] = slotAt(place)
        break
      default:
    }
    const lists = childLists(node)
    for (let index = lists.length - 1; index >= 0; index--) {
      const [list, children] = lists[index]!
      const inner = placeInside(place, node, list, inComponent)
      for (let child = children.length - 1; child >= 0; child--) stack.push({ node: children[child]!, place: inner })
    }
  }

  // What stands at the top, through If and Each (they render no element of their own around it) and islands (which
  // do: with one at the top, the component has no one root tag, but its content still decides whether it is phrasing).
  const top: TreeNode[] = []
  const open = nodes.toReversed()
  let islandAtTop = false
  while (open.length) {
    const node = open.pop()!
    if (node.type === 'island') islandAtTop = true
    if (node.type === 'if' || node.type === 'each' || node.type === 'island') {
      for (const [, children] of childLists(node).toReversed()) open.push(...children.toReversed())
    } else {
      top.push(node)
    }
  }
  const topTags = top.map((node) => {
    if (node.type === 'element') return tagSpec(node.tag) ? node.tag : null
    if (node.type === 'component') return componentFacts(node, inComponent).tag ?? null
    return null
  })
  const root = !islandAtTop && topTags.length && topTags.every(tag => tag !== null && tag === topTags[0]) ? topTags[0]! : undefined
  const phrasing = top.every((node) => {
    switch (node.type) {
      case 'element': return tagSpec(node.tag)?.phrasing ?? false
      case 'component': return componentFacts(node, inComponent).phrasing
      case 'embed': return false
      default: return true
    }
  })

  return { ...(root ? { root } : {}), phrasing, interactive, tags: [...tags].sort(), islands, embeds, uses: [...uses].sort(), slots }
}
