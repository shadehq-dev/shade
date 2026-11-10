import type { Choice, RenderedElement, RenderedNode, RenderedOpaque, RenderedText } from './render.ts'

/*
 * Reading the rendered page's branches (render.ts): which nodes can render together, which repeat, whether something
 * is there in every branch, and what can come first in a list.
 */

/**
 * Whether two rendered nodes can never be on the page together: they are in different branches of one If (or in an
 * Each's items and its `empty` branch), and that branching isn't inside a list both are repeated with (an If inside
 * an Each takes its branch per item, so its two branches can both show, for different items).
 */
export function exclusive(a: readonly Choice[], b: readonly Choice[]): boolean {
  let repeated = false
  const length = Math.min(a.length, b.length)
  for (let index = 0; index < length; index++) {
    const x = a[index]!
    const y = b[index]!
    if (x.key !== y.key) return false
    if (x.branch !== y.branch) return !repeated
    if (x.repeats) repeated = true
  }
  return false
}

/** Whether a node repeats with a list's items, so it can be on the page more than once. */
export const repeated = (choices: readonly Choice[]): boolean => choices.some(choice => choice.repeats)

/** Whether two nodes can be on the page together, or one is twice there (with a list's items). */
export function together(a: { choices: readonly Choice[] }, b: { choices: readonly Choice[] }): boolean {
  if (a === b) return repeated(a.choices)
  return !exclusive(a.choices, b.choices)
}

/** How many earlier nodes `earlierTogether` compares one with before it takes them as together. */
export const MAX_COMPARISONS = 256

/**
 * The first node before `list[index]` that can be on the page with it, or undefined. A node that renders whatever
 * the branches (no choices) is together with everything, which settles most lists at once; past `MAX_COMPARISONS`
 * comparisons the first node is taken as together (fail closed: a page with that many uses of one id or one h1 has
 * a duplicate anyway), so a crafted page can't make this quadratic.
 */
export function earlierTogether<T extends { choices: readonly Choice[] }>(list: readonly T[], index: number): T | undefined {
  const node = list[index]!
  const limit = Math.min(index, MAX_COMPARISONS)
  for (let at = 0; at < limit; at++) {
    if (together(node, list[at]!)) return list[at]
  }
  return index > MAX_COMPARISONS ? list[0] : undefined
}

/** No, in some branches only, yes in every branch. */
export type Presence = 0 | 1 | 2
export const NO: Presence = 0
export const MAYBE: Presence = 1
export const YES: Presence = 2

/** Two branches of which one renders: the same answer when both agree, else "in some branches". */
const either = (a: Presence, b: Presence): Presence => a === b ? a : MAYBE

/**
 * Whether something is in a list in every branch (`YES`), in some (`MAYBE`) or in none (`NO`). `test` says it of a
 * node; `descend` reads an element's children. An If is both its branches; an Each its items (at least one) or its
 * `empty` branch.
 */
export function presence(
  list: readonly RenderedNode[],
  test: (node: RenderedElement | RenderedText | RenderedOpaque) => Presence | 'descend'
): Presence {
  let found: Presence = NO
  for (const node of list) {
    let here: Presence
    switch (node.kind) {
      case 'if':
        here = either(presence(node.then, test), presence(node.else, test))
        break
      case 'each':
        here = either(presence(node.items, test), presence(node.empty, test))
        break
      default: {
        const answer = test(node)
        here = answer === 'descend' ? (node.kind === 'element' ? presence(node.children, test) : NO) : answer
      }
    }
    if (here === YES) return YES
    if (here > found) found = here
  }
  return found
}

/** Whether a text is known to be empty (or only spaces) in every language. */
export function knownBlank(text: RenderedText): boolean {
  if (!text.value.known) return false
  const value = text.value.value
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (typeof value === 'object' && !Array.isArray(value)) return Object.values(value as Record<string, unknown>).every(item => typeof item !== 'string' || item.trim() === '')
  return false
}

/**
 * What can be the first rendered node of a list: through If and Each, every branch's first, and the next node when
 * a branch may render nothing. Texts of only spaces don't count (they are the spaces between tags).
 */
export function firstNodes(list: readonly RenderedNode[]): { nodes: (RenderedElement | RenderedText | RenderedOpaque)[], mayBeEmpty: boolean } {
  const nodes: (RenderedElement | RenderedText | RenderedOpaque)[] = []
  for (const node of list) {
    if (node.kind === 'if' || node.kind === 'each') {
      const [a, b] = node.kind === 'if' ? [firstNodes(node.then), firstNodes(node.else)] : [firstNodes(node.items), firstNodes(node.empty)]
      nodes.push(...a.nodes, ...b.nodes)
      if (!a.mayBeEmpty && !b.mayBeEmpty) return { nodes, mayBeEmpty: false }
      continue
    }
    if (node.kind === 'text' && knownBlank(node)) continue
    nodes.push(node)
    return { nodes, mayBeEmpty: false }
  }
  return { nodes, mayBeEmpty: true }
}

/** The elements directly in a list, through If and Each (every branch). */
export function directElements(list: readonly RenderedNode[]): RenderedElement[] {
  const found: RenderedElement[] = []
  const stack = [...list].reverse()
  while (stack.length) {
    const node = stack.pop()!
    // An island's wrapper is an element of its own: what is in it is not directly in the list.
    if (node.kind === 'element') found.push(node)
    else if (node.kind === 'if') stack.push(...[...node.then, ...node.else].reverse())
    else if (node.kind === 'each') stack.push(...[...node.items, ...node.empty].reverse())
  }
  return found
}

/** Every rendered node inside a list (all branches), in document order. */
export function descendants(list: readonly RenderedNode[]): RenderedNode[] {
  const found: RenderedNode[] = []
  const stack = [...list].reverse()
  while (stack.length) {
    const node = stack.pop()!
    found.push(node)
    const inner = node.kind === 'element' ? node.children : node.kind === 'if' ? [...node.then, ...node.else] : node.kind === 'each' ? [...node.items, ...node.empty] : []
    for (let index = inner.length - 1; index >= 0; index--) stack.push(inner[index]!)
  }
  return found
}

/** The elements around a node, nearest first. */
export function ancestors(node: { parent: RenderedElement | null }): RenderedElement[] {
  const found: RenderedElement[] = []
  for (let at = node.parent; at; at = at.parent) found.push(at)
  return found
}
