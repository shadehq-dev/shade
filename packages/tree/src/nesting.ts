import type { ComponentInterface, ComponentLookup, ComponentSlot } from './components.ts'
import { eventTagProblem } from './events.ts'
import { tagSpec, type ContentModel, type TagSpec } from './html.ts'
import type { TreeLimits } from './limits.ts'
import { childLists, type ElementNode, type ListName, type TreeNode } from './nodes.ts'

/*
 * The nesting rules in one place: `validateTree` (when a tree is saved) and the tree operations (the editor, the AI
 * tools) both use `placementProblem` and `placeInside`, so what the editor offers and what the API accepts cannot drift
 * apart, as with the old block tree's `nestingProblem`.
 *
 * A `Place` is everything above a position that decides what may stand there: what the nearest element may contain,
 * which tags an ancestor forbids (no `a` inside an `a`), whether an interactive ancestor forbids interactive content
 * (no `button` inside an `a`), the island around it, and which components a slot allows. If, Each, slots and islands
 * are transparent: their children stand where they stand.
 *
 * Components are seen through, both ways, by their interface (components.ts): an instance counts as the tag it
 * renders as, with the tags, interactive content, islands and embeds it holds (a card holding a link can't stand in a
 * link, one holding an island not in an island, one holding an embed not in a form), and the nodes in one of its
 * slots stand where that slot stands in the component's own tree (in a link component's slot, no link).
 * `describeComponent` computes both from a component's tree.
 */

/** What a tree is: a page (or layout part), or a component's own tree, the only place a Slot node may stand. */
export type TreeKind = 'page' | 'component'

/** The context the rules need. Shared by `validateTree` and the tree operations. */
export interface TreeRules extends TreeLimits {
  /** Default `page`. */
  kind?: TreeKind
  /**
   * Finds the components instances name. With it, instances are checked against their component (properties, slots,
   * variants, the tag they render as and what they hold) and an unknown component is refused. Without it the tree
   * operations count an instance as a non-interactive flow element, and `validateTree` refuses every instance: a tree
   * with instances is only saved when they can be checked.
   */
  components?: ComponentLookup
}

export interface Place {
  /** What may stand here (never `transparent`: that is resolved to the parent's). */
  content: Exclude<ContentModel, 'transparent'>
  /** The nearest element's tag above, through If, Each, slots and islands; null at the top or inside a slot. */
  parentTag: string | null
  /** The tag the nearest element above stands directly in (`dl` for a `div` in a `dl`), or null. */
  grandparentTag: string | null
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
export const TOP: Place = { content: 'flow', parentTag: null, grandparentTag: null, forbidden: new Map(), noInteractive: null, island: null, allow: null, depth: 0 }

/** Why a node may not stand somewhere, with a code the editor translates and a message in plain English. */
export interface Problem {
  code: 'tag' | 'nesting' | 'interactive' | 'slot' | 'island' | 'component' | 'embed' | 'event'
  message: string
  /** The message's translation key (decision 0004 point 19), for the admin; absent for a message with a value in it. */
  key?: string
}

const show = (tag: string) => `<${tag}>`

/** Whether an element is interactive content: by its tag (a link with an `href`, a button), or by a `tabindex`. */
export function isInteractive(node: ElementNode): boolean {
  const attributes = node.attributes ?? {}
  if (Object.hasOwn(attributes, 'tabindex')) return true
  switch (tagSpec(node.tag)?.interactive) {
    case 'always': {
      const type = Object.hasOwn(attributes, 'type') ? attributes.type : undefined
      return !(node.tag === 'input' && type?.kind === 'literal' && type.value === 'hidden')
    }
    case 'href': return Object.hasOwn(attributes, 'href')
    case 'controls': return Object.hasOwn(attributes, 'controls')
    default: return false
  }
}

/** How a component instance counts for the rules, from its interface (absent: a plain, non-interactive flow element). */
interface ComponentFacts {
  found: ComponentInterface | undefined
  /** The tag it renders as, when the interface names an allowed one. */
  tag: string | undefined
  spec: TagSpec | undefined
  phrasing: boolean
  interactive: boolean
  /** Every tag it renders: its root and the tags inside it. */
  tags: readonly string[]
  /** Whether it holds an island. */
  islands: boolean
  /** Whether it holds an embed (which may hold anything, a form too). */
  embeds: boolean
}

export function componentFacts(node: TreeNode & { type: 'component' }, rules: TreeRules): ComponentFacts {
  const found = rules.components?.(node.component)
  const spec = found?.root ? tagSpec(found.root) : undefined
  const tag = spec ? found?.root : undefined
  return {
    found,
    tag,
    spec,
    phrasing: found?.phrasing ?? spec?.phrasing ?? false,
    interactive: found?.interactive ?? !!spec?.interactive,
    tags: [...(tag ? [tag] : []), ...(found?.tags ?? [])],
    islands: found?.islands ?? false,
    embeds: found?.embeds ?? false
  }
}

/** Whether something (`phrasing` or not, rendering as `tag`) may stand where `content` is allowed. */
function contentProblem(content: Place['content'], tag: string | undefined, phrasing: boolean, what: string): string | null {
  if (content === 'none') return `${what} cannot stand here: its parent holds nothing`
  if (content === 'text') return `${what} cannot stand here: only text is allowed`
  if (typeof content === 'object') {
    if (!tag || !content.only.includes(tag)) return `${what} cannot stand here: only ${content.only.map(show).join(', ')} may`
    return null
  }
  if (content === 'phrasing' && !phrasing) return `${what} cannot stand here: only text and inline elements may (such as <span>, <a>, <strong>)`
  return null
}

/** Why `tag` (with `spec`) can't stand directly where `place` is: its required parent, and that parent's own parent. */
function parentProblem(place: Place, tag: string, spec: TagSpec, what: string): string | null {
  if (spec.parents && !(place.parentTag && spec.parents.includes(place.parentTag))) {
    return `${what} can only stand directly in ${spec.parents.map(show).join(', ')}`
  }
  const within = spec.parentsIn && place.parentTag && Object.hasOwn(spec.parentsIn, place.parentTag) ? spec.parentsIn[place.parentTag] : undefined
  if (within && !(place.grandparentTag && within.includes(place.grandparentTag))) {
    return `${what} can only stand in a ${show(place.parentTag!)} that stands directly in ${within.map(show).join(', ')}`
  }
  return null
}

const onlyComponents = (place: Place): Problem => ({ code: 'component', message: `This slot only takes the components ${place.allow!.join(', ')}` })

/**
 * Why `node` may not stand at `place`, or null when it may. Checks the node itself (its tag, what it is), not its
 * children: walk them with `placeInside`.
 */
export function placementProblem(place: Place, node: TreeNode, rules: TreeRules = {}): Problem | null {
  switch (node.type) {
    case 'text': {
      if (place.allow) return onlyComponents(place)
      if (place.content === 'none' || typeof place.content === 'object') return { code: 'nesting', message: 'Text cannot stand here', key: 'tree.errors.textNotHere' }
      return null
    }
    case 'element': {
      const spec = tagSpec(node.tag)
      if (!spec) return { code: 'tag', message: `${show(node.tag)} is not an allowed tag` }
      if (place.allow) return onlyComponents(place)
      const what = show(node.tag)
      const nesting = contentProblem(place.content, node.tag, spec.phrasing, what) ?? parentProblem(place, node.tag, spec, what)
      if (nesting) return { code: 'nesting', message: nesting }
      const by = place.forbidden.get(node.tag)
      if (by) return { code: 'nesting', message: by === node.tag ? `${what} cannot be inside another ${what}` : `${what} cannot be inside ${show(by)}` }
      if (place.noInteractive && isInteractive(node)) {
        return { code: 'interactive', message: `${what} is interactive and cannot be inside ${place.noInteractive}: no interactive element inside another` }
      }
      // Events run in the browser, on a client island's state: nowhere else (decision 0014).
      if (node.events?.length) {
        if (place.island !== 'client') return { code: 'event', message: `${what} answers events, which run only inside a client island` }
        for (const handler of node.events) {
          const problem = eventTagProblem(node.tag, handler.on)
          if (problem) return { code: 'event', message: problem }
        }
      }
      return null
    }
    case 'component': {
      if (place.allow && !place.allow.includes(node.component)) return onlyComponents(place)
      const facts = componentFacts(node, rules)
      if (rules.components && !facts.found) return { code: 'component', message: `There is no component "${node.component}"` }
      const what = `Component "${node.component}"`
      const renders = facts.tag ? `${what} renders ${show(facts.tag)}, which` : what
      const nesting = contentProblem(place.content, facts.tag, facts.phrasing, what)
        ?? (facts.tag && facts.spec ? parentProblem(place, facts.tag, facts.spec, renders) : null)
      if (nesting) return { code: 'nesting', message: nesting }
      for (const tag of facts.tags) {
        const by = place.forbidden.get(tag)
        if (by) return { code: 'nesting', message: `${what} renders ${show(tag)}, which cannot be inside ${show(by)}` }
      }
      if (facts.embeds && place.forbidden.has('form')) {
        return { code: 'nesting', message: `${what} holds an embed, which may hold a form and cannot be inside ${show(place.forbidden.get('form')!)}` }
      }
      if (place.noInteractive && facts.interactive) {
        return { code: 'interactive', message: `${what} is interactive and cannot be inside ${place.noInteractive}: no interactive element inside another` }
      }
      if (place.island && facts.islands) return { code: 'island', message: `${what} holds an island, and an island cannot be inside another island` }
      return null
    }
    case 'slot':
      if (rules.kind !== 'component') return { code: 'slot', message: 'A slot can only stand in a component\'s own tree', key: 'tree.errors.slotOutsideComponent' }
      if (place.content === 'none') return { code: 'nesting', message: 'A slot cannot stand here: its parent holds nothing', key: 'tree.errors.slotNotHere' }
      return null
    case 'island':
      if (place.island) return { code: 'island', message: 'An island cannot be inside another island', key: 'tree.errors.islandInIsland' }
      // An island renders a wrapper element around its content: it can't stand where only some tags or only text may.
      if (place.content === 'none' || place.content === 'text' || typeof place.content === 'object') {
        return { code: 'nesting', message: 'An island cannot stand here: its parent only holds certain elements or text (such as a list, a table row or a select)', key: 'tree.errors.islandNotHere' }
      }
      return null
    case 'embed':
      if (place.allow) return onlyComponents(place)
      if (place.content !== 'flow') return { code: 'nesting', message: 'An embed can only stand where blocks may (not in a paragraph, a heading, a list or a table row)', key: 'tree.errors.embedNotHere' }
      if (place.noInteractive) return { code: 'interactive', message: `An embed may hold interactive content and cannot be inside ${place.noInteractive}` }
      if (place.forbidden.has('form')) return { code: 'nesting', message: `An embed cannot be inside ${show(place.forbidden.get('form')!)}` }
      return null
    case 'if':
    case 'each':
      if (place.content === 'none') return { code: 'nesting', message: 'A condition or loop cannot stand here: its parent holds nothing', key: 'tree.errors.logicNotHere' }
      return null
  }
}

const narrower = (outer: Place['content'], inner: 'flow' | 'phrasing'): Place['content'] => outer === 'phrasing' || inner === 'phrasing' ? 'phrasing' : 'flow'

function forbidding(forbidden: ReadonlyMap<string, string>, tags: Iterable<[string, string]>): ReadonlyMap<string, string> {
  let next: Map<string, string> | null = null
  for (const [tag, by] of tags) {
    if (forbidden.has(tag) || next?.has(tag)) continue
    next ??= new Map(forbidden)
    next.set(tag, by)
  }
  return next ?? forbidden
}

const forbiddenBy = (tags: readonly string[] | undefined, by: string): [string, string][] => (tags ?? []).map(tag => [tag, by])

/** The slot of `found` that `list` names, own keys only. */
function slotOf(found: ComponentInterface | undefined, list: ListName): ComponentSlot | undefined {
  const name = list.slice(5)
  return found && list.startsWith('slot:') && Object.hasOwn(found.slots, name) ? found.slots[name] : undefined
}

/** The place of the nodes in `node`'s `list`, `node` standing at `place`. */
export function placeInside(place: Place, node: TreeNode, list: ListName, rules: TreeRules = {}): Place {
  const depth = place.depth + 1
  switch (node.type) {
    case 'element': {
      const spec = tagSpec(node.tag)
      if (!spec) return { ...place, depth }
      return {
        content: spec.content === 'transparent' ? place.content : spec.content,
        parentTag: node.tag,
        grandparentTag: place.parentTag,
        forbidden: forbidding(place.forbidden, forbiddenBy(spec.notInside, node.tag)),
        noInteractive: spec.noInteractiveInside ? show(node.tag) : place.noInteractive,
        island: place.island,
        allow: null,
        depth
      }
    }
    case 'component': {
      const { spec, tag, found } = componentFacts(node, rules)
      const slot = slotOf(found, list)
      const of = `component "${node.component}"`
      const inner = slot?.content ?? (spec?.content === 'phrasing' ? 'phrasing' : 'flow')
      const outer = place.content
      return {
        // Where the slot stands inside an element that holds only some tags or only text, that decides; otherwise
        // the narrower of where the instance stands and where the slot stands (phrasing in a button).
        content: typeof inner === 'object' || inner === 'text' || inner === 'none'
          ? inner
          : outer === 'flow' || outer === 'phrasing' ? narrower(outer, inner) : 'flow',
        parentTag: slot?.parentTag ?? null,
        grandparentTag: null,
        forbidden: forbidding(place.forbidden, [...forbiddenBy(tag ? spec?.notInside : undefined, tag ?? ''), ...Object.entries(slot?.forbidden ?? {})]),
        noInteractive: slot?.noInteractive ? `${slot.noInteractive} in ${of}` : spec?.noInteractiveInside ? of : place.noInteractive,
        island: place.island ?? slot?.island ?? null,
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

/**
 * The first problem anywhere in `nodes` standing at `place`, with the node it concerns, or null. Iterative, in tree
 * order, so a deep subtree can't overflow the stack.
 */
export function subtreeProblem(nodes: readonly TreeNode[], place: Place, rules: TreeRules = {}): (Problem & { nodeId: string }) | null {
  const stack: { node: TreeNode, place: Place }[] = nodes.toReversed().map(node => ({ node, place }))
  while (stack.length) {
    const { node, place: at } = stack.pop()!
    const problem = placementProblem(at, node, rules)
    if (problem) return { ...problem, nodeId: node.id }
    const lists = childLists(node)
    for (let index = lists.length - 1; index >= 0; index--) {
      const [list, children] = lists[index]!
      const inner = placeInside(at, node, list, rules)
      for (let child = children.length - 1; child >= 0; child--) stack.push({ node: children[child]!, place: inner })
    }
  }
  return null
}
