import { emptyStyleSheet, type BreakpointBase, type StyleSheet, type Variable, type VariableCollection } from './model'
import { LIMITS } from './limits'
import { FONT_FAMILY, GENERIC_FONTS, type FontValue, type LengthValue, type StyleValue } from './values'

/*
 * Today's theme (decision 0015: the theme's tokens in the settings, `shade/blocks/theme.ts` turning them into CSS
 * variables) becomes the default variables of a site's styles: "theme first, client CSS on top" becomes "variables
 * first, classes on top". Every token keeps the custom property it has today (`--color-primary`, `--text-lg`,
 * `--space-4`, `--radius`, `--container`), so the old blocks' CSS reads the same values while both exist. A test
 * compares the two against `themeToCssVariables`, so they can't drift apart.
 *
 * The shape is written here rather than imported, so this package depends on nothing; it is the settings'
 * `ThemeTokens` (`shade/features/settings/shared/theme.ts`), already validated by its schema.
 *
 * Two things don't carry over, and `themeWarnings` says so for a theme: its web fonts (`webFonts`: their `@font-face`
 * rules stay the theme's, written by `fontFacesCss`, as the compiler writes no at-rule but `@media` and `@container`),
 * and a font family the styles can't name (one that isn't letters, digits, spaces, dashes and underscores).
 */

/** The theme's colours, in the light look or the dark one. */
export interface ThemeColorsInput {
  primary: string
  primaryContrast: string
  secondary: string
  accent: string
  background: string
  surface: string
  text: string
  muted: string
  border: string
}

export interface ThemeInput {
  colors: ThemeColorsInput
  /** The colours in dark mode, if the site has one: then the collection has a `dark` mode. */
  darkColors?: ThemeColorsInput | null | undefined
  fonts: { heading: string, body: string, mono: string }
  typeScale: { base: number, ratio: number }
  spacingUnit: number
  radius: number
  containerWidth: number
  /** The theme's web fonts: not variables; their `@font-face` rules stay the theme's (`fontFacesCss`). */
  webFonts?: readonly { family: string }[] | undefined
}

/** The type scale's steps and their power of the ratio. Core's theme CSS (`themeToCssVariables`) reads this scale too. */
export const THEME_TEXT_STEPS = { 'xs': -2, 'sm': -1, 'base': 0, 'lg': 1, 'xl': 2, '2xl': 3, '3xl': 4, '4xl': 5, '5xl': 6 } as const
/** The spacing steps: `--space-N` is N spacing units. Core's theme CSS reads these too. */
export const THEME_SPACE_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32] as const

const round = (value: number, decimals = 4) => Math.round(value * 10 ** decimals) / 10 ** decimals
const rem = (px: number): LengthValue => ({ kind: 'length', value: round(px / 16), unit: 'rem' })

/** A font stack read into a typed value, with the families left out of it. */
export interface FontStackReading {
  font: FontValue
  /** Families that aren't plain family names, or past the eighth; `sans-serif` stands in when none is left. */
  dropped: string[]
}

/**
 * A theme font stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`) as a typed font value: each family
 * unquoted, and any that isn't a plain family name (or past `LIMITS.fontFamilies`) left out and listed in `dropped`.
 */
export function readFontStack(stack: string): FontStackReading {
  const named = stack.split(',')
    .map(family => family.trim().replace(/^(["'])(.*)\1$/, '$2').trim())
    .filter(family => family.length > 0)
  const readable = named.filter(family => FONT_FAMILY.test(family) || (GENERIC_FONTS as readonly string[]).includes(family))
  const families = readable.slice(0, LIMITS.fontFamilies)
  const dropped = [...named.filter(family => !readable.includes(family)), ...readable.slice(LIMITS.fontFamilies)]
  return { font: { kind: 'font', families: families.length ? families : ['sans-serif'] }, dropped }
}

/** A theme font stack as a typed font value (`readFontStack` without what it left out). */
export function parseFontStack(stack: string): FontValue {
  return readFontStack(stack).font
}

/** Something of a theme that the default variables don't carry over. */
export interface ThemeWarning {
  /** The token: `fonts.heading`, `webFonts`. */
  token: string
  message: string
}

/** What of `theme` the default variables leave out: font families they can't name, and the web fonts. */
export function themeWarnings(theme: ThemeInput): ThemeWarning[] {
  const warnings: ThemeWarning[] = []
  for (const key of ['heading', 'body', 'mono'] as const) {
    const { font, dropped } = readFontStack(theme.fonts[key])
    if (dropped.length) {
      warnings.push({ token: `fonts.${key}`, message: `Left out of the font stack: ${dropped.map(family => JSON.stringify(family.slice(0, 40))).join(', ')}; it is ${font.families.join(', ')}` })
    }
  }
  if (theme.webFonts?.length) {
    warnings.push({ token: 'webFonts', message: `${theme.webFonts.length} web fonts stay the theme's: their @font-face rules are written by the theme (fontFacesCss), not by the styles` })
  }
  return warnings
}

/**
 * A type scale step in px: `base × ratio^exponent`. From `3xl` up (exponent 4) the size is fluid and `min` is the
 * smallest it shrinks to on small screens: 75 % of the size, never below `2xl`'s; `null` for the plain steps. The one
 * formula behind these variables and core's theme CSS.
 */
export function textStepSize(typeScale: { base: number, ratio: number }, exponent: number): { size: number, min: number | null } {
  const size = typeScale.base * typeScale.ratio ** exponent
  return { size, min: exponent < 4 ? null : Math.max(size * 0.75, typeScale.base * typeScale.ratio ** 3) }
}

/**
 * A text step's size: plain from `xs` to `2xl`; from `3xl` up a fluid size that shrinks on small screens, from 75 % of
 * the size (never below `2xl`) to the full size. The viewport range is chosen so the `clamp()` is the one
 * `themeToCssVariables` writes today (`0.6 × size + 2vw` between the two).
 */
function textSize(theme: ThemeInput, exponent: number): StyleValue {
  const { size, min } = textStepSize(theme.typeScale, exponent)
  if (min === null) return rem(size)
  // The line 0.6 × size + 0.02 × viewport meets `min` and `size` at these widths.
  return { kind: 'fluid', min: rem(min), max: rem(size), minViewport: round((min - 0.6 * size) / 0.02, 2), maxViewport: round((size * 0.4) / 0.02, 2) }
}

/** The colour tokens, by the variable each becomes (`color-<name>`). */
const COLOR_TOKENS: readonly (readonly [string, keyof ThemeColorsInput])[] = [
  ['primary', 'primary'], ['primary-contrast', 'primaryContrast'], ['secondary', 'secondary'], ['accent', 'accent'],
  ['background', 'background'], ['surface', 'surface'], ['text', 'text'], ['muted', 'muted'], ['border', 'border']
]

/**
 * The theme's tokens as a variable collection (`theme`): one `light` mode, and a `dark` one for the colours when the
 * theme has dark colours (fonts, sizes and the radius are the same in both).
 */
export function themeVariables(theme: ThemeInput): VariableCollection {
  const variable = (name: string, type: Variable['type'], value: StyleValue): Variable => ({ name, type, values: { light: value } })
  const { colors, darkColors } = theme
  const color = ([name, token]: readonly [string, keyof ThemeColorsInput]): Variable => ({
    name: `color-${name}`,
    type: 'color',
    values: { light: { kind: 'color', hex: colors[token] }, ...(darkColors ? { dark: { kind: 'color', hex: darkColors[token] } } : {}) }
  })
  return {
    id: 'theme',
    label: 'Theme',
    modes: darkColors ? ['light', 'dark'] : ['light'],
    variables: [
      ...COLOR_TOKENS.map(color),
      variable('font-heading', 'font', parseFontStack(theme.fonts.heading)),
      variable('font-body', 'font', parseFontStack(theme.fonts.body)),
      variable('font-mono', 'font', parseFontStack(theme.fonts.mono)),
      ...Object.entries(THEME_TEXT_STEPS).map(([step, exponent]) => variable(`text-${step}`, 'size', textSize(theme, exponent))),
      ...THEME_SPACE_STEPS.map(step => variable(`space-${step}`, 'size', rem(step * theme.spacingUnit))),
      variable('radius', 'radius', { kind: 'length', value: theme.radius, unit: 'px' }),
      variable('container', 'size', { kind: 'length', value: theme.containerWidth, unit: 'px' })
    ]
  }
}

/** A new site's styles: the usual breakpoints (mobile-first unless `base` says otherwise) and the theme's tokens as its default variables. */
export function themeStyleSheet(theme: ThemeInput, base: BreakpointBase = 'mobile-first'): StyleSheet {
  return { ...emptyStyleSheet(base), variables: [themeVariables(theme)] }
}
