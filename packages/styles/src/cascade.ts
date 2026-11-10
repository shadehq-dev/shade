import { PSEUDO_ELEMENTS, STATES, type Breakpoint, type PseudoElement, type State, type StyleRule, type StyleSheet } from './model.ts'

/*
 * The cascade, in one place: the order rules are written in (`compile.ts`) and the order the origin rules
 * (`origin.ts`) read them in are both `cascadeOrder`, so what the editor shows and what the browser does can't drift
 * apart. Every selector has the same specificity (`ruleSelector`), so this order alone decides which value wins:
 *
 * 1. **States**, outermost: rules without a state first, then hover, focus, focus-visible, active, checked and
 *    disabled. A state wins over every breakpoint's stateless rule, as it would by specificity in hand-written CSS: a
 *    hover colour set at the base still shows on a phone where the phone's own colour is set without a state. A
 *    checked choice keeps its look under the pointer and while pressed; a disabled one looks disabled whatever else
 *    holds.
 * 2. **Conditions**: the base (no breakpoint), then each breakpoint in cascade order (widest first desktop-first,
 *    narrowest first mobile-first), then the container queries in their listed order.
 * 3. **Sources**: the classes in their listed order, then local styles: a node's own styles win over its classes
 *    in the same state and condition. So a class's tablet value wins over a node's own base value on a tablet, as
 *    in Webstudio and in hand-written CSS with media queries; the origin rules say so (`class`), and the editor sets
 *    the node's own value at the tablet to win there (decision 0015).
 * 4. Pseudo-elements last; they style other boxes, so their place only keeps the output stable.
 *
 * Several states can hold at once, as the browser matches them: `:focus-visible` only ever with `:focus`, and a
 * pointer press (`:active`) with `:hover`. Among the states that hold, the later one in this order wins.
 */

/** Where a rule comes from: a class (by id) or a node's local styles (by its tree's id and its node id). */
export type StyleSource = { kind: 'class', id: string } | { kind: 'local', treeId: string, nodeId: string }

/** A rule with where it comes from and its place in the cascade. */
export interface PlacedRule {
  source: StyleSource
  rule: StyleRule
  /** [state, condition, source, pseudo]: compared in that order. */
  rank: readonly [number, number, number, number]
}

/** The breakpoints in cascade order: widest first when desktop-first (`max-width`), narrowest first when mobile-first. */
export function breakpointsInOrder(styles: Pick<StyleSheet, 'base' | 'breakpoints'>): Breakpoint[] {
  return [...styles.breakpoints].sort((a, b) => styles.base === 'desktop-first' ? b.width - a.width : a.width - b.width)
}

/** The rank of a state (0 for none) and a pseudo-element (0 for the element itself). */
export const stateRank = (state: State | undefined): number => state ? STATES.indexOf(state) + 1 : 0
export const pseudoRank = (pseudo: PseudoElement | undefined): number => pseudo ? PSEUDO_ELEMENTS.indexOf(pseudo) + 1 : 0

/** Ranks the conditions of a sheet: the base 0, the breakpoints from 1 in cascade order, then the container queries. */
export function conditionRanks(styles: StyleSheet): (rule: Pick<StyleRule, 'breakpoint' | 'container'>) => number {
  const ranks = new Map<string, number>()
  breakpointsInOrder(styles).forEach((breakpoint, index) => ranks.set(`b:${breakpoint.id}`, index + 1))
  const offset = styles.breakpoints.length + 1
  ;(styles.containers ?? []).forEach((query, index) => ranks.set(`c:${query.id}`, offset + index))
  return rule => rule.breakpoint !== undefined ? ranks.get(`b:${rule.breakpoint}`)! : rule.container !== undefined ? ranks.get(`c:${rule.container}`)! : 0
}

/** The nodes with local styles, in the order they are written: by tree id, then node id (sorted, so the output is stable). */
export function localStyleNodes(styles: StyleSheet): { treeId: string, nodeId: string }[] {
  const local = styles.local ?? {}
  return Object.keys(local).sort().flatMap(treeId => Object.keys(local[treeId]!).sort().map(nodeId => ({ treeId, nodeId })))
}

const compareRanks = (a: PlacedRule, b: PlacedRule) => {
  for (let index = 0; index < 4; index++) {
    const difference = a.rank[index]! - b.rank[index]!
    if (difference !== 0) return difference
  }
  return 0
}

/** Every rule of validated styles, in cascade order. Later rules win. */
export function cascadeOrder(styles: StyleSheet): PlacedRule[] {
  const condition = conditionRanks(styles)
  const placed: PlacedRule[] = []
  const place = (source: StyleSource, sourceRank: number, rules: readonly StyleRule[]) => {
    for (const rule of rules) placed.push({ source, rule, rank: [stateRank(rule.state), condition(rule), sourceRank, pseudoRank(rule.pseudo)] })
  }
  styles.classes.forEach((style, index) => place({ kind: 'class', id: style.id }, index, style.rules))
  const local = styles.local ?? {}
  localStyleNodes(styles).forEach(({ treeId, nodeId }, index) => place({ kind: 'local', treeId, nodeId }, styles.classes.length + index, local[treeId]![nodeId]!.rules))
  return placed.sort(compareRanks)
}

/**
 * What the editor previews: a breakpoint (null or absent: the base), a state, a pseudo-element, and the container
 * queries that hold (the editor knows the container's width).
 */
export interface StyleContext {
  breakpoint?: string | null | undefined
  /** The state previewed (or edited). The states that hold with it are `states`, else `IMPLIED_STATES`'. */
  state?: State | null | undefined
  /**
   * Every state that holds, as the browser would match them: `['focus', 'focus-visible']` for keyboard focus,
   * `['hover', 'active']` for a mouse press. Without it, `state` and the states it implies (`activeStates`).
   */
  states?: readonly State[] | undefined
  pseudo?: PseudoElement | null | undefined
  containers?: readonly string[] | undefined
}

/**
 * The states that hold with a state when nothing else is said: `:focus-visible` only ever matches a focused element,
 * and the usual `:active` is a pointer press over the element. A keyboard press (`active` with `focus`) or a disabled
 * element under the pointer (`disabled` with `hover`) is passed as `states`.
 */
export const IMPLIED_STATES: Readonly<Record<State, readonly State[]>> = {
  'hover': ['hover'],
  'focus': ['focus'],
  'focus-visible': ['focus', 'focus-visible'],
  'active': ['hover', 'active'],
  'checked': ['checked'],
  'disabled': ['disabled']
}

/** The states that hold in a context: its `states` (with its `state`), else its `state` and what that implies. */
export function activeStates(context: Pick<StyleContext, 'state' | 'states'>): State[] {
  const states = new Set<State>(context.states ?? (context.state ? IMPLIED_STATES[context.state] : []))
  if (context.state) states.add(context.state)
  return STATES.filter(state => states.has(state))
}

/**
 * Whether a rule applies in a context: the same pseudo-element; no state or one that holds (`activeStates`); the base
 * or a breakpoint at or before the context's in cascade order (desktop-first, a phone also gets the tablet's styles);
 * no container query or one that holds.
 */
export function ruleApplies(styles: StyleSheet, rule: StyleRule, context: StyleContext): boolean {
  if ((rule.pseudo ?? null) !== (context.pseudo ?? null)) return false
  if (rule.state !== undefined && !activeStates(context).includes(rule.state)) return false
  if (rule.container !== undefined && !(context.containers ?? []).includes(rule.container)) return false
  if (rule.breakpoint === undefined) return true
  if (!context.breakpoint) return false
  const order = breakpointsInOrder(styles).map(breakpoint => breakpoint.id)
  const at = order.indexOf(context.breakpoint)
  return at >= 0 && order.indexOf(rule.breakpoint) <= at
}
