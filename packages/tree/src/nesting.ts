import type { ComponentInterface, ComponentLookup } from './components'
import { TAGS, type ContentModel, type TagSpec } from './html'
import { childLists, type ElementNode, type ListName, type TreeNode } from './nodes'

/*
 * The nesting rules in one place: `validateTree` (when a tree is saved) and the tree operations (the editor, the AI
 * tools) both use `placementProblem` and `placeInside`, so what the editor offers and what the API accepts cannot drift
 * apart, as with the old block tree's `nestingProblem`.
 *
 * A `Place` is everything above a position that decides what may stand there: what the nearest element may contain,
 * which tags an ancestor forbids (no `a` inside an `a`), whether an interactive ancestor forbids interactive content
 * (no `button` inside an `a`), the island around it, and which components a slot allows. If, Each, slots and islands
 * are transparent: their children stand where they stand.
 */

/** What a tree is: a page (or layout part), or a component's own tree, the only place a Slot node may stand. */
export type TreeKind = 'page' | 'component'

/** The context the rules need. Shared by `validateTree` and the tree operations. */
export interface TreeRules {
  /** Default `page`. */
  kind?: TreeKind
  /**
   * Finds the components instances name. With it, instances are checked against their component (properties, slots,
   * variants, the tag they render as) and an unknown component is refused. Without it the tree operations count an
   * instance as a non-interactive flow element, and `validateTree` refuses every instance: a tree with instances is
   * only saved when they can be checked.
   */
  components?: ComponentLookup
}

export interface Place {
  /** What may stand here (never `transparent`: that is resolved to the parent's). */
  content: Exclude<ContentModel, 'transparent'>
  /** The nearest element's tag above, through If, Each, slots and islands; null at the top or inside a slot. */
  parentTag: string | null
  /** Tags that may not stand here, each with the ancestor that forbids it. */
  forbidden: ReadonlyMap<string, string>
  /** The interactive ancestor that forbids interactive content here (`<a>`, `button`), or null. */
  noInteractive: string | null
  /** The island this place is in. */
  island: 'server' | 'client' | null
  /** The components a component slot allows here, or null for anything. */
  allow: readonly string[] | null
  /** Node levels above (0 at the top). */
  depth: number
}

/** The top of a tree. */
export const TOP: Place = { content: 'flow', parentTag: null, forbidden: new Map(), noInteractive: null, island: null, allow: null, depth: 0 }

/** Why a node may not stand somewhere, with a code the editor translates and a message in plain English. */
export interface Problem {
  code: 'tag' | 'nesting' | 'interactive' | 'slot' | 'island' | 'component'
  message: string
}

const show = (tag: string) => `<${tag}>`

/** Whether an element is interactive content: by its tag (a link with an `href`, a button), or by a `tabindex`. */
export function isInteractive(node: ElementNode): boolean {
  const attributes = node.attributes ?? {}
  if (Object.hasOwn(attributes, 'tabindex')) return true
  switch (TAGS[node.tag]?.interactive) {
    case 'always': {
      const type = attributes.type
      return !(node.tag === 'input' && type?.kind === 'literal' && type.value === 'hidden')
    }
    case 'href': return Object.hasOwn(attributes, 'href')
    case 'controls': return Object.hasOwn(attributes, 'controls')
    default: return false
  }
}

/** How a component instance counts for the rules: as its root tag when its interface names one, else a plain flow element. */
function componentTag(node: TreeNode & { type: 'component' }, rules: TreeRules): { spec: TagSpec | undefined, tag: string | undefined, found: ComponentInterface | undefined } {
  const found = rules.components?.(node.component)
  const tag = found?.root && Object.hasOwn(TAGS, found.root) ? found.root : undefined
  return { spec: tag ? TAGS[tag] : undefined, tag, found }
}

/** Whether a tag (or a flow element, for `undefined`) may stand where `content` is allowed. */
function contentProblem(content: Place['content'], tag: string | undefined, spec: TagSpec | undefined, what: string): string | null {
  if (content === 'none') return `${what} cannot stand here: its parent holds nothing`
  if (content === 'text') return `${what} cannot stand here: only text is allowed`
  if (typeof content === 'object') {
    if (!tag || !content.only.includes(tag)) return `${what} cannot stand here: only ${content.only.map(show).join(', ')} may`
    return null
  }
  if (content === 'phrasing' && !spec?.phrasing) return `${what} cannot stand here: only text and inline elements may (such as <span>, <a>, <strong>)`
  return null
}

/**
 * Why `node` may not stand at `place`, or null when it may. Checks the node itself (its tag, what it is), not its
 * children: walk them with `placeInside`.
 */
export function placementProblem(place: Place, node: TreeNode, rules: TreeRules = {}): Problem | null {
  switch (node.type) {
    case 'text': {
      if (place.allow) return { code: 'component', message: `This slot only takes the components ${place.allow.join(', ')}` }
      if (place.content === 'none' || typeof place.content === 'object') return { code: 'nesting', message: 'Text cannot stand here' }
      return null
    }
    case 'element': {
      const spec = TAGS[node.tag]
      if (!spec) return { code: 'tag', message: `${show(node.tag)} is not an allowed tag` }
      if (place.allow) return { code: 'component', message: `This slot only takes the components ${place.allow.join(', ')}` }
      const content = contentProblem(place.content, node.tag, spec, show(node.tag))
      if (content) return { code: 'nesting', message: content }
      if (spec.parents && !(place.parentTag && spec.parents.includes(place.parentTag))) {
        return { code: 'nesting', message: `${show(node.tag)} can only stand directly in ${spec.parents.map(show).join(', ')}` }
      }
      const by = place.forbidden.get(node.tag)
      if (by) return { code: 'nesting', message: by === node.tag ? `${show(node.tag)} cannot be inside another ${show(node.tag)}` : `${show(node.tag)} cannot be inside ${show(by)}` }
      if (place.noInteractive && isInteractive(node)) {
        return { code: 'interactive', message: `${show(node.tag)} is interactive and cannot be inside ${place.noInteractive}: no interactive element inside another` }
      }
      return null
    }
    case 'component': {
      if (place.allow && !place.allow.includes(node.component)) return { code: 'component', message: `This slot only takes the components ${place.allow.join(', ')}` }
      const { spec, tag, found } = componentTag(node, rules)
      if (rules.components && !found) return { code: 'component', message: `There is no component "${node.component}"` }
      const what = `Component "${node.component}"`
      const content = contentProblem(place.content, tag, spec, what)
      if (content) return { code: 'nesting', message: content }
      if (tag && spec?.parents && !(place.parentTag && spec.parents.includes(place.parentTag))) {
        return { code: 'nesting', message: `${what} renders ${show(tag)}, which can only stand directly in ${spec.parents.map(show).join(', ')}` }
      }
      const by = tag ? place.forbidden.get(tag) : undefined
      if (tag && by) return { code: 'nesting', message: `${what} renders ${show(tag)}, which cannot be inside ${show(by)}` }
      if (place.noInteractive && spec?.interactive) {
        return { code: 'interactive', message: `${what} is interactive and cannot be inside ${place.noInteractive}: no interactive element inside another` }
      }
      return null
    }
    case 'slot':
      if (rules.kind !== 'component') return { code: 'slot', message: 'A slot can only stand in a component\'s own tree' }
      if (place.content === 'none') return { code: 'nesting', message: 'A slot cannot stand here: its parent holds nothing' }
      return null
    case 'island':
      if (place.island) return { code: 'island', message: 'An island cannot be inside another island' }
      if (place.content === 'none') return { code: 'nesting', message: 'An island cannot stand here: its parent holds nothing' }
      return null
    case 'if':
    case 'each':
      if (place.content === 'none') return { code: 'nesting', message: 'A condition or loop cannot stand here: its parent holds nothing' }
      return null
  }
}

const narrower = (outer: Place['content'], inner: 'flow' | 'phrasing'): Place['content'] => outer === 'phrasing' || inner === 'phrasing' ? 'phrasing' : 'flow'

function forbidding(place: Place, tags: readonly string[] | undefined, by: string): ReadonlyMap<string, string> {
  if (!tags?.length) return place.forbidden
  const next = new Map(place.forbidden)
  for (const tag of tags) if (!next.has(tag)) next.set(tag, by)
  return next
}

/** The place of the nodes in `node`'s `list`, `node` standing at `place`. */
export function placeInside(place: Place, node: TreeNode, list: ListName, rules: TreeRules = {}): Place {
  const depth = place.depth + 1
  switch (node.type) {
    case 'element': {
      const spec = TAGS[node.tag]
      if (!spec) return { ...place, depth }
      return {
        content: spec.content === 'transparent' ? place.content : spec.content,
        parentTag: node.tag,
        forbidden: forbidding(place, spec.notInside, node.tag),
        noInteractive: spec.noInteractiveInside ? show(node.tag) : place.noInteractive,
        island: place.island,
        allow: null,
        depth
      }
    }
    case 'component': {
      const { spec, tag, found } = componentTag(node, rules)
      const slot = found?.slots[list.slice(5)]
      return {
        content: typeof place.content === 'string' && place.content !== 'none' && place.content !== 'text' ? narrower(place.content, slot?.content ?? (spec?.content === 'phrasing' ? 'phrasing' : 'flow')) : 'flow',
        parentTag: null,
        forbidden: tag ? forbidding(place, spec?.notInside, tag) : place.forbidden,
        noInteractive: spec?.noInteractiveInside ? `component "${node.component}"` : place.noInteractive,
        island: place.island,
        allow: slot?.allow ?? null,
        depth
      }
    }
    case 'island':
      return { ...place, island: node.render, depth }
    default:
      return { ...place, depth }
  }
}

/** The first problem anywhere in `nodes` standing at `place`, with the node it concerns, or null. */
export function subtreeProblem(nodes: readonly TreeNode[], place: Place, rules: TreeRules = {}): (Problem & { nodeId: string }) | null {
  for (const node of nodes) {
    const problem = placementProblem(place, node, rules)
    if (problem) return { ...problem, nodeId: node.id }
    for (const [list, children] of childLists(node)) {
      const inner = subtreeProblem(children, placeInside(place, node, list, rules), rules)
      if (inner) return inner
    }
  }
  return null
}
