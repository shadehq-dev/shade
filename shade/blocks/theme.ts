import type { ThemeTokens } from '../features/settings/shared/theme'

/** Type scale steps and their exponent relative to `--text-base`. */
export const TEXT_STEPS = { 'xs': -2, 'sm': -1, 'base': 0, 'lg': 1, 'xl': 2, '2xl': 3, '3xl': 4, '4xl': 5, '5xl': 6 } as const

/** Spacing steps: `--space-N` = N × spacing unit. */
export const SPACE_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32] as const

/**
 * Maps theme tokens to CSS custom properties. This is the complete contract between the theme and
 * block styles: blocks may only use these variables (plus `currentColor`/`transparent`).
 *
 * Variables (values as they should be emitted):
 * - Colours: `--color-primary`, `--color-primary-contrast`, `--color-secondary`, `--color-accent`,
 *   `--color-background`, `--color-surface`, `--color-text`, `--color-muted`, `--color-border` — hex as stored.
 * - Fonts: `--font-heading`, `--font-body`, `--font-mono` — the font stacks.
 * - Type scale: `--text-xs`, `--text-sm`, `--text-base`, `--text-lg`, `--text-xl`, `--text-2xl`,
 *   `--text-3xl`, `--text-4xl`, `--text-5xl` — `base × ratio^step` (steps in TEXT_STEPS), in `rem`
 *   (divide px by 16), rounded to 4 decimals. Consider `clamp()` for 3xl+ so large headings shrink on mobile.
 * - Spacing: `--space-1` … `--space-32` for each N in SPACE_STEPS — `N × spacingUnit` px, in `rem`.
 * - `--radius` — px value, e.g. `8px`.
 * - `--container` — px value, e.g. `1200px`.
 *
 * Values are already validated by the `ThemeTokens` schema (hex and font regexes), which is what
 * keeps this CSS injection-safe; do not relax those schemas.
 */
export function themeToCssVariables(theme: ThemeTokens): Record<`--${string}`, string> {
  const rem = (px: number) => `${Math.round((px / 16) * 10000) / 10000}rem`
  const { colors } = theme
  const out: Record<`--${string}`, string> = {
    '--color-primary': colors.primary,
    '--color-primary-contrast': colors.primaryContrast,
    '--color-secondary': colors.secondary,
    '--color-accent': colors.accent,
    '--color-background': colors.background,
    '--color-surface': colors.surface,
    '--color-text': colors.text,
    '--color-muted': colors.muted,
    '--color-border': colors.border,
    '--font-heading': theme.fonts.heading,
    '--font-body': theme.fonts.body,
    '--font-mono': theme.fonts.mono
  }
  for (const [step, exponent] of Object.entries(TEXT_STEPS)) {
    const size = theme.typeScale.base * theme.typeScale.ratio ** exponent
    // Large headings shrink on small screens: from 75 % of their size (never below 2xl's) to full size.
    out[`--text-${step}`] = exponent >= 4
      ? `clamp(${rem(Math.max(size * 0.75, theme.typeScale.base * theme.typeScale.ratio ** 3))}, ${Math.round((size / 16) * 0.6 * 10000) / 10000}rem + 2vw, ${rem(size)})`
      : rem(size)
  }
  for (const step of SPACE_STEPS) out[`--space-${step}`] = rem(step * theme.spacingUnit)
  out['--radius'] = `${theme.radius}px`
  out['--container'] = `${theme.containerWidth}px`
  return out
}

/** Serializes the variables as one CSS rule, e.g. `:root{--color-primary:#2563eb;…}`. */
export function themeToCss(theme: ThemeTokens, selector = ':root'): string {
  const declarations = Object.entries(themeToCssVariables(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
  return `${selector}{${declarations}}`
}

/** A self-hosted web font as the site writes it: its family and where its WOFF2 file is. */
export interface FontFace {
  family: string
  url: string
  weight: 'variable' | 'normal' | 'bold'
  style: 'normal' | 'italic'
}

/**
 * `@font-face` rules for the theme's web fonts. A variable font covers weights 100–900. `font-display: swap` shows
 * text at once in a fallback font. URLs with a quote, parenthesis or backslash are left out (they would end the rule).
 */
export function fontFacesCss(faces: readonly FontFace[]): string {
  const weights = { variable: '100 900', normal: '400', bold: '700' } as const
  return faces
    .filter(face => /^[\w -]+$/.test(face.family) && !/["'()\\\s]/.test(face.url))
    .map(face => `@font-face{font-family:"${face.family}";src:url("${face.url}") format("woff2");font-weight:${weights[face.weight]};font-style:${face.style};font-display:swap}`)
    .join('')
}
