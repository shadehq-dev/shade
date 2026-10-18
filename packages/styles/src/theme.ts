import { emptyStyleSheet, type BreakpointBase, type StyleSheet, type Variable, type VariableCollection } from './model'
import { FONT_FAMILY, GENERIC_FONTS, type FontValue, type LengthValue, type StyleValue } from './values'

/*
 * Today's theme (decision 0018: the theme's tokens in the settings, `shade/blocks/theme.ts` turning them into CSS
 * variables) becomes the default variables of a site's styles: "theme first, client CSS on top" becomes "variables
 * first, classes on top". Every token keeps the custom property it has today (`--color-primary`, `--text-lg`,
 * `--space-4`, `--radius`, `--container`), so the old blocks' CSS reads the same values while both exist. A test
 * compares the two against `themeToCssVariables`, so they can't drift apart.
 *
 * The shape is written here rather than imported, so this package depends on nothing; it is the settings'
 * `ThemeTokens` (`shade/features/settings/shared/theme.ts`), already validated by its schema.
 */

export interface ThemeInput {
  colors: {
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
  fonts: { heading: string, body: string, mono: string }
  typeScale: { base: number, ratio: number }
  spacingUnit: number
  radius: number
  containerWidth: number
}

/** The type scale's steps and their power of the ratio, as `shade/blocks/theme.ts` has them. */
export const THEME_TEXT_STEPS = { 'xs': -2, 'sm': -1, 'base': 0, 'lg': 1, 'xl': 2, '2xl': 3, '3xl': 4, '4xl': 5, '5xl': 6 } as const
/** The spacing steps: `--space-N` is N spacing units. */
export const THEME_SPACE_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32] as const

const round = (value: number, decimals = 4) => Math.round(value * 10 ** decimals) / 10 ** decimals
const rem = (px: number): LengthValue => ({ kind: 'length', value: round(px / 16), unit: 'rem' })

/**
 * A theme font stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`) as a typed font value: each family
 * unquoted, and any that isn't a plain family name left out.
 */
export function parseFontStack(stack: string): FontValue {
  const families = stack.split(',')
    .map(family => family.trim().replace(/^(["'])(.*)\1$/, '$2').trim())
    .filter(family => FONT_FAMILY.test(family) || (GENERIC_FONTS as readonly string[]).includes(family))
  return { kind: 'font', families: families.length ? families.slice(0, 8) : ['sans-serif'] }
}

/**
 * A text step's size: plain from `xs` to `2xl`; from `3xl` up a fluid size that shrinks on small screens, from 75 % of
 * the size (never below `2xl`) to the full size. The viewport range is chosen so the `clamp()` is the one
 * `themeToCssVariables` writes today (`0.6 × size + 2vw` between the two).
 */
function textSize(theme: ThemeInput, exponent: number): StyleValue {
  const size = theme.typeScale.base * theme.typeScale.ratio ** exponent
  if (exponent < 4) return rem(size)
  const min = Math.max(size * 0.75, theme.typeScale.base * theme.typeScale.ratio ** 3)
  // The line 0.6 × size + 0.02 × viewport meets `min` and `size` at these widths.
  return { kind: 'fluid', min: rem(min), max: rem(size), minViewport: round((min - 0.6 * size) / 0.02, 2), maxViewport: round((size * 0.4) / 0.02, 2) }
}

/** The theme's tokens as a variable collection (`theme`), one mode: today's theme has no dark values. */
export function themeVariables(theme: ThemeInput): VariableCollection {
  const variable = (name: string, type: Variable['type'], value: StyleValue): Variable => ({ name, type, values: { light: value } })
  const color = (name: string, hex: string) => variable(`color-${name}`, 'color', { kind: 'color', hex })
  const { colors } = theme
  return {
    id: 'theme',
    label: 'Theme',
    modes: ['light'],
    variables: [
      color('primary', colors.primary),
      color('primary-contrast', colors.primaryContrast),
      color('secondary', colors.secondary),
      color('accent', colors.accent),
      color('background', colors.background),
      color('surface', colors.surface),
      color('text', colors.text),
      color('muted', colors.muted),
      color('border', colors.border),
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

/** A new site's styles: the usual breakpoints and the theme's tokens as its default variables. */
export function themeStyleSheet(theme: ThemeInput, base: BreakpointBase = 'desktop-first'): StyleSheet {
  return { ...emptyStyleSheet(base), variables: [themeVariables(theme)] }
}
