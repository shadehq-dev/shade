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
  type Declarations,
  type Mode,
  type PlacedRule,
  type Rgba,
  type State,
  type StyleContext,
  type StyleSheet,
  type StyleValue
} from '@shadecms/styles'
import { ancestors, knownBlank } from './branches'
import { isFocusable, isSet } from './content'
import { show, type RuleContext } from './context'
import { quote } from './report'
import type { RenderedElement } from './render'
import { literal, textIn } from './text'

/*
 * What the styles (decision 0062) decide about accessibility: the contrast of every text against its background, and
 * a visible focus style on every interactive element.
 *
 * **Contrast** (WCAG 1.4.3, AA): for each text on the rendered page, its colour and background are computed the way
 * the browser would, from the classes and local styles of the elements around it, through the same cascade
 * (`cascadeOrder`, `ruleApplies`) the compiler writes: the colour is inherited, the background is the first opaque
 * one going up, with see-through ones composited over it and the page's background below them all. It is computed:
 * - in **every mode** the styles have (light and dark), resolving variables per mode with `@shadecms/styles`' contrast
 *   helpers;
 * - at the base, at **every breakpoint** and under every container query;
 * - **on hover** (of the text and everything around it) and **on keyboard focus** of each focusable element around it,
 *   where their styles change something.
 * Large text (24px, or 18.66px bold; WCAG's definition) needs 3:1, other text 4.5:1. A font size the checker can't
 * turn into pixels (a viewport unit) counts as normal text, the stricter case, and a fluid size counts as its smallest.
 * Text over a background image can't be computed: a warning says so. Disabled controls are exempt, as WCAG has it.
 *
 * **Focus** (WCAG 2.4.7): an interactive element whose styles change on hover must change visibly on focus too (the
 * editor plan's rule: a designer who styles hover should style focus), and no style may take the focus outline away
 * (`outline-style: none`, `outline-width: 0`) without a focus style that shows something else.
 */

/** A breakpoint, a container query or the base: the conditions styles are computed under. */
interface Condition {
  context: StyleContext
  breakpoint?: string
  container?: string
  /** For messages: ` at the Tablet breakpoint`. */
  where: string
}

/** The UA stylesheet's heading sizes (in `em`) and the tags it makes bold. */
const UA_SIZES: Readonly<Record<string, number>> = { h1: 2, h2: 1.5, h3: 1.17, h4: 1, h5: 0.83, h6: 0.67 }
const UA_BOLD = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'th'])
const ROOT_PX = 16

const isKeyword = (value: StyleValue | undefined, ...keywords: string[]): boolean => value?.kind === 'keyword' && keywords.includes(value.value)
const INHERITING = ['inherit', 'unset', 'currentcolor']

/** The rules, declarations and conditions of one sheet, read for many elements. */
export class StyleIndex {
  readonly placed: PlacedRule[]
  readonly conditions: Condition[]
  readonly modes: Mode[]
  private readonly rules = new WeakMap<RenderedElement, PlacedRule[]>()
  private readonly computed = new WeakMap<RenderedElement, Map<string, ReadonlyMap<string, StyleValue>>>()

  constructor(readonly styles: StyleSheet) {
    this.placed = cascadeOrder(styles)
    this.modes = sheetModes(styles)
    this.conditions = [
      { context: {}, where: '' },
      ...breakpointsInOrder(styles).map(breakpoint => ({ context: { breakpoint: breakpoint.id }, breakpoint: breakpoint.id, where: ` at the ${breakpoint.label ?? breakpoint.id} breakpoint` })),
      ...(styles.containers ?? []).map(query => ({ context: { containers: [query.id] }, container: query.id, where: ` under the container query ${query.label ?? query.id}` }))
    ]
  }

  /** The rules of an element's classes and local styles, on the element itself (not its pseudo-elements). */
  rulesOf(element: RenderedElement): PlacedRule[] {
    let found = this.rules.get(element)
    if (!found) {
      const classes = new Set(element.classes)
      found = this.placed.filter(({ source, rule }) => rule.pseudo === undefined && (source.kind === 'class'
        ? classes.has(source.id)
        : element.local.some(([treeId, nodeId]) => treeId === source.treeId && nodeId === source.nodeId)))
      this.rules.set(element, found)
    }
    return found
  }

  /** The winning declarations of an element under a condition, with these states holding. */
  declarations(element: RenderedElement, condition: Condition, states: readonly State[]): ReadonlyMap<string, StyleValue> {
    const key = `${condition.breakpoint ?? ''}|${condition.container ?? ''}|${states.join(',')}`
    let byKey = this.computed.get(element)
    if (!byKey) this.computed.set(element, byKey = new Map())
    const known = byKey.get(key)
    if (known) return known
    const out = new Map<string, StyleValue>()
    const context: StyleContext = { ...condition.context, states }
    for (const { rule } of this.rulesOf(element)) {
      if (!ruleApplies(this.styles, rule, context)) continue
      for (const [property, value] of Object.entries(rule.declarations)) out.set(property, value)
    }
    byKey.set(key, out)
    return out
  }
}

/** The page's own colours: the options', else the theme's variables, else black on white. */
function pageColors(styles: StyleSheet, colors: { text?: ColorInput | undefined, background?: ColorInput | undefined } | undefined) {
  const variable = (name: string, fallback: string): ColorInput => findVariable(styles, name) ? { kind: 'var', name } : fallback
  return {
    text: colors?.text ?? variable('color-text', '#000000'),
    background: colors?.background ?? variable('color-background', '#ffffff')
  }
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 }

/** A length in pixels, given the parent's font size; null when it can't be known (a viewport unit, a keyword). */
function toPx(styles: StyleSheet, input: StyleValue, parent: number, mode: Mode): number | null {
  const value = input.kind === 'var' ? resolveValue(styles, input, mode).value : input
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

/** A background layer: an element's background colour (or image), and the layers of the elements around it. */
interface Layer {
  value: StyleValue | 'image'
  next: Layer | null
}

/**
 * What an element passes on to the text inside it, under one condition and set of states: the colour set nearest
 * above it, the font size and boldness per mode (null: a size that can't be turned into pixels), its background
 * layers with those around it, and whether it is hidden or exempt (a disabled control).
 */
interface Computed {
  color: ColorInput
  size: readonly (number | null)[]
  bold: readonly boolean[]
  background: Layer | null
  hidden: boolean
  invisible: boolean
  exempt: boolean
}

/** At most this many background layers are read for one text; past them its contrast can't be known. */
const MAX_LAYERS = 64

interface Variant {
  /** For the cache: none, hover, or focus on one element (by its place in document order). */
  key: string
  state?: 'hover' | 'focus-visible'
  states: (element: RenderedElement) => readonly State[]
}

const NONE: Variant = { key: '', states: () => [] }
const HOVER: Variant = { key: 'hover', state: 'hover', states: () => ['hover'] }
const FOCUS: readonly State[] = ['focus', 'focus-visible']

/** Disabled controls are exempt from contrast (WCAG: inactive user interface components). */
const DISABLES = new Set(['button', 'input', 'select', 'textarea', 'fieldset', 'optgroup', 'option'])

/**
 * The computed styles of the rendered page, inherited from the page down: each element is computed once per
 * condition and variant, from its own declarations and its parent's computed styles, so a text's colour, size and
 * background are read from its nearest element without walking every ancestor again.
 */
class Inheritance {
  private readonly cache = new WeakMap<RenderedElement, Map<string, Computed>>()
  private readonly root: Computed

  constructor(private readonly index: StyleIndex, colors: { text: ColorInput }) {
    this.root = { color: colors.text, size: index.modes.map(() => ROOT_PX), bold: index.modes.map(() => false), background: null, hidden: false, invisible: false, exempt: false }
  }

  of(element: RenderedElement | null, condition: number, variant: Variant): Computed {
    if (!element) return this.root
    const key = `${condition}|${variant.key}`
    let byKey = this.cache.get(element)
    if (!byKey) this.cache.set(element, byKey = new Map())
    const known = byKey.get(key)
    if (known) return known
    const parent = this.of(element.parent, condition, variant)
    const { styles, modes } = this.index
    const own = this.index.declarations(element, this.index.conditions[condition]!, variant.states(element))

    const color = own.get('color')
    const size = own.get('font-size')
    const weight = own.get('font-weight')
    const image = own.get('background-image')
    const background = own.get('background-color')
    const visibility = own.get('visibility')
    const ua = Object.hasOwn(UA_SIZES, element.tag) ? UA_SIZES[element.tag]! : null
    const computed: Computed = {
      color: !color || isKeyword(color, ...INHERITING) ? parent.color : isKeyword(color, 'initial') ? '#000000' : color,
      size: modes.map((mode, at) => {
        const above = parent.size[at]!
        if (above === null) return null
        if (size) return toPx(styles, size, above, mode)
        return ua === null ? above : above * ua
      }),
      bold: modes.map((mode, at) => {
        const value = weight?.kind === 'var' ? resolveValue(styles, weight, mode).value : weight
        if (value && !isKeyword(value, 'inherit', 'unset')) return value.kind === 'number' ? value.value >= 700 : isKeyword(value, 'bold', 'bolder')
        return UA_BOLD.has(element.tag) || parent.bold[at]!
      }),
      background: image && !isKeyword(image, 'none', 'initial', 'unset', 'inherit')
        ? { value: 'image', next: parent.background }
        : background && !isKeyword(background, 'inherit', 'initial', 'unset') ? { value: background, next: parent.background } : parent.background,
      hidden: parent.hidden || isKeyword(own.get('display'), 'none'),
      invisible: visibility && !isKeyword(visibility, 'inherit', 'unset') ? isKeyword(visibility, 'hidden', 'collapse') : parent.invisible,
      exempt: parent.exempt || element.tag === 'option' || (DISABLES.has(element.tag) && isSet(element, 'disabled'))
    }
    byKey.set(key, computed)
    return computed
  }
}

/** The background behind a text: its layers composited down to the page; `image` or null when it can't be known. */
function backgroundOf(styles: StyleSheet, layer: Layer | null, page: ColorInput, mode: Mode): Rgba | 'image' | null {
  const layers: Rgba[] = []
  let read = 0
  for (let at = layer; at; at = at.next) {
    if (at.value === 'image') return 'image'
    if (++read > MAX_LAYERS) return null
    const resolved = resolveColor(styles, at.value, mode)
    if (!resolved) return null
    if (resolved.a === 0) continue
    layers.push(resolved)
    if (resolved.a >= 1) break
  }
  const base = resolveColor(styles, page, mode)
  if (!base) return null
  let result = base.a < 1 ? composite(base, WHITE) : base
  for (const top of layers.reverse()) result = composite(top, result)
  return result
}

function checkContrast(context: RuleContext, index: StyleIndex, colors: { text: ColorInput, background: ColorInput }): void {
  const { page, reporter, languages } = context
  const { styles, modes } = index
  const inheritance = new Inheritance(index, colors)
  const hovers = (element: RenderedElement) => index.rulesOf(element).some(({ rule }) => rule.state === 'hover')
  // Keyboard focus on one focusable element whose styles change on focus: its own variant.
  const focusVariants = new Map<RenderedElement, Variant | null>()
  const focusOf = (element: RenderedElement): Variant | null => {
    if (focusVariants.has(element)) return focusVariants.get(element)!
    const changes = isFocusable(element) && index.rulesOf(element).some(({ rule }) => rule.state === 'focus' || rule.state === 'focus-visible')
    const variant: Variant | null = changes ? { key: `focus:${element.order}`, state: 'focus-visible', states: other => other === element ? FOCUS : [] } : null
    focusVariants.set(element, variant)
    return variant
  }

  for (const text of page.texts) {
    if (knownBlank(text)) continue
    if (inheritance.of(text.parent, 0, NONE).exempt) continue
    const chain = ancestors(text)
    const variants: Variant[] = [NONE, ...chain.some(hovers) ? [HOVER] : [], ...chain.map(focusOf).filter((variant): variant is Variant => variant !== null)]

    const worst = new Map<Mode, { ratio: number, required: number, condition: Condition, variant: Variant, large: boolean }>()
    let unknown: 'image' | 'color' | null = null
    index.conditions.forEach((condition, conditionAt) => {
      for (const variant of variants) {
        const computed = inheritance.of(text.parent, conditionAt, variant)
        if (computed.hidden || computed.invisible) continue
        modes.forEach((mode, modeAt) => {
          const background = backgroundOf(styles, computed.background, colors.background, mode)
          const foreground = resolveColor(styles, computed.color, mode)
          if (background === 'image') {
            unknown = 'image'
            return
          }
          if (!background || !foreground) {
            unknown ??= 'color'
            return
          }
          const size = computed.size[modeAt]
          const large = typeof size === 'number' && isLargeText(size, computed.bold[modeAt])
          const required = large ? WCAG_MINIMUMS.AA.largeText : WCAG_MINIMUMS.AA.text
          const ratio = contrastRatio(foreground, background)
          if (ratio >= required) return
          const known = worst.get(mode)
          if (!known || ratio / required < known.ratio / known.required) worst.set(mode, { ratio, required, condition, variant, large })
        })
      }
    })

    const shown = textIn(text.value, languages[0]!)
    const what = shown?.trim() ? `The text ${quote(shown)}` : 'This text'
    for (const [mode, found] of worst) {
      const ratio = Math.floor(found.ratio * 100) / 100
      const inMode = modes.length > 1 ? ` in ${mode} mode` : ''
      const state = found.variant.state === 'hover' ? ' on hover' : found.variant.state === 'focus-visible' ? ' on keyboard focus' : ''
      reporter.add('contrast', text, `${what} has a contrast of ${ratio}:1 with its background${inMode}${found.condition.where}${state}, below the ${found.required}:1 ${found.large ? 'large text' : 'text'} needs: make the text or its background darker or lighter`, {
        mode,
        ratio,
        required: found.required,
        ...(found.condition.breakpoint ? { breakpoint: found.condition.breakpoint } : {}),
        ...(found.condition.container ? { container: found.condition.container } : {}),
        ...(found.variant.state ? { state: found.variant.state } : {})
      })
    }
    if (unknown === 'image' && !worst.size) {
      reporter.add('contrast-unknown', text, `${what} stands on a background image, so its contrast can't be computed: check it by hand in every mode, or give the text a background colour`)
    } else if (unknown === 'color' && !worst.size) {
      reporter.add('contrast-unknown', text, `${what} has a colour or background the checker can't resolve (a missing variable, or currentcolor as a background), so its contrast can't be computed`)
    }
  }
}

/** Declarations that show focus. `outline: false` leaves the outline out, for what replaces a removed one. */
function showsChange(declarations: Declarations, options: { outline: boolean } = { outline: true }): boolean {
  return Object.entries(declarations).some(([property, value]) => {
    if (isKeyword(value, 'inherit', 'initial', 'unset')) return false
    if (property.startsWith('outline-')) {
      if (!options.outline || property === 'outline-offset') return false
      if (property === 'outline-style') return !isKeyword(value, 'none')
      if (property === 'outline-width') return !(value.kind === 'length' && value.value === 0)
      return true
    }
    if (property === 'box-shadow' || property === 'background-image' || property === 'text-decoration-line') return !isKeyword(value, 'none')
    return property === 'color' || property === 'background-color' || property.startsWith('text-decoration-')
      || /^border-(top|right|bottom|left)-(color|style|width)$/.test(property)
  })
}

const outlineRemoved = (declarations: ReadonlyMap<string, StyleValue>): boolean => {
  const style = declarations.get('outline-style')
  const width = declarations.get('outline-width')
  return isKeyword(style, 'none') || (width?.kind === 'length' && width.value === 0)
}

function checkFocus(context: RuleContext, index: StyleIndex): void {
  const { page, reporter } = context
  const focus: State[] = ['focus', 'focus-visible']
  for (const element of page.elements) {
    if (!isFocusable(element)) continue
    const rules = index.rulesOf(element)
    if (!rules.length) continue
    const what = element.tag === 'input' ? `<input type="${literal(element, 'type') ?? 'text'}">` : show(element.tag)
    const focusRules = rules.filter(({ rule }) => rule.state === 'focus' || rule.state === 'focus-visible')
    const hover = rules.some(({ rule }) => rule.state === 'hover' && Object.keys(rule.declarations).length > 0)
    if (hover && !focusRules.some(({ rule }) => showsChange(rule.declarations))) {
      reporter.add('focus-style', element, `This ${what} changes on hover but not on keyboard focus: give its class a focus-visible style (an outline, a shadow or a colour) so keyboard users see where they are`)
    }
    for (const condition of index.conditions) {
      if (!outlineRemoved(index.declarations(element, condition, focus))) continue
      const replaced = focusRules.some(({ rule }) => ruleApplies(index.styles, rule, { ...condition.context, states: focus }) && showsChange(rule.declarations, { outline: false }))
      if (replaced) continue
      reporter.add('focus-removed', element, `The styles take away this ${what}'s focus outline${condition.where} (outline none or 0) and show nothing else on focus: keep the outline, or give it a focus-visible style that shows focus another way`, condition.breakpoint ? { breakpoint: condition.breakpoint } : condition.container ? { container: condition.container } : {})
      break
    }
  }
}

export function checkStyles(context: RuleContext, styles: StyleSheet, colors: { text?: ColorInput | undefined, background?: ColorInput | undefined } | undefined): void {
  const index = new StyleIndex(styles)
  checkContrast(context, index, pageColors(styles, colors))
  checkFocus(context, index)
}
