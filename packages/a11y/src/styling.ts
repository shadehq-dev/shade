import {
  breakpointsInOrder,
  cascadeOrder,
  composite,
  contrastRatio,
  findVariable,
  isLargeText,
  resolveColor,
  resolveValue,
  ruleApplies,
  sheetModes,
  WCAG_MINIMUMS,
  type ColorInput,
  type GradientValue,
  type LengthValue,
  type Mode,
  type RadialGradientValue,
  type Rgba,
  type State,
  type StyleContext,
  type StyleRule,
  type StyleSheet,
  type StyleValue
} from '@shadestack/styles'
import { ancestors, knownBlank } from './branches.ts'
import { isFocusable, isSet } from './content.ts'
import { show, type RuleContext } from './context.ts'
import { quote } from './report.ts'
import type { RenderedElement, RenderedNode, RenderedText } from './render.ts'
import { literal, textIn } from './text.ts'

/*
 * What the styles (decision 0015) decide about accessibility: the contrast of every text against its background, and
 * a visible focus style on every interactive element.
 *
 * **Contrast** (WCAG 1.4.3, AA): for each text on the rendered page (and the text an input button or a filled-in
 * field shows), its colour and background are computed the way the browser would, from the classes and local styles
 * of the elements around it, through the same cascade (`cascadeOrder`, `ruleApplies`) the compiler writes: the colour
 * is inherited (`currentcolor` as a background is the text's own colour), the background is the first opaque one
 * going up, with see-through ones composited over it and the page's background below them all. It is computed:
 * - in **every mode** the styles have (light and dark), resolving variables per mode with `@shadestack/styles`' contrast
 *   helpers;
 * - at the base, at **every breakpoint** and under every container query that can hold there (a container of its
 *   class around the element);
 * - **on hover** (of the text and everything around it), **when checked** (a checkbox or radio and what holds one,
 *   such as a choice styled as a button) and **on keyboard focus** of each focusable element around it, where their
 *   styles change something.
 * A **gradient** (linear or radial, repeating or not) is read as its colours: its stops and points between them
 * (`GRADIENT_STEPS` per pair, fewer where a stop is see-through), each composited over what is below, and the worst
 * counts. Where the stops' places on the box can't be known (a stop at a length, a repeating gradient), every stretch
 * between two stops counts; a radial gradient's last colour, which fills the box beyond its ending shape, counts too.
 * When that would come to more than `MAX_BACKGROUNDS` colours, the background is unresolved before any is
 * composited. Text over a **background image** is checked against the colour below the image (what shows while it
 * loads, or when it doesn't), which must pass like any other, and a warning says to check the image itself by hand.
 * An **opacity** below 1 paints the element and what is inside it as one layer that shows at that opacity over what
 * is behind the element (`Fade`), so opacities around one another multiply; text faded out completely isn't checked.
 * A **filter**, backdrop filter or blend mode on the text or around it can't be computed: a warning to check it by
 * hand. A colour the checker can't resolve is a warning (decision 0016): its
 * contrast is checked by hand, and it never passes silently.
 * Large text (24px, or 18.66px bold; WCAG's definition) needs 3:1, other text 4.5:1. A font size the checker can't
 * turn into pixels (a viewport unit) counts as normal text, the stricter case, and a fluid size counts as its smallest.
 * Disabled controls are exempt, as WCAG has it. Texts that share their nearest element share its result, so the cost
 * is per element, not per text.
 *
 * **Focus** (WCAG 2.4.7): no style may take the focus outline away (`outline-style: none`, an `outline-width` of 0, a
 * transparent `outline-color`) without a focus style that shows something else (`focus-removed`, an error). An
 * interactive element whose styles change on hover, or that holds something whose styles change on hover (a card link
 * with a title that changes colour), should change visibly on focus too (the editor plan's rule: a designer who styles
 * hover should style focus); while the browser's focus ring stays, WCAG passes, so that is a warning (`focus-style`,
 * decision 0016).
 * A focus style counts only for what it changes and shows, compared with the same element without focus, in every
 * mode and under every condition: a transparent outline, a colour set to the one it already has, a border without a
 * style, a shadow with no colour, a gradient that shows only the colours already behind (or nothing: see-through), or
 * a text decoration set to its default (solid, auto, a link's underline) show nothing.
 */

/** A breakpoint, a container query or the base: the conditions styles are computed under. */
interface Condition {
  context: StyleContext
  breakpoint?: string
  container?: string
  /** For a container query: its container's class. */
  containerClass?: string
  /** For messages: ` at the Tablet breakpoint`. */
  where: string
}

/** The UA stylesheet's heading sizes (in `em`) and the tags it makes bold. */
const UA_SIZES: Readonly<Record<string, number>> = { h1: 2, h2: 1.5, h3: 1.17, h4: 1, h5: 0.83, h6: 0.67 }
const UA_BOLD = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'th'])
const ROOT_PX = 16

const isKeyword = (value: StyleValue | undefined, ...keywords: string[]): boolean => value?.kind === 'keyword' && keywords.includes(value.value)
const GLOBAL = ['inherit', 'initial', 'unset']
const INHERITING = ['inherit', 'unset', 'currentcolor']

interface IndexedRule {
  rule: StyleRule
  /** Its place in the cascade. */
  at: number
}

/** The rules, declarations and conditions of one sheet, read for many elements. */
export class StyleIndex {
  readonly conditions: Condition[]
  readonly modes: Mode[]
  /** The rules of each class and each local style (by `treeId nodeId`), in cascade order. */
  private readonly byClass = new Map<string, IndexedRule[]>()
  private readonly byLocal = new Map<string, IndexedRule[]>()
  private readonly containerClasses = new Set<string>()
  private readonly rules = new WeakMap<RenderedElement, IndexedRule[]>()
  private readonly computed = new WeakMap<RenderedElement, Map<string, ReadonlyMap<string, StyleValue>>>()
  private readonly above = new WeakMap<RenderedElement, ReadonlySet<string>>()
  private readonly applying = new WeakMap<StyleRule, Map<string, boolean>>()

  readonly styles: StyleSheet

  constructor(styles: StyleSheet) {
    this.styles = styles
    cascadeOrder(styles).forEach(({ source, rule }, at) => {
      if (rule.pseudo !== undefined) return
      const [map, key] = source.kind === 'class' ? [this.byClass, source.id] : [this.byLocal, localKey(source.treeId, source.nodeId)]
      let list = map.get(key)
      if (!list) map.set(key, list = [])
      list.push({ rule, at })
    })
    this.modes = sheetModes(styles)
    for (const query of styles.containers ?? []) this.containerClasses.add(query.container)
    this.conditions = [
      { context: {}, where: '' },
      ...breakpointsInOrder(styles).map(breakpoint => ({ context: { breakpoint: breakpoint.id }, breakpoint: breakpoint.id, where: ` at the ${breakpoint.label ?? breakpoint.id} breakpoint` })),
      ...(styles.containers ?? []).map(query => ({ context: { containers: [query.id] }, container: query.id, containerClass: query.container, where: ` under the container query ${query.label ?? query.id}` }))
    ]
  }

  /** The rules of an element's classes and local styles, on the element itself (not its pseudo-elements), in cascade order. */
  rulesOf(element: RenderedElement): readonly IndexedRule[] {
    let found = this.rules.get(element)
    if (!found) {
      const lists = [
        ...[...new Set(element.classes)].map(id => this.byClass.get(id)),
        ...element.local.map(([treeId, nodeId]) => this.byLocal.get(localKey(treeId, nodeId)))
      ].filter((list): list is IndexedRule[] => list !== undefined)
      found = lists.length === 1 ? lists[0]! : lists.flat().sort((a, b) => a.at - b.at)
      this.rules.set(element, found)
    }
    return found
  }

  /** The container classes on the elements around one (not on itself): the containers its container queries can ask. */
  containersAbove(element: RenderedElement): ReadonlySet<string> {
    let found = this.above.get(element)
    if (!found) {
      const parent = element.parent
      if (!parent) {
        found = EMPTY
      } else {
        const own = parent.classes.filter(id => this.containerClasses.has(id))
        const outer = this.containersAbove(parent)
        found = own.length ? new Set([...outer, ...own]) : outer
      }
      this.above.set(element, found)
    }
    return found
  }

  /** Whether a condition can hold for an element: a container query only inside a container of its class. */
  holds(element: RenderedElement, condition: number): boolean {
    const containerClass = this.conditions[condition]!.containerClass
    return containerClass === undefined || this.containersAbove(element).has(containerClass)
  }

  /** The winning declarations of an element under a condition, with these states holding. */
  declarations(element: RenderedElement, condition: number, states: readonly State[]): ReadonlyMap<string, StyleValue> {
    const at = this.holds(element, condition) ? condition : 0
    const key = `${at}|${states.join(',')}`
    let byKey = this.computed.get(element)
    if (!byKey) {
      byKey = new Map()
      this.computed.set(element, byKey)
    }
    const known = byKey.get(key)
    if (known) return known
    const out = new Map<string, StyleValue>()
    for (const { rule } of this.rulesOf(element)) {
      if (!this.applies(rule, at, states, key)) continue
      for (const [property, value] of Object.entries(rule.declarations)) out.set(property, value)
    }
    byKey.set(key, out)
    return out
  }

  /** `ruleApplies`, remembered per rule, condition and states: elements share their classes' rules. */
  private applies(rule: StyleRule, condition: number, states: readonly State[], key = `${condition}|${states.join(',')}`): boolean {
    let byKey = this.applying.get(rule)
    if (!byKey) {
      byKey = new Map()
      this.applying.set(rule, byKey)
    }
    let known = byKey.get(key)
    if (known === undefined) byKey.set(key, known = ruleApplies(this.styles, rule, { ...this.conditions[condition]!.context, states }))
    return known
  }

  /** Whether an element has a hover rule that sets something, under a condition (or under any, when null). */
  hovers(element: RenderedElement, condition: number | null): boolean {
    const at = condition === null ? null : this.holds(element, condition) ? condition : 0
    return this.rulesOf(element).some(({ rule }) => rule.state === 'hover' && Object.keys(rule.declarations).length > 0
      && (at === null || this.applies(rule, at, HOVERED)))
  }

  /** Whether an element has a checked rule that sets something, under any condition. */
  checks(element: RenderedElement): boolean {
    return this.rulesOf(element).some(({ rule }) => rule.state === 'checked' && Object.keys(rule.declarations).length > 0)
  }

  /** The first condition (that can hold for `element`) and mode for which `test` is true, or null. */
  find(element: RenderedElement, test: (condition: number, modeAt: number, mode: Mode) => boolean): { condition: Condition, mode: Mode } | null {
    for (let condition = 0; condition < this.conditions.length; condition++) {
      if (condition > 0 && !this.holds(element, condition)) continue
      for (let modeAt = 0; modeAt < this.modes.length; modeAt++) {
        if (test(condition, modeAt, this.modes[modeAt]!)) return { condition: this.conditions[condition]!, mode: this.modes[modeAt]! }
      }
    }
    return null
  }
}

const EMPTY: ReadonlySet<string> = new Set()
const HOVERED: readonly State[] = ['hover']
const localKey = (treeId: string, nodeId: string) => `${treeId}\u0000${nodeId}`

/** The page's own colours: the options', else the theme's variables, else black on white. */
function pageColors(styles: StyleSheet, colors: { text?: ColorInput | undefined, background?: ColorInput | undefined } | undefined) {
  const variable = (name: string, fallback: string): ColorInput => findVariable(styles, name) ? { kind: 'var', name } : fallback
  return {
    text: colors?.text ?? variable('color-text', '#000000'),
    background: colors?.background ?? variable('color-background', '#ffffff')
  }
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 }

/** Whether a colour value is `currentcolor` (directly or through a variable): only then is the text's colour needed. */
const isCurrent = (styles: StyleSheet, value: ColorInput, mode: Mode): boolean => {
  if (typeof value === 'string') return false
  const at = resolved(styles, value, mode)
  return !!at && isKeyword(at, 'currentcolor')
}

/** A value through its variables in `mode`, or null when it can't be resolved. */
const resolved = (styles: StyleSheet, value: StyleValue, mode: Mode): StyleValue | null => value.kind === 'var' ? resolveValue(styles, value, mode).value : value

/** A length in pixels, given the parent's font size; null when it can't be known (a viewport unit, a keyword). */
function toPx(styles: StyleSheet, input: StyleValue, parent: number, mode: Mode): number | null {
  const value = resolved(styles, input, mode)
  if (!value) return null
  switch (value.kind) {
    case 'length':
      switch (value.unit) {
        case 'px': return value.value
        case 'rem': return value.value * ROOT_PX
        case 'em': return value.value * parent
        case '%': return value.value / 100 * parent
        default: return null
      }
    case 'fluid': return toPx(styles, value.min, parent, mode)
    case 'keyword':
      if (value.value === 'inherit' || value.value === 'unset') return parent
      if (value.value === 'initial') return ROOT_PX
      return null
    default: return null
  }
}

/**
 * A colour value in `mode`: `currentcolor` (directly or through a variable) is `current`; null when it can't be
 * resolved.
 */
function colorIn(styles: StyleSheet, value: ColorInput, mode: Mode, current: Rgba | null): Rgba | null {
  if (typeof value !== 'string') {
    const at = resolved(styles, value, mode)
    if (at && isKeyword(at, 'currentcolor')) return current
  }
  return resolveColor(styles, value, mode)
}

/** Points read between two opaque gradient stops, besides the stops: the worst colour may lie between them. */
export const GRADIENT_STEPS = 8
/** Points read between two stops when one is see-through: each is composited over every colour below, so fewer. */
export const SEE_THROUGH_STEPS = 4
/** The most background colours kept for one element (gradients over gradients multiply them); past it, unresolved. */
export const MAX_BACKGROUNDS = 256

const mix = (a: Rgba, b: Rgba, t: number): Rgba => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a + (b.a - a.a) * t })

/**
 * Where each stop sits, in percent, after CSS's fix-up: a first stop without a place is at 0 and a last one at 100,
 * a place before an earlier stop's is moved up to it, and stops without a place are spread evenly between their
 * neighbours.
 */
function stopPlaces(at: readonly (number | undefined)[]): number[] {
  const places: (number | undefined)[] = [...at]
  if (places[0] === undefined) places[0] = 0
  if (places[places.length - 1] === undefined) places[places.length - 1] = 100
  let highest = -Infinity
  for (let index = 0; index < places.length; index++) {
    if (places[index] === undefined) continue
    highest = Math.max(highest, places[index]!)
    places[index] = highest
  }
  for (let index = 1; index < places.length; index++) {
    if (places[index] !== undefined) continue
    let next = index
    while (places[next] === undefined) next++
    const from = places[index - 1]!
    const to = places[next]!
    for (let gap = index; gap < next; gap++) places[gap] = from + (to - from) * (gap - index + 1) / (next - index + 1)
  }
  return places as number[]
}

/**
 * The colours a gradient shows on its box (0 to 100%): each stretch between two stops that covers some of the box,
 * read at its ends and `GRADIENT_STEPS` (or `SEE_THROUGH_STEPS`) points along it, and the first and last stop's
 * colours where they fill the box's ends. A stop with no width (at the same place as its neighbours, or outside the
 * box) shows nothing, so an invisible extra stop doesn't count as a change.
 */
function gradientColors(stops: readonly Rgba[], at: readonly (number | undefined)[]): Rgba[] {
  if (stops.length < 2) return [...stops]
  const places = stopPlaces(at)
  const out: Rgba[] = []
  if (places[0]! > 0) out.push(stops[0]!)
  for (let index = 1; index < stops.length; index++) {
    const lo = places[index - 1]!
    const hi = places[index]!
    const from = Math.max(lo, 0)
    const to = Math.min(hi, 100)
    if (to <= from) continue
    const start = (from - lo) / (hi - lo)
    const end = (to - lo) / (hi - lo)
    const steps = stops[index - 1]!.a < 1 || stops[index]!.a < 1 ? SEE_THROUGH_STEPS : GRADIENT_STEPS
    for (let step = 0; step <= steps; step++) out.push(mix(stops[index - 1]!, stops[index]!, start + (end - start) * step / steps))
  }
  if (places[places.length - 1]! < 100) out.push(stops[stops.length - 1]!)
  return out
}

/** A stop's place in pixels (a root em and an em as 16), to tell when a stretch between two stops has no width. */
const stopPixels = (at: LengthValue) => at.unit === 'px' ? at.value : at.value * ROOT_PX

/**
 * The colours of a gradient whose stops' places on the box can't be known (a stop at a length, a repeating
 * gradient): every stop, and the points along each stretch between two of them that has a width. A stretch has none
 * when its second stop is at or before the first, both as percentages or both as lengths.
 */
function everyStretch(stops: readonly Rgba[], at: readonly (number | LengthValue | undefined)[]): Rgba[] {
  const out: Rgba[] = [...stops]
  for (let index = 1; index < stops.length; index++) {
    const from = at[index - 1]
    const to = at[index]
    const flat = typeof from === 'number' && typeof to === 'number'
      ? to <= from
      : typeof from === 'object' && typeof to === 'object' && stopPixels(to) <= stopPixels(from)
    if (flat) continue
    const steps = stops[index - 1]!.a < 1 || stops[index]!.a < 1 ? SEE_THROUGH_STEPS : GRADIENT_STEPS
    for (let step = 1; step < steps; step++) out.push(mix(stops[index - 1]!, stops[index]!, step / steps))
  }
  return out
}

/** The colours a linear or radial gradient shows on its box, its stops resolved to `stops`. */
function gradientValueColors(value: GradientValue | RadialGradientValue, stops: readonly Rgba[]): Rgba[] {
  const at = value.stops.map(stop => stop.at)
  if (value.repeating || at.some(place => typeof place === 'object')) return everyStretch(stops, at)
  const colors = gradientColors(stops, at as (number | undefined)[])
  // A radial gradient's last colour fills the box beyond its ending shape (the corners, for a closest-side circle).
  return value.kind === 'radial-gradient' ? [...colors, stops.at(-1)!] : colors
}

const colorKey = (color: Rgba) => `${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)},${Math.round(color.a * 255)}`

/**
 * The colours `top` (one colour, or a gradient's) shows over each of `below`, deduped, or null when that is more than
 * `MAX_BACKGROUNDS`. The work is bounded before it is done: an opaque colour covers what is below it, a see-through
 * one is composited over each colour below, and when that comes to more than `MAX_BACKGROUNDS` composites the result
 * is unresolved without compositing any; while compositing, it stops at the cap.
 */
function paintOver(top: readonly Rgba[], below: readonly Rgba[]): Rgba[] | null {
  let work = 0
  for (const color of top) work += color.a >= 1 ? 1 : below.length
  if (work > MAX_BACKGROUNDS) return null
  const seen = new Map<string, Rgba>()
  for (const color of top) {
    for (const shown of color.a >= 1 ? [color] : color.a === 0 ? below : below.map(under => composite(color, under))) {
      seen.set(colorKey(shown), shown)
      if (seen.size > MAX_BACKGROUNDS) return null
    }
  }
  return [...seen.values()]
}

/**
 * An element with an opacity below 1 around a text: what is inside it is painted as one layer, then shown at `alpha`
 * over `below`, the colours behind that element (null: they can't be resolved).
 */
interface Fade {
  alpha: number
  below: readonly Rgba[] | null
}

/** What one element is in one mode: its text colour, the colours behind it, its font size and weight. */
interface InMode {
  /** Null: it can't be resolved. */
  color: Rgba | null
  /**
   * The colours that may be behind its text (one, or a gradient's), or null when they can't be resolved: opaque, or
   * inside a fade the layer's own, see-through where the layer shows what is below it.
   */
  background: readonly Rgba[] | null
  /** The fades around it, outermost first: none when nothing around it has an opacity below 1. */
  fades: readonly Fade[]
  /** Whether a background image stands behind it, over `background` (its colour below the image). */
  image: boolean
  /** Null: a size that can't be turned into pixels. */
  size: number | null
  bold: boolean
}

/** What an element passes on to the text inside it, under one condition and set of states. */
interface Computed {
  modes: readonly InMode[]
  hidden: boolean
  invisible: boolean
  exempt: boolean
  /** A filter, backdrop filter or blend mode on it or around it: its colours can't be computed. */
  effects: boolean
}

interface Variant {
  /** For the cache: none, hover, or focus on one element (by its place in document order). */
  key: string
  state?: 'hover' | 'checked' | 'focus-visible'
  /** For focus: the focused element. Only it and what is inside it can differ from no focus. */
  target?: RenderedElement
  states: (element: RenderedElement) => readonly State[]
}

const NONE: Variant = { key: '', states: () => [] }
const HOVER: Variant = { key: 'hover', state: 'hover', states: () => ['hover'] }
/** Checked: every element at once, as hover is, so a label around a checked radio and the radio both are. */
const CHECKED: Variant = { key: 'checked', state: 'checked', states: () => ['checked'] }
const FOCUS: readonly State[] = ['focus', 'focus-visible']
const focusOn = (target: RenderedElement): Variant => ({ key: `focus:${target.order}`, state: 'focus-visible', target, states: other => other === target ? FOCUS : [] })

/** Disabled controls are exempt from contrast (WCAG: inactive user interface components). */
const DISABLES = new Set(['button', 'input', 'select', 'textarea', 'fieldset', 'optgroup', 'option'])

const sameColor = (a: Rgba | null, b: Rgba | null): boolean => a === b || (!!a && !!b && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a)
const sameColors = (a: readonly Rgba[] | null, b: readonly Rgba[] | null): boolean => a === b || (!!a && !!b && a.length === b.length && a.every((color, at) => sameColor(color, b[at]!)))
const sameFades = (a: readonly Fade[], b: readonly Fade[]): boolean => a === b || (a.length === b.length && a.every((fade, at) => fade.alpha === b[at]!.alpha && sameColors(fade.below, b[at]!.below)))

/** Whether two computed results are the same in everything a text inherits. */
const sameComputed = (a: Computed, b: Computed): boolean => a.hidden === b.hidden && a.invisible === b.invisible && a.exempt === b.exempt && a.effects === b.effects
  && a.modes.every((mode, at) => {
    const other = b.modes[at]!
    return sameColor(mode.color, other.color) && sameColors(mode.background, other.background) && sameFades(mode.fades, other.fades) && mode.image === other.image && mode.size === other.size && mode.bold === other.bold
  })

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, a: 0 }
/** The properties that change how an element's colours show in ways the checker doesn't compute. */
const EFFECTS = ['filter', 'backdrop-filter', 'mix-blend-mode']

/** An element's opacity in `mode` (1 when none is set), or null when it can't be resolved. */
function opacityIn(styles: StyleSheet, value: StyleValue | undefined, mode: Mode): number | null {
  if (!value || isKeyword(value, 'initial', 'unset')) return 1
  const amount = resolved(styles, value, mode)
  return amount?.kind === 'number' ? Math.min(1, Math.max(0, amount.value)) : null
}

/**
 * The colour pairs a text shows: its colour and the background next to it, as they reach the screen through every fade
 * around it (each layer composited at its opacity over what is below it), deduped; null when they can't be resolved
 * or would be more than `MAX_BACKGROUNDS`, none when a fade hides the text completely.
 */
function shownPairs(style: InMode): { text: Rgba, background: Rgba }[] | null {
  const { color, background } = style
  if (!color || !background) return null
  let pairs = background.map(below => ({ text: color.a < 1 ? composite(color, below) : color, background: below }))
  for (let at = style.fades.length - 1; at >= 0; at--) {
    const { alpha, below } = style.fades[at]!
    if (!below) return null
    if (alpha === 0) return []
    const seen = new Map<string, { text: Rgba, background: Rgba }>()
    for (const pair of pairs) {
      for (const under of below) {
        const shown = { text: composite({ ...pair.text, a: pair.text.a * alpha }, under), background: composite({ ...pair.background, a: pair.background.a * alpha }, under) }
        seen.set(`${colorKey(shown.text)}|${colorKey(shown.background)}`, shown)
        if (seen.size > MAX_BACKGROUNDS) return null
      }
    }
    pairs = [...seen.values()]
  }
  return pairs
}

/** The last document order inside a list of rendered nodes (every branch), or -1. */
function lastOrder(nodes: readonly RenderedNode[], ends: WeakMap<RenderedElement, number>): number {
  let last = -1
  for (const node of nodes) {
    const inside = node.kind === 'element'
      ? endOf(node, ends)
      : node.kind === 'if'
        ? Math.max(lastOrder(node.then, ends), lastOrder(node.else, ends))
        : node.kind === 'each' ? Math.max(lastOrder(node.items, ends), lastOrder(node.empty, ends)) : -1
    last = Math.max(last, node.order, inside)
  }
  return last
}

/** The last document order inside an element: what is inside it is the orders after its own, up to this one. */
function endOf(element: RenderedElement, ends: WeakMap<RenderedElement, number>): number {
  let end = ends.get(element)
  if (end === undefined) ends.set(element, end = Math.max(element.order, lastOrder(element.children, ends)))
  return end
}

/**
 * The computed styles of the rendered page, inherited from the page down: each element is computed once per
 * condition and variant, from its own declarations and its parent's computed styles, so a text's colour, size and
 * background are read from its nearest element without walking every ancestor again.
 *
 * Keyboard focus on one element can't change anything outside it: under a focus variant, an element that is neither
 * the focused one nor inside it is as without focus, and so is everything inside the focused one when its focus
 * changes nothing it passes on. Only what can differ is computed again, so a deep tree of focusable elements costs
 * one computation per focused element, not one per element above it.
 */
class Inheritance {
  private readonly cache = new WeakMap<RenderedElement, Map<string, Computed>>()
  private readonly ends = new WeakMap<RenderedElement, number>()
  readonly root: Computed

  private readonly index: StyleIndex

  constructor(index: StyleIndex, colors: { text: ColorInput, background: ColorInput }) {
    this.index = index
    const { styles, modes } = index
    this.root = {
      modes: modes.map((mode) => {
        const base = resolveColor(styles, colors.background, mode)
        return {
          color: resolveColor(styles, colors.text, mode),
          background: base ? [base.a < 1 ? composite(base, WHITE) : base] : null,
          fades: [],
          image: false,
          size: ROOT_PX,
          bold: false
        }
      }),
      hidden: false,
      invisible: false,
      exempt: false,
      effects: false
    }
  }

  of(element: RenderedElement | null, condition: number, variant: Variant): Computed {
    if (!element) return this.root
    // A container query that can't hold here: the element is as at the base (so is everything around it).
    if (!this.index.holds(element, condition)) return this.of(element, 0, variant)
    const target = variant.target
    if (target && element !== target) {
      const outside = element.order <= target.order || element.order > endOf(target, this.ends)
      if (outside || this.of(target, condition, variant) === this.of(target, condition, NONE)) return this.of(element, condition, NONE)
    }
    const key = `${condition}|${variant.key}`
    let byKey = this.cache.get(element)
    if (!byKey) {
      byKey = new Map()
      this.cache.set(element, byKey)
    }
    const known = byKey.get(key)
    if (known) return known
    const parent = this.of(element.parent, condition, variant)
    const { styles, modes } = this.index
    const own = this.index.declarations(element, condition, variant.states(element))

    const color = own.get('color')
    const size = own.get('font-size')
    const weight = own.get('font-weight')
    const image = own.get('background-image')
    const background = own.get('background-color')
    const visibility = own.get('visibility')
    const opacity = own.get('opacity')
    const ua = Object.hasOwn(UA_SIZES, element.tag) ? UA_SIZES[element.tag]! : null
    const computed: Computed = {
      modes: modes.map((mode, at): InMode => {
        const above = parent.modes[at]!
        const ink = !color || isKeyword(color, ...INHERITING) ? above.color : isKeyword(color, 'initial') ? { r: 0, g: 0, b: 0, a: 1 } : colorIn(styles, color, mode, above.color)
        // An opacity below 1 paints the element and what is inside it as one layer, starting see-through, which then
        // shows at that opacity over what is behind the element.
        let behind = above.background
        let fades = above.fades
        const alpha = opacityIn(styles, opacity, mode)
        if (alpha === null) {
          behind = null
        } else if (alpha < 1) {
          fades = [...fades, { alpha, below: behind }]
          behind = behind && [TRANSPARENT]
        }
        // The background: its colour (`currentcolor`: the text's own), then its image or gradient over it.
        let covered = above.image
        if (background && !isKeyword(background, ...GLOBAL)) {
          const fill = colorIn(styles, background, mode, ink)
          behind = fill && behind ? paintOver([fill], behind) : null
          if (fill && fill.a >= 1) covered = false
        }
        if (image && !isKeyword(image, 'none', ...GLOBAL)) {
          const value = resolved(styles, image, mode)
          if (value?.kind === 'gradient' || value?.kind === 'radial-gradient') {
            const stops = value.stops.map(stop => colorIn(styles, stop.color, mode, ink))
            if (stops.some(stop => stop === null) || !behind) {
              behind = null
            } else {
              behind = paintOver(gradientValueColors(value, stops as Rgba[]), behind)
              if ((stops as Rgba[]).every(stop => stop.a >= 1)) covered = false
            }
          } else if (value?.kind === 'image') {
            covered = true
          } else {
            behind = null
          }
        }
        const sizeValue = above.size === null ? null : size ? toPx(styles, size, above.size, mode) : ua === null ? above.size : above.size * ua
        const weightValue = weight ? resolved(styles, weight, mode) : null
        const bold = weightValue && !isKeyword(weightValue, 'inherit', 'unset')
          ? weightValue.kind === 'number' ? weightValue.value >= 700 : isKeyword(weightValue, 'bold', 'bolder')
          : UA_BOLD.has(element.tag) || above.bold
        return { color: ink, background: behind, fades, image: covered, size: sizeValue, bold }
      }),
      hidden: parent.hidden || isKeyword(own.get('display'), 'none'),
      invisible: visibility && !isKeyword(visibility, 'inherit', 'unset') ? isKeyword(visibility, 'hidden', 'collapse') : parent.invisible,
      exempt: parent.exempt || element.tag === 'option' || (DISABLES.has(element.tag) && isSet(element, 'disabled')),
      effects: parent.effects || EFFECTS.some((property) => {
        const value = own.get(property)
        return !!value && !isKeyword(value, 'none', 'normal', ...GLOBAL)
      })
    }
    // The same as without the variant: the base result itself, so what is inside it can tell it changed nothing.
    const base = variant === NONE ? null : this.of(element, condition, NONE)
    const result = base && sameComputed(base, computed) ? base : computed
    byKey.set(key, result)
    return result
  }
}

/** Input types that show their value as text: buttons, and fields when they are filled in. */
const BUTTON_INPUTS = new Set(['submit', 'reset', 'button'])
const TEXT_INPUTS = new Set(['text', 'email', 'search', 'tel', 'url', 'number', 'password'])

/** What a text holder shows, for the message; null when nothing (blank), undefined when it can't be known. */
function shownBy(holder: RenderedText | RenderedElement, context: RuleContext): string | null | undefined {
  const language = context.languages[0]!
  if (holder.kind === 'text') {
    if (knownBlank(holder)) return null
    return textIn(holder.value, language) ?? undefined
  }
  const type = literal(holder, 'type') ?? 'text'
  const value = holder.attributes.get('value')
  if (!value) return BUTTON_INPUTS.has(type) && type !== 'button' ? (type === 'submit' ? 'Submit' : 'Reset') : null
  const text = textIn(value, language)
  return text === null ? undefined : text.trim() ? text : null
}

/** The inputs whose value shows as text: input buttons, and text fields with a value. */
function textInputs(context: RuleContext): RenderedElement[] {
  return context.page.elements.filter((element) => {
    if (element.synthetic || element.tag !== 'input') return false
    const type = literal(element, 'type') ?? 'text'
    return BUTTON_INPUTS.has(type) || (TEXT_INPUTS.has(type) && element.attributes.has('value'))
  })
}

interface Worst {
  ratio: number
  required: number
  condition: Condition
  variant: Variant
  large: boolean
  image: boolean
}

/** The contrast found for the texts of one element: the worst per mode, and whether some can't be computed. */
interface Verdict {
  worst: Map<Mode, Worst>
  image: boolean
  unresolved: boolean
  /** Under a filter, backdrop filter or blend mode. */
  effects: boolean
}

function checkContrast(context: RuleContext, index: StyleIndex, inheritance: Inheritance, focusable: (element: RenderedElement) => Variant | null): void {
  const { page, reporter } = context
  const { modes } = index
  // Whether an element or one around it has a hover rule, and the focus variants of the focusable elements around it.
  const hoverAround = new WeakMap<RenderedElement, boolean>()
  const hovered = (element: RenderedElement | null): boolean => {
    if (!element) return false
    let known = hoverAround.get(element)
    if (known === undefined) hoverAround.set(element, known = index.hovers(element, null) || hovered(element.parent))
    return known
  }
  const checkedAround = new WeakMap<RenderedElement, boolean>()
  const checked = (element: RenderedElement | null): boolean => {
    if (!element) return false
    let known = checkedAround.get(element)
    if (known === undefined) checkedAround.set(element, known = index.checks(element) || checked(element.parent))
    return known
  }
  const focusAround = new WeakMap<RenderedElement, readonly Variant[]>()
  const focuses = (element: RenderedElement | null): readonly Variant[] => {
    if (!element) return []
    let known = focusAround.get(element)
    if (!known) {
      const own = focusable(element)
      const outer = focuses(element.parent)
      known = own ? [own, ...outer] : outer
      focusAround.set(element, known)
    }
    return known
  }

  const verdicts = new Map<RenderedElement | null, Verdict | null>()
  const verdictOf = (element: RenderedElement | null): Verdict | null => {
    if (verdicts.has(element)) return verdicts.get(element)!
    let verdict: Verdict | null = null
    if (!inheritance.of(element, 0, NONE).exempt) {
      verdict = { worst: new Map(), image: false, unresolved: false, effects: false }
      const variants: Variant[] = [NONE, ...hovered(element) ? [HOVER] : [], ...checked(element) ? [CHECKED] : [], ...focuses(element)]
      index.conditions.forEach((condition, conditionAt) => {
        // A container query that can't hold here is the base, already read; at the page's top only the base is.
        if (conditionAt > 0 && (!element || !index.holds(element, conditionAt))) return
        const base = inheritance.of(element, conditionAt, NONE)
        for (const variant of variants) {
          const computed = inheritance.of(element, conditionAt, variant)
          // A variant that changes nothing here was read with the base.
          if ((variant !== NONE && computed === base) || computed.hidden || computed.invisible) continue
          if (computed.effects) {
            verdict!.effects = true
            continue
          }
          modes.forEach((mode, modeAt) => {
            const style = computed.modes[modeAt]!
            const pairs = shownPairs(style)
            if (!pairs) {
              verdict!.unresolved = true
              return
            }
            if (!pairs.length) return
            if (style.image) verdict!.image = true
            const large = style.size !== null && isLargeText(style.size, style.bold)
            const required = large ? WCAG_MINIMUMS.AA.largeText : WCAG_MINIMUMS.AA.text
            let ratio = Infinity
            for (const pair of pairs) ratio = Math.min(ratio, contrastRatio(pair.text, pair.background))
            if (ratio >= required) return
            const known = verdict!.worst.get(mode)
            if (!known || ratio / required < known.ratio / known.required) verdict!.worst.set(mode, { ratio, required, condition, variant, large, image: style.image })
          })
        }
      })
    }
    verdicts.set(element, verdict)
    return verdict
  }

  const holders: (RenderedText | RenderedElement)[] = [...page.texts, ...textInputs(context)].sort((a, b) => a.order - b.order)
  for (const holder of holders) {
    const shown = shownBy(holder, context)
    if (shown === null) continue
    const verdict = verdictOf(holder.kind === 'text' ? holder.parent : holder)
    if (!verdict) continue
    const what = holder.kind === 'element'
      ? `The text${shown?.trim() ? ` ${quote(shown)}` : ''} of this <input type="${literal(holder, 'type') ?? 'text'}">`
      : shown?.trim() ? `The text ${quote(shown)}` : 'This text'
    for (const [mode, found] of verdict.worst) {
      const ratio = Math.floor(found.ratio * 100) / 100
      const inMode = modes.length > 1 ? ` in ${mode} mode` : ''
      const state = found.variant.state === 'hover' ? ' on hover' : found.variant.state === 'checked' ? ' when checked' : found.variant.state === 'focus-visible' ? ' on keyboard focus' : ''
      const below = found.image ? ' (the colour below its background image, which shows while the image loads or when it doesn\'t)' : ''
      reporter.add('contrast', holder, `${what} has a contrast of ${ratio}:1 with its background${below}${inMode}${found.condition.where}${state}, below the ${found.required}:1 ${found.large ? 'large text' : 'text'} needs: make the text or its background darker or lighter`, {
        mode,
        ratio,
        required: found.required,
        ...(found.condition.breakpoint ? { breakpoint: found.condition.breakpoint } : {}),
        ...(found.condition.container ? { container: found.condition.container } : {}),
        ...(found.variant.state ? { state: found.variant.state } : {})
      })
    }
    if (verdict.unresolved) {
      reporter.add('contrast-unresolved', holder, `${what} has a colour or background the checker can't resolve in every mode (a variable that comes to no colour, an opacity that comes to no number, or too many see-through gradients over one another), so its contrast can't be computed: give it colours the styles resolve`)
    }
    if (verdict.effects) {
      reporter.add('contrast-unresolved', holder, `${what} is under a filter, backdrop filter or blend mode, which change how its colours show, so its contrast can't be computed: check it by hand in every mode`)
    }
    if (verdict.image && !verdict.worst.size) {
      reporter.add('contrast-unknown', holder, `${what} stands on a background image: its colour below the image passes, but check the text over the image by hand in every mode, or give the text a background colour of its own`)
    }
  }
}

/** Whether two colours look different: a channel changes by at least `MIN_CHANGE` of 255, or the opacity by a tenth. */
export const MIN_CHANGE = 16
const differ = (a: Rgba | null, b: Rgba | null): boolean => !!a && !!b && (Math.abs(a.r - b.r) >= MIN_CHANGE || Math.abs(a.g - b.g) >= MIN_CHANGE || Math.abs(a.b - b.b) >= MIN_CHANGE || Math.abs(a.a - b.a) >= 0.1)

/** A value written the same way whatever the order of its keys (a keyword as its word), to compare declarations. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (record.kind === 'keyword' && typeof record.value === 'string') return `keyword:${record.value}`
    return `{${Object.keys(record).filter(key => record[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/** What a property is when no style sets it, for the properties a focus style may set to it and show nothing. */
const DEFAULTS: Readonly<Record<string, string>> = {
  'text-decoration-style': 'keyword:solid',
  'text-decoration-thickness': 'keyword:auto'
}

/** A declared value, normalised: unset, `initial` and `unset` are the property's default where it has one. */
function declared(declarations: ReadonlyMap<string, StyleValue>, property: string): string {
  const value = declarations.get(property)
  const fallback = Object.hasOwn(DEFAULTS, property) ? DEFAULTS[property]! : null
  if (fallback !== null && (!value || isKeyword(value, 'initial', 'unset'))) return fallback
  return canonical(value)
}

/** Whether each colour of `a` is near one of `b`, and each of `b` near one of `a`: the same background to the eye. */
function sameBackground(a: readonly Rgba[], b: readonly Rgba[]): boolean {
  const near = (color: Rgba, list: readonly Rgba[]) => list.some(other => !differ(color, other))
  return a.every(color => near(color, b)) && b.every(color => near(color, a))
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const

/** A width in pixels in `mode`: keywords are 1 to 5px, an unknown length (a viewport unit) counts as more than 0. */
function widthOf(styles: StyleSheet, value: StyleValue | undefined, mode: Mode, fallback: number): number {
  if (!value || isKeyword(value, ...GLOBAL)) return fallback
  const at = resolved(styles, value, mode)
  if (!at) return 0
  if (at.kind === 'keyword') return at.value === 'thin' ? 1 : at.value === 'thick' ? 5 : 3
  if (at.kind === 'length') return at.value === 0 ? 0 : at.value
  return 1
}

/**
 * An element without and with keyboard focus, in one mode under one condition: its winning declarations, and its
 * computed text colour and background (which inherit and composite).
 */
interface FocusLook {
  base: ReadonlyMap<string, StyleValue>
  focused: ReadonlyMap<string, StyleValue>
  /** Computed when something needs them (they inherit and composite, so they cost more than the declarations). */
  colors: () => { base: InMode, focused: InMode }
}

/** The declarations that can change an element's computed text colour or background. */
const COLORING = ['color', 'background-color', 'background-image']

/** Whether the focus outline shows, in `mode`: a style other than none, a width above 0, a colour that isn't transparent. */
function outlineShows(styles: StyleSheet, declarations: ReadonlyMap<string, StyleValue>, mode: Mode, ink: () => Rgba | null): boolean {
  const style = declarations.get('outline-style')
  if (isKeyword(style, 'none')) return false
  if (widthOf(styles, declarations.get('outline-width'), mode, 3) === 0) return false
  const color = declarations.get('outline-color')
  if (color && !isKeyword(color, ...GLOBAL)) {
    const resolvedColor = colorIn(styles, color, mode, isCurrent(styles, color, mode) ? ink() : null)
    if (!resolvedColor || resolvedColor.a === 0) return false
  }
  return true
}

/**
 * Whether an element's focus styles change something that shows, compared with the element without focus.
 * `outline: false` leaves the outline out (for what replaces a removed one).
 */
function focusShows(styles: StyleSheet, element: RenderedElement, look: FocusLook, mode: Mode, options: { outline: boolean }): boolean {
  const { base, focused } = look
  const ink = () => look.colors().focused.color
  const differs = (property: string) => declared(base, property) !== declared(focused, property)
  // What inherits and composites: the text colour and the background behind it (a gradient counts only for the
  // colours it shows over what was behind). They can differ only where a colour or background is declared otherwise.
  if (COLORING.some(differs)) {
    const colors = look.colors()
    if (differ(colors.base.color, colors.focused.color)) return true
    const before = colors.base.background
    const after = colors.focused.background
    if (before && after && !sameBackground(before, after)) return true
    const image = focused.get('background-image')
    if (differs('background-image') && image && resolved(styles, image, mode)?.kind === 'image') return true
  }
  const changed = (property: string) => differs(property) && !isKeyword(focused.get(property), ...GLOBAL)
  if (options.outline && ['outline-style', 'outline-width', 'outline-color'].some(changed) && outlineShows(styles, focused, mode, ink)) return true
  if (changed('box-shadow')) {
    const value = focused.get('box-shadow')
    const shadow = value ? resolved(styles, value, mode) : null
    if (shadow?.kind === 'shadow' && shadow.layers.some((layer) => {
      const color = colorIn(styles, layer.color, mode, isCurrent(styles, layer.color, mode) ? ink() : null)
      const extent = [layer.x, layer.y, layer.blur, layer.spread].some(length => length !== undefined && length.value !== 0)
      return !!color && color.a > 0 && extent
    })) return true
  }
  for (const side of SIDES) {
    if (![`border-${side}-style`, `border-${side}-width`, `border-${side}-color`].some(changed)) continue
    const style = focused.get(`border-${side}-style`)
    if (!style || isKeyword(style, 'none', ...GLOBAL)) continue
    if (widthOf(styles, focused.get(`border-${side}-width`), mode, 3) === 0) continue
    const colorValue = focused.get(`border-${side}-color`)
    const color = colorValue && !isKeyword(colorValue, ...GLOBAL) ? colorIn(styles, colorValue, mode, isCurrent(styles, colorValue, mode) ? ink() : null) : ink()
    if (color && color.a > 0) return true
  }
  // An underline that comes or goes (a link has one unless its styles take it away), or one that changes.
  const line = (declarations: ReadonlyMap<string, StyleValue>) => {
    const value = declarations.get('text-decoration-line')
    return value && !isKeyword(value, ...GLOBAL) ? canonical(value) : element.tag === 'a' ? 'keyword:underline' : 'keyword:none'
  }
  if (line(base) !== line(focused)) return true
  if (line(focused) !== 'keyword:none' && ['text-decoration-style', 'text-decoration-thickness'].some(changed)) return true
  if (line(focused) !== 'keyword:none' && changed('text-decoration-color')) {
    const value = focused.get('text-decoration-color')!
    const prior = base.get('text-decoration-color')
    const colors = look.colors()
    const now = colorIn(styles, value, mode, colors.focused.color)
    const was = prior && !isKeyword(prior, ...GLOBAL) ? colorIn(styles, prior, mode, colors.base.color) : colors.base.color
    if (differ(now, was)) return true
  }
  return false
}

/** Whether the outline is taken away in `mode`: `outline-style: none`, a width of 0 or a transparent colour. */
const outlineRemoved = (styles: StyleSheet, declarations: ReadonlyMap<string, StyleValue>, mode: Mode, ink: () => Rgba | null): boolean =>
  ['outline-style', 'outline-width', 'outline-color'].some(property => declarations.has(property)) && !outlineShows(styles, declarations, mode, ink)

/** The most elements inside one focusable element whose hover styles are read for it. */
const MAX_HOVER_INSIDE = 8

function checkFocus(context: RuleContext, index: StyleIndex, inheritance: Inheritance): void {
  const { page, reporter } = context
  const { styles, modes } = index

  // Elements with a hover style inside a focusable one (a card link whose title changes colour): the focusable one
  // must show focus, as the styles can't style its child on its focus.
  const hoverInside = new Map<RenderedElement, RenderedElement[]>()
  for (const element of page.elements) {
    if (element.synthetic || isFocusable(element) || !index.hovers(element, null)) continue
    const control = ancestors(element).find(isFocusable)
    if (!control) continue
    const list = hoverInside.get(control) ?? []
    if (list.length < MAX_HOVER_INSIDE) list.push(element)
    hoverInside.set(control, list)
  }

  for (const element of page.elements) {
    if (!isFocusable(element)) continue
    const inside = hoverInside.get(element) ?? []
    if (!index.rulesOf(element).length && !inside.length) continue
    const what = element.tag === 'input' ? `<input type="${literal(element, 'type') ?? 'text'}">` : show(element.tag)
    const focus = focusOn(element)
    const look = (condition: number, modeAt: number): FocusLook => {
      let colors: { base: InMode, focused: InMode } | undefined
      return {
        base: index.declarations(element, condition, []),
        focused: index.declarations(element, condition, FOCUS),
        colors: () => colors ??= { base: inheritance.of(element, condition, NONE).modes[modeAt]!, focused: inheritance.of(element, condition, focus).modes[modeAt]! }
      }
    }

    // A hover style (its own, or of something inside) needs a focus style that shows, wherever the hover style holds.
    const missing = index.find(element, (condition, modeAt, mode) =>
      (index.hovers(element, condition) || inside.some(child => index.hovers(child, condition)))
      && !focusShows(styles, element, look(condition, modeAt), mode, { outline: true }))
    if (missing) {
      const { condition, mode } = missing
      const where = `${modes.length > 1 ? ` in ${mode} mode` : ''}${condition.where}`
      const message = index.hovers(element, null)
        ? `This ${what} changes on hover but shows nothing on keyboard focus${where}: give its class a focus-visible style that shows (an outline, a shadow, or a colour that differs) so keyboard users see where they are`
        : `Something inside this ${what} changes on hover, but the ${what} shows nothing on keyboard focus${where}: give the ${what}'s class a focus-visible style that shows (an outline, a shadow, or a colour that differs)`
      reporter.add('focus-style', element, message, { mode, ...(condition.breakpoint ? { breakpoint: condition.breakpoint } : condition.container ? { container: condition.container } : {}) })
    }

    // No style takes the focus outline away without something else showing focus.
    const removed = index.find(element, (condition, modeAt, mode) => {
      const current = look(condition, modeAt)
      return outlineRemoved(styles, current.focused, mode, () => current.colors().focused.color) && !focusShows(styles, element, current, mode, { outline: false })
    })
    if (removed) {
      const { condition, mode } = removed
      reporter.add('focus-removed', element, `The styles take away this ${what}'s focus outline${modes.length > 1 ? ` in ${mode} mode` : ''}${condition.where} (outline none, 0 or transparent) and show nothing else on focus: keep the outline, or give it a focus-visible style that shows focus another way`, { mode, ...(condition.breakpoint ? { breakpoint: condition.breakpoint } : condition.container ? { container: condition.container } : {}) })
    }
  }
}

export function checkStyles(context: RuleContext, styles: StyleSheet, colors: { text?: ColorInput | undefined, background?: ColorInput | undefined } | undefined): void {
  const index = new StyleIndex(styles)
  const inheritance = new Inheritance(index, pageColors(styles, colors))
  // Keyboard focus on one focusable element whose styles change on focus: its own variant.
  const variants = new WeakMap<RenderedElement, Variant | null>()
  const focusable = (element: RenderedElement): Variant | null => {
    let variant = variants.get(element)
    if (variant === undefined) {
      const changes = isFocusable(element) && index.rulesOf(element).some(({ rule }) => rule.state === 'focus' || rule.state === 'focus-visible')
      variants.set(element, variant = changes ? focusOn(element) : null)
    }
    return variant
  }
  checkContrast(context, index, inheritance, focusable)
  checkFocus(context, index, inheritance)
}
