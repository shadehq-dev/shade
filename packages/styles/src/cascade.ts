import { PSEUDO_ELEMENTS, STATES, type Breakpoint, type PseudoElement, type State, type StyleRule, type StyleSheet } from './model'

/*
 * The cascade, in one place: the order rules are written in (`compile.ts`) and the order the origin rules
 * (`origin.ts`) read them in are both `cascadeOrder`, so what the editor shows and what the browser does can't drift
 * apart. Every selector has the same specificity (`ruleSelector`), so this order alone decides which value wins:
 *
 * 1. **States**, outermost: rules without a state first, then hover, focus, focus-visible, active and disabled. A
 *    state wins over every breakpoint's stateless rule, as it would by specificity in hand-written CSS: a hover
 *    colour set at the base still shows on a phone where the phone's own colour is set without a state.
 * 2. **Conditions**: the base (no breakpoint), then each breakpoint in cascade order (widest first desktop-first,
 *    narrowest first mobile-first), then the container queries in their listed order.
 * 3. **Sources**: the classes in their listed order, then local styles: a node's own styles win over its classes
 *    in the same state and condition.
 * 4. Pseudo-elements last; they style other boxes, so their place only keeps the output stable.
 */

/** Where a rule comes from: a class (by id) or a node's local styles (by node id). */
export type StyleSource = { kind: 'class', id: string } | { kind: 'local', nodeId: string }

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

/** The node ids with local styles, in the order they are written (sorted, so the output is stable). */
export const localNodeIds = (styles: StyleSheet): string[] => Object.keys(styles.local ?? {}).sort()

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
  localNodeIds(styles).forEach((nodeId, index) => place({ kind: 'local', nodeId }, styles.classes.length + index, local[nodeId]!.rules))
  return placed.sort(compareRanks)
}

/**
 * What the editor previews: a breakpoint (null or absent: the base), a state, a pseudo-element, and the container
 * queries that hold (the editor knows the container's width).
 */
export interface StyleContext {
  breakpoint?: string | null | undefined
  state?: State | null | undefined
  pseudo?: PseudoElement | null | undefined
  containers?: readonly string[] | undefined
}

/**
 * Whether a rule applies in a context: the same pseudo-element; no state or the context's; the base or a breakpoint at
 * or before the context's in cascade order (desktop-first, a phone also gets the tablet's styles); no container query
 * or one that holds.
 */
export function ruleApplies(styles: StyleSheet, rule: StyleRule, context: StyleContext): boolean {
  if ((rule.pseudo ?? null) !== (context.pseudo ?? null)) return false
  if (rule.state !== undefined && rule.state !== context.state) return false
  if (rule.container !== undefined && !(context.containers ?? []).includes(rule.container)) return false
  if (rule.breakpoint === undefined) return true
  if (!context.breakpoint) return false
  const order = breakpointsInOrder(styles).map(breakpoint => breakpoint.id)
  const at = order.indexOf(context.breakpoint)
  return at >= 0 && order.indexOf(rule.breakpoint) <= at
}
