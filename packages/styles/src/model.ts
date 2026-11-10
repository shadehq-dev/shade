import type { StyleValue } from './values.ts'

/*
 * A site's styles, kept beside its node trees (decision 0015). The tree only names classes (an element's `classes`,
 * `@shadestack/tree`'s `ClassId`) and has node ids; everything about how they look is here, keyed by class id and node
 * id, the way Webstudio keeps style sources apart from instances. So the tree stays the structure only, and one class
 * can style elements on every page. Node ids are unique only within a tree, so local styles are keyed by the tree's id
 * (the page's, component's or template's record) and then the node's: a copied page, an import or a node given
 * another page's id never picks up that page's local styles.
 *
 * | Part          | What it is                                                                      |
 * | ------------- | ------------------------------------------------------------------------------- |
 * | `breakpoints` | widths where styles change, from a chosen base (desktop-first or mobile-first)  |
 * | `containers`  | container queries: a width range of a container class                          |
 * | `variables`   | colours, sizes, fonts, radii, shadows and numbers, in collections with modes    |
 * | `classes`     | named, reusable styles; their order in the list is their order in the cascade   |
 * | `local`       | one node's own styles, by tree id and node id, after every class                 |
 */

/**
 * The states a rule may be for, in cascade order (`cascade.ts`). Selectors are limited to these and the
 * pseudo-elements: no free selectors.
 */
export const STATES = ['hover', 'focus', 'focus-visible', 'active', 'checked', 'disabled'] as const
export type State = typeof STATES[number]

/**
 * What each state matches, as the compiler writes it inside `:where()`. `checked` holds for a checked checkbox or
 * radio (or a selected option) and for what holds one, such as the label around it: a choice styled as a button.
 */
export const STATE_SELECTORS: Readonly<Record<State, string>> = {
  'hover': ':hover',
  'focus': ':focus',
  'focus-visible': ':focus-visible',
  'active': ':active',
  'checked': ':checked,:has(:checked)',
  'disabled': ':disabled'
}

/** The pseudo-elements a rule may style. */
export const PSEUDO_ELEMENTS = ['before', 'after', 'placeholder', 'marker'] as const
export type PseudoElement = typeof PSEUDO_ELEMENTS[number]

/** The modes a variable collection may have. A `dark` mode applies under `prefers-color-scheme: dark`, and each under `data-shade-mode`. */
export const MODES = ['light', 'dark'] as const
export type Mode = typeof MODES[number]

/** The kinds of variable. */
export const VARIABLE_TYPES = ['color', 'size', 'font', 'radius', 'shadow', 'number'] as const
export type VariableType = typeof VARIABLE_TYPES[number]

/**
 * Where styles start: `desktop-first` styles the widest screens first and each breakpoint below a width
 * (`max-width`), `mobile-first` the narrowest first and each breakpoint from a width up (`min-width`).
 */
export type BreakpointBase = 'desktop-first' | 'mobile-first'

/** A width where styles change: `{ id: 'tablet', width: 991 }`. The base itself is not a breakpoint; it has no width. */
export interface Breakpoint {
  id: string
  /** What the editor shows. Never written to CSS. */
  label?: string | undefined
  /** In CSS pixels: `max-width` when desktop-first, `min-width` when mobile-first. */
  width: number
}

/**
 * A container query: rules under it apply when the nearest element with the `container` class is in this width
 * range. Container queries are on classes only: the class must be a container (`StyleClass.container`).
 */
export interface ContainerQuery {
  id: string
  label?: string | undefined
  /** The container class's id. */
  container: string
  minWidth?: number | undefined
  maxWidth?: number | undefined
}

/** A variable: a custom property `--<name>` with a value per mode of its collection. */
export interface Variable {
  name: string
  type: VariableType
  label?: string | undefined
  /** A value for the collection's default mode is required; another mode without one keeps the default's. */
  values: Partial<Record<Mode, StyleValue>>
}

/** Variables that switch modes together: the colours of a light and a dark theme, say. */
export interface VariableCollection {
  id: string
  label?: string | undefined
  /** The modes this collection has, its default first. A collection without `dark` looks the same in every mode. */
  modes: Mode[]
  variables: Variable[]
}

/** Declarations by CSS property, each from the allow-list (`properties.ts`) with a value of a kind it takes. */
export type Declarations = Record<string, StyleValue>

/**
 * Declarations for one context: a breakpoint (or the base, without one) or a container query, a state or none, an
 * element or one of its pseudo-elements. A style has at most one rule per context.
 */
export interface StyleRule {
  breakpoint?: string | undefined
  container?: string | undefined
  state?: State | undefined
  pseudo?: PseudoElement | undefined
  declarations: Declarations
}

/** A named, reusable class. Its `id` is what elements name in their `classes` and what their `class` attribute holds. */
export interface StyleClass {
  id: string
  /** What the editor shows (`Card`, `Button primary`). Never written to CSS. */
  name: string
  /** Makes elements with this class a query container (`container-type`), for container queries on it. */
  container?: 'inline-size' | 'size' | undefined
  rules: StyleRule[]
}

/** One node's own styles, after every class in the cascade. */
export interface LocalStyle {
  rules: StyleRule[]
}

export const STYLES_VERSION = 1

/** A site's styles. */
export interface StyleSheet {
  version: typeof STYLES_VERSION
  base: BreakpointBase
  breakpoints: Breakpoint[]
  containers?: ContainerQuery[] | undefined
  /** The viewport range fluid values grow over unless they name their own, in CSS pixels. Default 375–1440. */
  fluid?: { minViewport: number, maxViewport: number } | undefined
  variables: VariableCollection[]
  classes: StyleClass[]
  /** Local styles by tree id, then node id: `{ 'page-1': { hero01: { rules } } }`. */
  local?: Record<string, Record<string, LocalStyle>> | undefined
}

export const DEFAULT_FLUID_RANGE = { minViewport: 375, maxViewport: 1440 } as const

/** An empty sheet with the usual breakpoints, mobile-first (a new site's): tablet from 768 and desktop from 992. */
export function emptyStyleSheet(base: BreakpointBase = 'mobile-first'): StyleSheet {
  const breakpoints = base === 'desktop-first'
    ? [{ id: 'tablet', label: 'Tablet', width: 991 }, { id: 'mobile', label: 'Mobile', width: 767 }]
    : [{ id: 'tablet', label: 'Tablet', width: 768 }, { id: 'desktop', label: 'Desktop', width: 992 }]
  return { version: STYLES_VERSION, base, breakpoints, variables: [], classes: [] }
}
