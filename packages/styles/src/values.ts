/*
 * Typed CSS values. No value is ever free text: each is a tagged object the compiler writes out itself, so nothing an
 * editor types can close a declaration, a rule or the `<style>` element, load a stylesheet or run an expression.
 * Which kinds, units and keywords a property takes is the allow-list's (`properties.ts`).
 */

/** Units for lengths. `%` and `fr` are only allowed where a property says so. */
export const LENGTH_UNITS = ['px', 'rem', 'em', 'ch', 'ex', 'vw', 'vh', 'svh', 'lvh', 'dvh', 'vmin', 'vmax', 'cqi', 'cqb', '%', 'fr'] as const
export type LengthUnit = typeof LENGTH_UNITS[number]

/** Lengths without percentages or fractions: what a size variable and most sizes take. */
export const ABSOLUTE_UNITS = ['px', 'rem', 'em', 'ch', 'ex', 'vw', 'vh', 'svh', 'lvh', 'dvh', 'vmin', 'vmax', 'cqi', 'cqb'] as const satisfies readonly LengthUnit[]
/** The units a fluid value's ends may use: pixels or root ems, which the compiler can convert between. */
export const FLUID_UNITS = ['px', 'rem'] as const satisfies readonly LengthUnit[]

export const ANGLE_UNITS = ['deg', 'turn'] as const
export const TIME_UNITS = ['ms', 's'] as const

/** The generic font families and system names written without quotes; every other family is quoted. */
export const GENERIC_FONTS = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', '-apple-system', 'BlinkMacSystemFont'] as const

/** A font family name: letters, digits, spaces, dashes and underscores. The compiler quotes it. */
export const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,62}$/

export interface LengthValue { kind: 'length', value: number, unit: LengthUnit }
export interface NumberValue { kind: 'number', value: number }
export interface AngleValue { kind: 'angle', value: number, unit: typeof ANGLE_UNITS[number] }
export interface TimeValue { kind: 'time', value: number, unit: typeof TIME_UNITS[number] }
/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`; written in lowercase. */
export interface ColorValue { kind: 'color', hex: string }
/** One of the property's keywords (`flex`, `center`, `none`), or `inherit`, `initial` or `unset`. */
export interface KeywordValue { kind: 'keyword', value: string }
/** A reference to a defined variable of a type the property takes: `var(--color-primary)`. */
export interface VarValue { kind: 'var', name: string }
/**
 * A size that grows with the viewport: `min` at `minViewport` pixels wide and below, `max` at `maxViewport` and above,
 * linear in between. Compiled to `clamp()`. Without the viewports, the sheet's `fluid` range is used.
 */
export interface FluidValue {
  kind: 'fluid'
  min: LengthValue
  max: LengthValue
  minViewport?: number | undefined
  maxViewport?: number | undefined
}
/** A font stack, most preferred first: `["Inter", "system-ui", "sans-serif"]`. */
export interface FontValue { kind: 'font', families: string[] }
/** A colour in a shadow or gradient: a colour or a colour variable. */
export type ColorLike = ColorValue | VarValue
export interface ShadowLayer {
  x: LengthValue
  y: LengthValue
  blur?: LengthValue | undefined
  spread?: LengthValue | undefined
  color: ColorLike
  inset?: boolean | undefined
}
/** One or more shadows (`box-shadow`, a shadow variable). */
export interface ShadowValue { kind: 'shadow', layers: ShadowLayer[] }
/**
 * A background image: a media library image (its address resolved by the compiler's `resolveMedia`) or a path on
 * the site. Never another host, a `data:` or a `javascript:` address.
 */
export type ImageValue = { kind: 'image', mediaId: string } | { kind: 'image', path: string }
/** The units a gradient's colour stop may sit at besides a percentage: `radial-gradient(#e5e5e5 1px, #0000 1px)`. */
export const STOP_UNITS = ['px', 'rem', 'em'] as const satisfies readonly LengthUnit[]
/**
 * A gradient's colour stop: a colour, at an optional place on the gradient line, a percentage (`50`) or a length in
 * `STOP_UNITS`. Without one, CSS spreads the stops evenly.
 */
export interface GradientStop { color: ColorLike, at?: number | LengthValue | undefined }
/**
 * A linear gradient: an angle in degrees and its colour stops. `repeating`: the stops repeat along the line
 * (`repeating-linear-gradient`), stripes with stops at lengths.
 */
export interface GradientValue {
  kind: 'gradient'
  angle: number
  stops: GradientStop[]
  repeating?: boolean | undefined
}
export const RADIAL_SHAPES = ['circle', 'ellipse'] as const
/** How far a radial gradient's ending shape reaches: to the box's closest or farthest side or corner. */
export const RADIAL_SIZES = ['closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'] as const
/**
 * A radial gradient: its shape (CSS's default an ellipse), how far it reaches (the farthest corner), its centre in
 * percentages of the box from the top left (the middle, `{ x: 50, y: 50 }`), and its colour stops from the centre out.
 * `repeating`: the stops repeat outwards (`repeating-radial-gradient`), rings.
 */
export interface RadialGradientValue {
  kind: 'radial-gradient'
  shape?: typeof RADIAL_SHAPES[number] | undefined
  size?: typeof RADIAL_SIZES[number] | undefined
  position?: { x: number, y: number } | undefined
  stops: GradientStop[]
  repeating?: boolean | undefined
}
/**
 * A length that adds or subtracts two lengths, in any of the units the property takes, mixed:
 * `calc(100% - 96px)`. The browser keeps the result in the property's range (a width below 0 is 0).
 */
export interface CalcValue {
  kind: 'calc'
  left: LengthValue
  operator: '+' | '-'
  right: LengthValue
}
/** A grid track size: a length (`fr` allowed), a keyword (`auto`, `min-content`, `max-content`) or `minmax()`. */
export type TrackSize = LengthValue | KeywordValue | { kind: 'minmax', min: LengthValue | KeywordValue, max: LengthValue | KeywordValue }
/** Grid tracks: `1fr 2fr`, or `repeat(auto-fit, minmax(16rem, 1fr))` with `repeat`. */
export interface TracksValue {
  kind: 'tracks'
  repeat?: number | 'auto-fill' | 'auto-fit' | undefined
  tracks: TrackSize[]
}
/** Where a grid item stands: from line `start` to line `end`, or spanning `span` tracks (from `start`). */
export interface PlacementValue { kind: 'placement', start?: number | undefined, end?: number | undefined, span?: number | undefined }
/** An aspect ratio: `16 / 9`. */
export interface RatioValue { kind: 'ratio', width: number, height: number }
/** A pseudo-element's `content`: written as a CSS string with every character but letters, digits and spaces escaped. */
export interface StringValue { kind: 'string', value: string }
/**
 * A grid's named areas, row by row (`grid-template-areas`): each cell an area's name (`AREA_NAME`), or null for an
 * empty cell (written `.`). Every row has as many cells, and each name's cells form one rectangle.
 */
export interface AreasValue { kind: 'areas', rows: (string | null)[][] }
/** The named grid area an item stands in (`grid-area: header`): a name from its grid's `grid-template-areas`. */
export interface AreaValue { kind: 'area', name: string }
/** A grid area's name: lowercase letters, digits and dashes, starting with a letter. */
export const AREA_NAME = /^[a-z][a-z0-9-]{0,31}$/
/** Names CSS reads as keywords where an area's name stands (`grid-area: auto`), so never an area's. */
export const RESERVED_AREA_NAMES = ['auto', 'span', 'none', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default'] as const

/**
 * The filter functions that take an amount: a number where 1 is CSS's 100% (`brightness(1.2)`). `grayscale`, `invert`,
 * `opacity` and `sepia` go up to 1; `brightness`, `contrast` and `saturate` up to `MAX_FILTER_AMOUNT`.
 */
export const FILTER_AMOUNTS = ['brightness', 'contrast', 'grayscale', 'invert', 'opacity', 'saturate', 'sepia'] as const
export const MAX_FILTER_AMOUNT = 10
/** The units a filter's blur, and a drop shadow's blur, may use. */
export const BLUR_UNITS = ['px', 'rem', 'em'] as const satisfies readonly LengthUnit[]
/** One function of a filter (`filter`, `backdrop-filter`). A drop shadow has no spread and is never inset. */
export type FilterFunction
  = | { name: 'blur', radius: LengthValue }
    | { name: typeof FILTER_AMOUNTS[number], amount: number }
    | { name: 'hue-rotate', angle: AngleValue }
    | { name: 'drop-shadow', x: LengthValue, y: LengthValue, blur?: LengthValue | undefined, color: ColorLike }
/** Filter functions, applied in their order: `blur(4px) brightness(1.2)`. */
export interface FilterValue { kind: 'filter', functions: FilterFunction[] }

/** How far a `circle()` or `ellipse()` reaches when no length says: to the box's closest or farthest side. */
export const CLIP_RADII = ['closest-side', 'farthest-side'] as const
export type ClipRadius = LengthValue | typeof CLIP_RADII[number]
/** A point of a clip shape, from the box's top left: across, then down. */
export interface ClipPoint { x: LengthValue, y: LengthValue }
/**
 * A shape that clips an element (`clip-path`): `inset()` with its four sides and rounded corners, `circle()` and
 * `ellipse()` with their radii and centre (`at`, CSS's default the middle), or `polygon()` through its points.
 */
export type ClipValue
  = | { kind: 'clip', shape: 'inset', top: LengthValue, right: LengthValue, bottom: LengthValue, left: LengthValue, round?: LengthValue | undefined }
    | { kind: 'clip', shape: 'circle', radius?: ClipRadius | undefined, at?: ClipPoint | undefined }
    | { kind: 'clip', shape: 'ellipse', rx?: ClipRadius | undefined, ry?: ClipRadius | undefined, at?: ClipPoint | undefined }
    | { kind: 'clip', shape: 'polygon', points: ClipPoint[] }
export const CLIP_SHAPES = ['inset', 'circle', 'ellipse', 'polygon'] as const

/** Several values of the property's kinds, where it takes a list (`translate`, `transition-property`). */
export interface ListValue { kind: 'list', items: SingleValue[] }

export type SingleValue
  = | LengthValue | NumberValue | AngleValue | TimeValue | ColorValue | KeywordValue | VarValue | FluidValue | FontValue
    | ShadowValue | ImageValue | GradientValue | RadialGradientValue | CalcValue | TracksValue | PlacementValue | RatioValue
    | StringValue | AreasValue | AreaValue | FilterValue | ClipValue

/** Every value a declaration may hold. */
export type StyleValue = SingleValue | ListValue
export type ValueKind = StyleValue['kind']

/** Keywords every property takes. */
export const GLOBAL_KEYWORDS = ['inherit', 'initial', 'unset'] as const

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`. */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

/** The largest number (in absolute value) a value may hold, so it is never written with an exponent. */
export const MAX_NUMBER = 100_000

/** Shorthands for writing values in code and tests. */
export const px = (value: number): LengthValue => ({ kind: 'length', value, unit: 'px' })
export const rem = (value: number): LengthValue => ({ kind: 'length', value, unit: 'rem' })
export const length = (value: number, unit: LengthUnit): LengthValue => ({ kind: 'length', value, unit })
export const num = (value: number): NumberValue => ({ kind: 'number', value })
export const hex = (value: string): ColorValue => ({ kind: 'color', hex: value })
export const keyword = (value: string): KeywordValue => ({ kind: 'keyword', value })
export const ref = (name: string): VarValue => ({ kind: 'var', name })
