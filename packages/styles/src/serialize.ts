import { STATE_SELECTORS, type Breakpoint, type BreakpointBase, type ContainerQuery, type PseudoElement, type State } from './model.ts'
import { propertySpec } from './properties.ts'
import {
  GENERIC_FONTS, type ClipPoint, type ClipRadius, type ClipValue, type ColorLike, type FilterFunction, type FluidValue, type GradientStop,
  type LengthValue, type SingleValue, type StyleValue, type TrackSize
} from './values.ts'

/*
 * Writing validated values, selectors and conditions as CSS. Everything here is built from typed parts; the only
 * text that reaches CSS is a font family name (letters, digits, spaces, dashes, quoted), a `content` string (every
 * character but letters, digits and spaces escaped), a grid area's name (lowercase letters, digits and dashes) and an
 * image address (checked again here).
 */

/** The attribute a renderer puts on a node with local styles (`localStyleKey`); the tree refuses it. */
export const LOCAL_STYLE_ATTRIBUTE = 'data-s'
/**
 * The attribute that picks a variable mode explicitly: on `<html>` for the page (`<html data-shade-mode="dark">`), or
 * on any element for the part of the page inside it (the editor previewing one section in light inside a dark page).
 */
export const MODE_ATTRIBUTE = 'data-shade-mode'

/** A number as CSS writes it: at most four decimals, no exponent, no leading zero (`.5`), no `-0`. */
export function formatNumber(value: number): string {
  const rounded = Math.round(value * 10_000) / 10_000
  if (rounded === 0) return '0'
  return String(rounded).replace(/^(-?)0\./, '$1.')
}

const length = (value: LengthValue) => `${formatNumber(value.value)}${value.unit}`

/**
 * `ident` as a CSS identifier: a leading digit (or a dash and a digit) escaped, as a class id may start with one, and
 * a lone dash (which is not an identifier) as the hex escape `\2d `. Only hex escapes, which `cssProblem` accepts.
 */
export function cssIdentifier(ident: string): string {
  if (/^[0-9]/.test(ident)) return `\\3${ident[0]} ${ident.slice(1)}`
  if (/^-[0-9]/.test(ident)) return `-\\3${ident[1]} ${ident.slice(2)}`
  if (ident === '-') return '\\2d '
  return ident
}

/** The selector of a class: `.card`. Elements carry the class id itself in their `class` attribute. */
export const classSelector = (id: string): string => `.${cssIdentifier(id)}`
/**
 * A tree id's short hook (32-bit FNV-1a, base 36): the same for a tree every publish, so the HTML and CSS agree.
 * `validateStyles` refuses two trees with one hook.
 */
export function treeHook(treeId: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < treeId.length; index++) {
    hash ^= treeId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/** What a renderer writes in `data-s` for a node with local styles: `3k9x0q:hero01` (`treeHook`, then the node id). */
export const localStyleKey = (treeId: string, nodeId: string): string => `${treeHook(treeId)}:${nodeId}`
/** The selector of a node's local styles: `[data-s="3k9x0q:hero01"]`. */
export const localSelector = (treeId: string, nodeId: string): string => `[${LOCAL_STYLE_ATTRIBUTE}="${localStyleKey(treeId, nodeId)}"]`
/** The name a container class's elements get as a query container: `c-card`. Always a valid identifier. */
export const containerName = (classId: string): string => `c-${classId}`

/**
 * A rule's full selector. A state is wrapped in `:where()`, so every selector this package writes has the same
 * specificity (one class or attribute, plus the pseudo-element) and the cascade is decided by order alone
 * (`cascade.ts`), which is what the origin rules follow.
 */
export function ruleSelector(base: string, state?: State, pseudo?: PseudoElement): string {
  return `${base}${state ? `:where(${STATE_SELECTORS[state]})` : ''}${pseudo ? `::${pseudo}` : ''}`
}

/** A breakpoint's media query: `@media (max-width:991px)` desktop-first, `@media (min-width:768px)` mobile-first. */
export function breakpointQuery(breakpoint: Breakpoint, base: BreakpointBase): string {
  return `@media (${base === 'desktop-first' ? 'max' : 'min'}-width:${breakpoint.width}px)`
}

/** A container query: `@container c-card (min-width:400px) and (max-width:799px)`. */
export function containerQuery(query: ContainerQuery): string {
  const parts = [
    query.minWidth === undefined ? null : `(min-width:${query.minWidth}px)`,
    query.maxWidth === undefined ? null : `(max-width:${query.maxWidth}px)`
  ].filter(Boolean)
  return `@container ${containerName(query.container)} ${parts.join(' and ')}`
}

/** A CSS string with every character but ASCII letters, digits and spaces written as a hex escape. */
export function cssString(text: string): string {
  let out = '"'
  for (const character of text) {
    out += /^[A-Za-z0-9 ]$/.test(character) ? character : `\\${character.codePointAt(0)!.toString(16)} `
  }
  return `${out}"`
}

/**
 * An image address that may stand in `url("…")`: a path on the site, or an http or https address with no quote,
 * parenthesis, backslash, space or control character, no dot segment, and no percent-escaped dot, slash or backslash
 * (which URL parsers read as a dot segment or a separator). Checked again on what `resolveMedia` gives, never trusted.
 */
const SAFE_IMAGE_URL = /^(?:\/(?!\/)|https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/|$))[A-Za-z0-9._~!$&*+,;=:@/%?#-]*$/
/** A dot segment (`/./`, `/../`), plain. */
export const DOT_SEGMENT = /(^|\/)\.\.?(\/|$)/
/** A percent-escaped dot, slash or backslash (`%2e`, `%2F`, `%5c`): a dot segment or a separator once decoded. */
export const ESCAPED_SEPARATOR = /%(?:2e|2f|5c)/i
export const isSafeImageUrl = (url: string): boolean => url.length <= 2000 && SAFE_IMAGE_URL.test(url) && !DOT_SEGMENT.test(url) && !ESCAPED_SEPARATOR.test(url)

/** Turns a media library id into the image's address when compiling; null when it doesn't exist. */
export type ResolveMedia = (mediaId: string) => string | null | undefined

export interface ValueContext {
  /** The viewport range fluid values grow over unless they name their own. */
  fluid: { minViewport: number, maxViewport: number }
  resolveMedia?: ResolveMedia | undefined
}

const ROOT_EM = 16
const toPixels = (value: LengthValue) => value.unit === 'rem' ? value.value * ROOT_EM : value.value

/**
 * A fluid value as `clamp()`: the line from (`minViewport`, `min`) to (`maxViewport`, `max`), written as
 * `intercept rem + slope vw`, held between the two ends. Works when the size shrinks with the viewport too.
 */
export function fluidCss(value: FluidValue, range: ValueContext['fluid']): string {
  const from = value.minViewport ?? range.minViewport
  const to = value.maxViewport ?? range.maxViewport
  const low = toPixels(value.min)
  const high = toPixels(value.max)
  if (low === high) return length(value.min)
  const slope = (high - low) / (to - from)
  const intercept = low - slope * from
  const vw = formatNumber(slope * 100)
  const preferred = `${formatNumber(intercept / ROOT_EM)}rem ${vw.startsWith('-') ? `- ${vw.slice(1)}` : `+ ${vw}`}vw`
  const [lower, upper] = low < high ? [value.min, value.max] : [value.max, value.min]
  return `clamp(${length(lower)},${preferred},${length(upper)})`
}

const colorLike = (value: ColorLike) => value.kind === 'var' ? `var(--${value.name})` : value.hex.toLowerCase()
/** A gradient's colour stops: each colour, at its percentage or length when it has one. */
const stops = (list: readonly GradientStop[]) => list.map(({ color, at }) =>
  `${colorLike(color)}${at === undefined ? '' : ` ${typeof at === 'number' ? `${formatNumber(at)}%` : length(at)}`}`).join(',')

function track(value: TrackSize): string {
  if (value.kind === 'minmax') return `minmax(${track(value.min)},${track(value.max)})`
  return value.kind === 'keyword' ? value.value : length(value)
}

/** A filter function: `blur(4px)`, `brightness(1.2)`, `hue-rotate(90deg)`, `drop-shadow(0 2px 4px #0003)`. */
function filterFunction(item: FilterFunction): string {
  switch (item.name) {
    case 'blur': return `blur(${length(item.radius)})`
    case 'hue-rotate': return `hue-rotate(${formatNumber(item.angle.value)}${item.angle.unit})`
    case 'drop-shadow': return `drop-shadow(${[length(item.x), length(item.y), item.blur ? length(item.blur) : null, colorLike(item.color)].filter(Boolean).join(' ')})`
    default: return `${item.name}(${formatNumber(item.amount)})`
  }
}

const point = (at: ClipPoint) => `${length(at.x)} ${length(at.y)}`
const clipRadius = (radius: ClipRadius) => typeof radius === 'string' ? radius : length(radius)

/** A clip shape: `inset(0 0 10% 0 round 8px)`, `circle(50% at 50% 50%)`, `ellipse(…)`, `polygon(0 0,100% 0,50% 100%)`. */
function clipCss(value: ClipValue): string {
  switch (value.shape) {
    case 'inset': return `inset(${[value.top, value.right, value.bottom, value.left].map(length).join(' ')}${value.round ? ` round ${length(value.round)}` : ''})`
    case 'circle':
    case 'ellipse': {
      const radii = value.shape === 'circle' ? [value.radius] : [value.rx, value.ry]
      // An ellipse takes both radii or neither, so a missing one is CSS's default, `closest-side`.
      const written = radii.some(Boolean) ? radii.map(radius => clipRadius(radius ?? 'closest-side')).join(' ') : ''
      const at = value.at ? `at ${point(value.at)}` : ''
      return `${value.shape}(${[written, at].filter(Boolean).join(' ')})`
    }
    case 'polygon': return `polygon(${value.points.map(point).join(',')})`
  }
}

/**
 * One validated value as CSS, or null when it can't be written (an image whose media no longer resolves). `property`
 * picks a list's separator.
 */
export function valueCss(value: StyleValue, property: string, context: ValueContext): string | null {
  if (value.kind === 'list') {
    const items = value.items.map(item => singleCss(item, context))
    if (items.includes(null)) return null
    return items.join(propertySpec(property)?.list?.separator ?? ' ')
  }
  return singleCss(value, context)
}

function singleCss(value: SingleValue, context: ValueContext): string | null {
  switch (value.kind) {
    case 'keyword': return value.value
    case 'length': return length(value)
    case 'number': return formatNumber(value.value)
    case 'angle':
    case 'time': return `${formatNumber(value.value)}${value.unit}`
    case 'color': return value.hex.toLowerCase()
    case 'var': return `var(--${value.name})`
    case 'fluid': return fluidCss(value, context.fluid)
    case 'font': return value.families.map(family => (GENERIC_FONTS as readonly string[]).includes(family) ? family : `"${family}"`).join(',')
    case 'shadow': return value.layers.map(layer => [
      layer.inset ? 'inset' : null, length(layer.x), length(layer.y),
      layer.blur || layer.spread ? length(layer.blur ?? { kind: 'length', value: 0, unit: 'px' }) : null,
      layer.spread ? length(layer.spread) : null, colorLike(layer.color)
    ].filter(Boolean).join(' ')).join(',')
    case 'image': {
      const url = 'mediaId' in value ? context.resolveMedia?.(value.mediaId) : value.path
      // A media library image's address comes from SHADE's own configuration, http on a developer's machine
      // (`http://localhost:3000/uploads`); a path an editor writes stays a path on the site (decision 0015).
      return typeof url === 'string' && isSafeImageUrl(url) && ('mediaId' in value || url.startsWith('/')) ? `url("${url}")` : null
    }
    case 'gradient': return `${value.repeating ? 'repeating-' : ''}linear-gradient(${formatNumber(value.angle)}deg,${stops(value.stops)})`
    case 'radial-gradient': {
      const ending = [value.shape, value.size].filter(Boolean).join(' ')
      const at = value.position ? `at ${formatNumber(value.position.x)}% ${formatNumber(value.position.y)}%` : ''
      const head = [ending, at].filter(Boolean).join(' ')
      return `${value.repeating ? 'repeating-' : ''}radial-gradient(${head ? `${head},` : ''}${stops(value.stops)})`
    }
    case 'calc': return `calc(${length(value.left)} ${value.operator} ${length(value.right)})`
    case 'tracks': {
      const tracks = value.tracks.map(track).join(' ')
      return value.repeat === undefined ? tracks : `repeat(${value.repeat},${tracks})`
    }
    case 'placement': {
      const start = value.start === undefined ? null : String(value.start)
      const end = value.span !== undefined ? `span ${value.span}` : value.end === undefined ? null : String(value.end)
      return start && end ? `${start}/${end}` : (start ?? end)!
    }
    case 'ratio': return `${formatNumber(value.width)}/${formatNumber(value.height)}`
    case 'string': return cssString(value.value)
    // Names are lowercase letters, digits and dashes (`AREA_NAME`), so they stand in a string as they are.
    case 'areas': return value.rows.map(row => `"${row.map(cell => cell ?? '.').join(' ')}"`).join(' ')
    case 'area': return value.name
    case 'filter': return value.functions.map(filterFunction).join(' ')
    case 'clip': return clipCss(value)
  }
}
