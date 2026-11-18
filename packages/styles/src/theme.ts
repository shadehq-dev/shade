import { emptyStyleSheet, type BreakpointBase, type StyleSheet, type Variable, type VariableCollection } from './model.ts'
import { LIMITS } from './limits.ts'
import { isSafeImageUrl, MODE_ATTRIBUTE } from './serialize.ts'
import { FONT_FAMILY, GENERIC_FONTS, type FontValue, type LengthValue, type StyleValue } from './values.ts'

/*
 * Today's theme (decision 0015: the theme's tokens in the settings, `shade/blocks/theme.ts` turning them into CSS
 * variables) becomes the default variables of a site's styles: "theme first, client CSS on top" becomes "variables
 * first, classes on top". Every token keeps the custom property it has today (`--color-primary`, `--text-lg`,
 * `--space-4`, `--radius`, `--container`), so the old blocks' CSS reads the same values while both exist. A test
 * compares the two against `themeToCssVariables`, so they can't drift apart.
 *
 * The shape is written here rather than imported, so this package depends on nothing; it is the website plugin's
 * `ThemeTokens` (its `shared/theme.ts`), which keeps the theme and checks it with its schema (decision 0013). Core
 * keeps no theme: a frontend without the website plugin brings its own styling.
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
  /**
   * The mode a page starts in before the visitor picks one (`startingMode` in `@shadestack/render`): `system` follows
   * the visitor's setting; `light` or `dark` starts there whatever it is. Only with dark colours.
   */
  defaultMode?: 'system' | 'light' | 'dark' | undefined
  fonts: { heading: string, body: string, mono: string }
  typeScale: { base: number, ratio: number }
  spacingUnit: number
  radius: number
  containerWidth: number
  /** The theme's web fonts: not variables; their `@font-face` rules stay the theme's (`fontFacesCss`). */
  webFonts?: readonly { family: string }[] | undefined
}

/** The type scale's steps and their power of the ratio. The theme's CSS (`themeToCssVariables`) reads this scale too. */
export const THEME_TEXT_STEPS = { 'xs': -2, 'sm': -1, 'base': 0, 'lg': 1, 'xl': 2, '2xl': 3, '3xl': 4, '4xl': 5, '5xl': 6 } as const
/** The spacing steps: `--space-N` is N spacing units. The theme's CSS reads these too. */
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
 * formula behind these variables and the theme's CSS.
 */
export function textStepSize(typeScale: { base: number, ratio: number }, exponent: number): { size: number, min: number | null } {
  const size = typeScale.base * typeScale.ratio ** exponent
  return { size, min: exponent < 4 ? null : Math.max(size * 0.75, typeScale.base * typeScale.ratio ** 3) }
}

/**
 * A text step's size: plain from `xs` to `2xl`; from `3xl` up a fluid size that shrinks on small screens, from 75 % of
 * the size (never below `2xl`) to the full size. The viewport range is chosen so the `clamp()` is the one
 * `themeToCssVariables` writes (`0.6 × size + 2vw` between the two).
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

// ─── the theme as CSS (core's until the theme moved fully to the website plugin) ───────────────────────────────────

/**
 * Maps a theme's tokens to CSS custom properties, which a site's styles read (`themeVariables` gives the styles the
 * same variables; a test holds the two together).
 *
 * Variables (values as they should be emitted):
 * - Colours: `--color-primary`, `--color-primary-contrast`, `--color-secondary`, `--color-accent`,
 *   `--color-background`, `--color-surface`, `--color-text`, `--color-muted`, `--color-border`: hex as stored.
 * - Fonts: `--font-heading`, `--font-body`, `--font-mono`: the font stacks.
 * - Type scale: `--text-xs` to `--text-5xl`: `base × ratio^step` (steps in `THEME_TEXT_STEPS`), in `rem`, rounded to 4
 *   decimals; from `3xl` up a `clamp()`, so large headings shrink on small screens.
 * - Spacing: `--space-N` for each N in `THEME_SPACE_STEPS`: `N × spacingUnit` px, in `rem`.
 * - `--radius` and `--container`: px values, e.g. `8px`, `1200px`.
 *
 * The values are checked by the website plugin's `ThemeTokens` schema (hex and font patterns), and again here, as a
 * last check on what is written whatever gave the theme: a colour that isn't a hex colour, or a font stack with more
 * than names, spaces, quotes, dashes and commas, is left out.
 */
export function themeToCssVariables(theme: ThemeInput): Record<`--${string}`, string> {
  const remText = (px: number) => `${round(px / 16)}rem`
  const out: Record<`--${string}`, string> = colorCssVariables(theme.colors)
  for (const font of ['heading', 'body', 'mono'] as const) {
    if (FONT_STACK.test(theme.fonts[font])) out[`--font-${font}`] = theme.fonts[font]
  }
  for (const [step, exponent] of Object.entries(THEME_TEXT_STEPS)) {
    const { size, min } = textStepSize(theme.typeScale, exponent)
    // Large headings shrink on small screens: from 75 % of their size (never below 2xl's) to full size.
    out[`--text-${step}`] = min === null ? remText(size) : `clamp(${remText(min)}, ${round((size / 16) * 0.6)}rem + 2vw, ${remText(size)})`
  }
  for (const step of THEME_SPACE_STEPS) out[`--space-${step}`] = remText(step * theme.spacingUnit)
  out['--radius'] = `${theme.radius}px`
  out['--container'] = `${theme.containerWidth}px`
  return out
}

/** A hex colour, as the theme's schema takes one. */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}){1,2}$/
/** A font stack, as the theme's schema takes one: names, spaces, quotes, dashes and commas (no `;`, brace or `<`). */
const FONT_STACK = /^[\w\s,'"-]{1,200}$/

/** The colour variables of one set of colours (each a hex colour, or left out). */
function colorCssVariables(colors: ThemeColorsInput): Record<`--${string}`, string> {
  return Object.fromEntries(COLOR_TOKENS.filter(([, token]) => HEX_COLOR.test(colors[token])).map(([name, token]) => [`--color-${name}`, colors[token]]))
}

const declarationsOf = (variables: Record<string, string>) => Object.entries(variables).map(([name, value]) => `${name}:${value}`).join(';')

/**
 * The theme's variables as CSS, e.g. `:root{--color-primary:#2563eb;…}`. With dark colours, as the compiled styles
 * write modes (`variablesCss`): the dark colours for a visitor whose setting is dark and who chose no mode, and each
 * set under `[data-shade-mode=…]`, which the mode switch sets on `<html>`. Only on `:root`: under a selector of its
 * own the theme gives its light colours alone.
 */
export function themeToCss(theme: ThemeInput, selector = ':root'): string {
  const css = `${selector}{${declarationsOf(themeToCssVariables(theme))}}`
  if (!theme.darkColors || selector !== ':root') return css
  const dark = declarationsOf(colorCssVariables(theme.darkColors))
  return `${css}@media (prefers-color-scheme:dark){:root:not([${MODE_ATTRIBUTE}]){${dark}}}`
    + `[${MODE_ATTRIBUTE}=light]{${declarationsOf(colorCssVariables(theme.colors))}}[${MODE_ATTRIBUTE}=dark]{${dark}}`
}

/** A self-hosted web font as a site writes it: its family and where its WOFF2 file is. */
export interface FontFace {
  family: string
  url: string
  weight: 'variable' | 'normal' | 'bold'
  style: 'normal' | 'italic'
}

/**
 * `@font-face` rules for the theme's web fonts. A variable font covers weights 100–900. `font-display: swap` shows
 * text at once in a fallback font. A face is left out unless its family is a plain name, its URL a safe address
 * (`isSafeImageUrl`: a path on the site or an http(s) address, no quote, parenthesis, backslash, `<` or space) and its
 * weight and style on their lists.
 */
export function fontFacesCss(faces: readonly FontFace[]): string {
  const weights = { variable: '100 900', normal: '400', bold: '700' } as const
  return faces
    .filter(face => /^[\w -]+$/.test(face.family) && isSafeImageUrl(face.url) && Object.hasOwn(weights, face.weight)
      && (face.style === 'normal' || face.style === 'italic'))
    .map(face => `@font-face{font-family:"${face.family}";src:url("${face.url}") format("woff2");font-weight:${weights[face.weight]};font-style:${face.style};font-display:swap}`)
    .join('')
}
