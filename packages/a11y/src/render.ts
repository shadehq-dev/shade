import { attributeSpec, isAllowedTag, isEventAttribute, isWidgetName, WIDGETS, type Expression, type JsonValue, type NodeTree, type TreeNode, type Value, type WidgetName } from '@shadestack/tree'
import { DEFAULT_LIMITS, MAX_RENDERED_DEPTH, type ComponentEntry, type InstanceStep, type NodeLocation } from './model.ts'
import { quote, type Reporter } from './report.ts'

/*
 * The page as it renders, for the rules to read (decision 0016). The checker reaches where Webflow's audit stops:
 * - **inside components**: an instance is replaced by its component's tree, with the instance's slot content where
 *   the component's slots stand (or their fallback), its properties resolved where a binding reads `props.<name>`,
 *   and its classes on the component's top elements;
 * - **through every branch**: an If keeps both its branches and an Each its items and its `empty` branch, each with
 *   the choice that leads to it (`Choice`), so a rule can check every branch and tell content that may render
 *   together from content that can't (`exclusive`), and content that repeats with a list's items (`repeated`).
 *   An If whose condition is known (a literal, or a property the instance sets) keeps only the branch it shows.
 *
 * Every rendered node keeps where it comes from (`NodeLocation`): the tree that holds it (the page's, a layout
 * part's, or a component's, by its tree id), and the instances on the way. Slot content stays the outer tree's: a
 * page's text in a card's slot is the page's node, though it renders inside the card.
 *
 * The expansion is iterative and bounded: at most `maxRenderedNodes` rendered nodes, `WORK_PER_NODE` times as many
 * steps (every node read is one, also those that render nothing of their own: an instance, a slot, an If whose
 * condition is known), `maxComponentDepth` nested instances and `MAX_RENDERED_DEPTH` levels. Past a limit the page is
 * refused (`too-large`), never checked in part, so a component that uses itself or a library built to multiply (ten
 * instances of a component holding ten instances of another…, down to one that renders nothing) can't make the check
 * slow or let it pass. Within the limits the rules may recurse.
 *
 * Inside an instance, a property it doesn't set and the component has no default for is known to be unset (it
 * renders nothing), not unknown: a button that shows `props.label` is empty where the label is left out. An
 * attribute that comes to nothing (null, or an unset property) is left out, as renderers leave it out (B4's contract,
 * pinned by `@shadestack/render/renderer-contract.json`): an `alt` bound to an unset property is no alt at all.
 */

/** The choice that leads into one branch: an If's `then` or `else`, an Each's `items` (which repeat) or `empty`. */
export interface Choice {
  /** The branching node's occurrence on the rendered page (a component used twice has two). */
  key: number
  branch: 'then' | 'else' | 'items' | 'empty'
  repeats: boolean
}

/** A value as far as it is known when the page is checked: a literal, or a binding the checker resolved. */
export type Known = { known: true, value: unknown } | { known: false }

interface RenderedBase {
  ref: NodeLocation
  /** The choices that lead to it, outermost first. */
  choices: readonly Choice[]
  /** The nearest element around it (If, Each and slots render none of their own). */
  parent: RenderedElement | null
  /** Its place in document order. */
  order: number
}

export interface RenderedElement extends RenderedBase {
  kind: 'element'
  tag: string
  /**
   * `island`: the wrapper an island renders; `main`: the layout's `<main>` around the page; `widget`: one of SHADE's
   * accessible widgets (`shade:navigation`…), whose markup and ARIA are SHADE's. Not the editor's nodes.
   */
  synthetic?: 'island' | 'main' | 'widget' | undefined
  attributes: ReadonlyMap<string, Known>
  /** Its style classes, with an instance's on a component's top elements. */
  classes: readonly string[]
  /** Its local styles' keys (decision 0015): its own `[tree id, node id]`, with an instance's on a component's top elements. */
  local: readonly (readonly [string, string])[]
  /** The events it answers (decision 0014: `click`, `keydown`…), inside a client island. */
  events: readonly string[]
  children: RenderedNode[]
}

export interface RenderedText extends RenderedBase {
  kind: 'text'
  value: Known
}

export interface RenderedIf extends RenderedBase {
  kind: 'if'
  key: number
  then: RenderedNode[]
  else: RenderedNode[]
}

export interface RenderedEach extends RenderedBase {
  kind: 'each'
  key: number
  items: RenderedNode[]
  empty: RenderedNode[]
}

/**
 * Content the checker can't see into: an embed, a code component (registered in a frontend's repository), or a labelled
 * icon (`shade:icon` with a `label`: an image with that name).
 */
export interface RenderedOpaque extends RenderedBase {
  kind: 'opaque'
  what: 'embed' | 'code-component' | 'icon'
}

export type RenderedNode = RenderedElement | RenderedText | RenderedIf | RenderedEach | RenderedOpaque

export interface RenderedPage {
  nodes: RenderedNode[]
  /** Every element, in document order. */
  elements: RenderedElement[]
  /** Every text, in document order. */
  texts: RenderedText[]
  /** The elements with each literal id. */
  ids: ReadonlyMap<string, RenderedElement[]>
}

/**
 * A library component as the expansion reads it: its tree already read and checked, null when it couldn't be, or
 * undefined for a code component (one the library marks `code: true`).
 */
export type LoadedComponent = Omit<ComponentEntry, 'tree' | 'code'> & { tree?: NodeTree | null | undefined }

/** What the expansion needs: the parts in order, and a way to read a component's checked tree. */
export interface RenderInput {
  parts: readonly { id: string, tree: NodeTree, main?: boolean }[]
  /** The component by name, its tree already checked; undefined when there is none. */
  component: (name: string) => LoadedComponent | undefined
  maxRenderedNodes?: number
  maxComponentDepth?: number
}

/** What a binding inside a component reads: the instance's properties, each with the scope it was written in. */
interface Scope {
  owner: { treeId: string, component?: string, instances: readonly InstanceStep[] }
  props: ReadonlyMap<string, { value: Value<JsonValue>, scope: Scope }> | null
  defaults: Readonly<Record<string, JsonValue>>
  slots: ReadonlyMap<string, { nodes: readonly TreeNode[], scope: Scope }> | null
  /** The components around, innermost last, to refuse a component that contains itself. */
  chain: readonly string[]
}

/** An instance's classes and local styles, for the top elements of its component's tree. */
interface RootStyle {
  classes: readonly string[]
  local: readonly (readonly [string, string])[]
}

interface Task {
  node: TreeNode
  scope: Scope
  out: RenderedNode[]
  parent: RenderedElement | null
  choices: readonly Choice[]
  root: RootStyle | null
  depth: number
}

/** The most bindings followed through properties (`props.a` set to `props.b` set to …). */
const MAX_HOPS = 32

/**
 * What a binding comes to when it can be known: a literal expression, or `props.<name>` set by the instance (or by an
 * instance around it, through any number of components). Inside an instance, a property it doesn't set and that has
 * no default is known to be unset (`undefined`: it renders nothing). Any other binding (an entry's field, a longer
 * path such as `props.link.href`) is unknown.
 */
export function resolveBinding(expression: Expression, scope: Scope | null): Known {
  let current: Expression = expression
  let at = scope
  // The properties read on the way out, innermost first. Where one is unset, its component's default applies; with
  // none the value is undefined, and on the way back in the next component with a default for the property it was
  // given uses that default (a component takes its default for an undefined value).
  const read: { name: string, defaults: Readonly<Record<string, JsonValue>> }[] = []
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    if (current.type === 'literal') return { known: true, value: current.value }
    if (current.type !== 'path' || current.root !== 'props' || current.keys.length !== 1 || !at?.props) return { known: false }
    const name = current.keys[0]!
    read.push({ name, defaults: at.defaults })
    const set = at.props.get(name)
    if (!set) {
      const fallback = read.findLast(entry => Object.hasOwn(entry.defaults, entry.name))
      return { known: true, value: fallback ? fallback.defaults[fallback.name] : undefined }
    }
    if (set.value.kind === 'literal') return { known: true, value: set.value.value }
    current = set.value.expression
    at = set.scope
  }
  return { known: false }
}

const resolve = (value: Value<unknown>, scope: Scope): Known => value.kind === 'literal' ? { known: true, value: value.value } : resolveBinding(value.expression, scope)

class TooLarge extends Error {}

/**
 * The steps the expansion may take per rendered node it allows. Every node it reads is a step, so content that renders
 * nothing of its own (an instance, a slot, a known If) still costs, and a library built to multiply is refused.
 */
export const WORK_PER_NODE = 4

/** Whether a resolved attribute comes to nothing, so the renderer leaves it out. */
const nothing = (value: Known): boolean => value.known && (value.value === null || value.value === undefined)

/**
 * Expands the parts into the rendered page. Problems that stop part of the expansion (a missing component, one that
 * contains itself, an embed it can't see into) go to `reporter`; past a limit it reports `too-large` and gives null.
 */
export function renderPage(input: RenderInput, reporter: Reporter): RenderedPage | null {
  const maxNodes = input.maxRenderedNodes ?? DEFAULT_LIMITS.maxRenderedNodes
  const maxComponents = input.maxComponentDepth ?? DEFAULT_LIMITS.maxComponentDepth
  const elements: RenderedElement[] = []
  const texts: RenderedText[] = []
  const ids = new Map<string, RenderedElement[]>()
  const nodes: RenderedNode[] = []
  let order = 0
  let keys = 0
  let steps = 0
  const maxSteps = maxNodes * WORK_PER_NODE

  const count = () => {
    if (order >= maxNodes) throw new TooLarge(`The rendered page has more than ${maxNodes} nodes, components and every branch counted: split it, or use fewer nested components`)
    return order++
  }

  const location = (scope: Scope, nodeId: string): NodeLocation => ({
    treeId: scope.owner.treeId,
    nodeId,
    ...(scope.owner.component ? { component: scope.owner.component } : {}),
    instances: scope.owner.instances
  })

  const stack: Task[] = []
  const push = (list: readonly TreeNode[], task: Omit<Task, 'node'>) => {
    for (let index = list.length - 1; index >= 0; index--) stack.push({ ...task, node: list[index]! })
  }

  try {
    // Parts in order: the layout's before, the page (in the layout's <main> when it wraps it), the layout's after.
    for (let part = input.parts.length - 1; part >= 0; part--) {
      const { id, tree, main } = input.parts[part]!
      const scope: Scope = { owner: { treeId: id, instances: [] }, props: null, defaults: {}, slots: null, chain: [] }
      if (main) {
        stack.push({ node: { id: '', type: 'element', tag: 'main', children: [...tree.nodes] }, scope, out: nodes, parent: null, choices: [], root: null, depth: 0 })
      } else {
        push(tree.nodes, { scope, out: nodes, parent: null, choices: [], root: null, depth: 0 })
      }
    }

    while (stack.length) {
      const task = stack.pop()!
      const { node, scope, out, parent, choices, root, depth } = task
      if (++steps > maxSteps) throw new TooLarge(`The page takes more than ${maxSteps} steps to expand, every component, slot and branch counted: split it, or use fewer nested components`)
      if (depth > MAX_RENDERED_DEPTH) throw new TooLarge(`The rendered page is nested more than ${MAX_RENDERED_DEPTH} levels deep, components counted`)
      const ref = location(scope, node.id)
      switch (node.type) {
        case 'element': {
          // The tree's allow-lists again: a tree that never passed validateTree is refused, not read as harmless.
          const refused = !isAllowedTag(node.tag)
            ? `<${node.tag}> is not an allowed tag`
            : Object.keys(node.attributes ?? {}).find(name => isEventAttribute(name) || !attributeSpec(node.tag, name))
          if (refused) {
            reporter.add('input', { ref, order }, `This tree was not validated: ${refused.startsWith('<') ? refused : `<${node.tag}> does not take the attribute ${refused}`}`)
            break
          }
          const attributes = new Map<string, Known>()
          for (const [name, value] of Object.entries(node.attributes ?? {})) {
            const resolved = resolve(value, scope)
            if (!nothing(resolved)) attributes.set(name, resolved)
          }
          const element: RenderedElement = {
            kind: 'element',
            tag: node.tag,
            ...(node.id === '' ? { synthetic: 'main' as const } : {}),
            attributes,
            classes: [...node.classes ?? [], ...root?.classes ?? []],
            local: [...node.id === '' ? [] : [[scope.owner.treeId, node.id] as const], ...root?.local ?? []],
            events: (node.events ?? []).map(handler => handler.on),
            children: [],
            ref,
            choices,
            parent,
            order: count()
          }
          out.push(element)
          elements.push(element)
          const id = attributes.get('id')
          if (id?.known && typeof id.value === 'string') {
            const list = ids.get(id.value) ?? []
            list.push(element)
            ids.set(id.value, list)
          }
          push(node.children ?? [], { scope, out: element.children, parent: element, choices, root: null, depth: depth + 1 })
          break
        }
        case 'text': {
          const text: RenderedText = { kind: 'text', value: resolve(node.value, scope), ref, choices, parent, order: count() }
          out.push(text)
          texts.push(text)
          break
        }
        case 'if': {
          const condition = resolve(node.condition, scope)
          if (condition.known && typeof condition.value === 'boolean') {
            // Known: only the branch it shows renders, with no choice.
            push(condition.value ? node.then : node.else ?? [], { scope, out, parent, choices, root, depth: depth + 1 })
            break
          }
          const key = keys++
          const branch: RenderedIf = { kind: 'if', key, then: [], else: [], ref, choices, parent, order: count() }
          out.push(branch)
          push(node.else ?? [], { scope, out: branch.else, parent, choices: [...choices, { key, branch: 'else', repeats: false }], root, depth: depth + 1 })
          push(node.then, { scope, out: branch.then, parent, choices: [...choices, { key, branch: 'then', repeats: false }], root, depth: depth + 1 })
          break
        }
        case 'each': {
          const key = keys++
          const loop: RenderedEach = { kind: 'each', key, items: [], empty: [], ref, choices, parent, order: count() }
          out.push(loop)
          push(node.empty ?? [], { scope, out: loop.empty, parent, choices: [...choices, { key, branch: 'empty', repeats: false }], root, depth: depth + 1 })
          push(node.children, { scope, out: loop.items, parent, choices: [...choices, { key, branch: 'items', repeats: true }], root, depth: depth + 1 })
          break
        }
        case 'island': {
          const wrapper: RenderedElement = {
            kind: 'element',
            tag: 'div',
            synthetic: 'island',
            attributes: new Map(),
            classes: [],
            local: [],
            events: [],
            children: [],
            ref,
            choices,
            parent,
            order: count()
          }
          out.push(wrapper)
          elements.push(wrapper)
          push(node.children, { scope, out: wrapper.children, parent: wrapper, choices, root, depth: depth + 1 })
          break
        }
        case 'slot': {
          const filled = scope.slots?.get(node.name)
          if (filled && filled.nodes.length) push(filled.nodes, { scope: filled.scope, out, parent, choices, root: null, depth: depth + 1 })
          else push(node.fallback ?? [], { scope, out, parent, choices, root, depth: depth + 1 })
          break
        }
        case 'embed': {
          const opaque: RenderedOpaque = { kind: 'opaque', what: 'embed', ref, choices, parent, order: count() }
          out.push(opaque)
          reporter.add('embed-unchecked', opaque, 'This embed is raw HTML the checker can\'t see into: check its headings, alt texts, labels and contrast by hand')
          break
        }
        case 'component': {
          // SHADE's accessible widgets (decision 0017) render their own markup and ARIA, which the renderer's tests
          // hold; what the page puts in their slots is checked here, in their order. An icon is a name when labelled
          // and nothing when not (hidden from screen readers).
          if (isWidgetName(node.component)) {
            const widget = WIDGETS[node.component as WidgetName] as { slots: Record<string, unknown> } | undefined
            if (!widget) {
              reporter.add('component-missing', { ref, order }, `There is no widget "${node.component}", so the checker can't see what this instance renders`)
              break
            }
            // This year is text.
            if (node.component === 'shade:year') {
              const year: RenderedText = { kind: 'text', value: { known: true, value: '2000' }, ref, choices, parent, order: count() }
              out.push(year)
              texts.push(year)
              break
            }
            if (node.component === 'shade:icon') {
              if (node.props?.label !== undefined) out.push({ kind: 'opaque', what: 'icon', ref, choices, parent, order: count() })
              break
            }
            const wrapper: RenderedElement = {
              kind: 'element',
              tag: node.component === 'shade:navigation' ? 'nav' : 'div',
              synthetic: 'widget',
              attributes: new Map(),
              classes: [],
              local: [],
              events: [],
              children: [],
              ref,
              choices,
              parent,
              order: count()
            }
            out.push(wrapper)
            elements.push(wrapper)
            for (const slot of Object.keys(widget.slots)) push(node.slots?.[slot] ?? [], { scope, out: wrapper.children, parent: wrapper, choices, root: null, depth: depth + 1 })
            break
          }
          const anchor = { ref, order: order }
          const entry = input.component(node.component)
          if (!entry) {
            reporter.add('component-missing', anchor, `There is no component "${node.component}" in the library, so the checker can't see what this instance renders`)
            break
          }
          if (scope.chain.includes(node.component)) {
            reporter.add('component-cycle', anchor, `Component "${node.component}" contains itself (${[...scope.chain, node.component].join(' → ')}), so it can't be rendered`)
            break
          }
          if (scope.chain.length >= maxComponents) throw new TooLarge(`Components are nested more than ${maxComponents} deep here: use fewer components inside components`)
          if (entry.tree === null) break // its tree couldn't be read: reported once, where it was read
          // A code component, variants and all, is its frontend's: the checker can't see into it (decision 0013: the
          // website's blocks, whose variants their renderers draw).
          if (!entry.tree) {
            const opaque: RenderedOpaque = { kind: 'opaque', what: 'code-component', ref, choices, parent, order: count() }
            out.push(opaque)
            reporter.add('code-component-unchecked', opaque, `"${node.component}" is a code component, reviewed in its frontend's repository: the checker can't see into it, so check its headings, names and contrast there`)
            break
          }
          // A variant (editor plan C5) adds its classes to the component's top elements and its property defaults; the
          // instance's own, or the component's default one. One the library doesn't describe is refused, never checked
          // as the plain component.
          const variantName = node.variant ?? entry.defaultVariant
          const variant = variantName === undefined ? undefined : entry.variants && Object.hasOwn(entry.variants, variantName) ? entry.variants[variantName] : null
          if (variant === null) {
            reporter.add('component-variant', anchor, `This instance uses the variant ${quote(variantName!)} of "${node.component}", which the library doesn't describe, so the checker can't check what it renders`)
            break
          }
          const instances = [...scope.owner.instances, { treeId: scope.owner.treeId, nodeId: node.id, component: node.component }]
          const inner: Scope = {
            owner: { treeId: entry.treeId ?? node.component, component: node.component, instances },
            props: new Map(Object.entries(node.props ?? {}).map(([name, value]) => [name, { value, scope }])),
            defaults: { ...entry.defaults, ...variant?.props },
            slots: new Map(Object.entries(node.slots ?? {}).map(([name, list]) => [name, { nodes: list, scope }])),
            chain: [...scope.chain, node.component]
          }
          // The instance's classes go on the component's top elements, with those of an instance this one stands at
          // the top of.
          const style: RootStyle = {
            classes: [...variant?.classes ?? [], ...node.classes ?? [], ...root?.classes ?? []],
            local: [[scope.owner.treeId, node.id], ...root?.local ?? []]
          }
          push(entry.tree.nodes, { scope: inner, out, parent, choices, root: style, depth: depth + 1 })
          break
        }
      }
    }
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error
    reporter.add('too-large', null, error.message)
    return null
  }
  return { nodes, elements, texts, ids }
}
