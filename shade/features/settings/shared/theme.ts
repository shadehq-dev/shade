import { textStepSize, THEME_SPACE_STEPS, THEME_TEXT_STEPS } from '@shadestack/styles'
import * as z from 'zod'

export const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, 'Hex colour, e.g. #1a2b3c')

/** A CSS font-family stack. Quotes allowed, no semicolons or braces (it is emitted into CSS). */
export const FontStack = z.string().min(1).max(200).regex(/^[\w\s,'"-]+$/, 'Font family names only')

/**
 * A self-hosted web font: a `.woff2` file from the media library under a family name, which the font stacks can then
 * name (`"Inter", system-ui, sans-serif`). `variable` covers every weight (a variable font); otherwise the file is one
 * weight. The client checks the font's licence allows web use.
 */
export const WebFont = z.object({
  family: z.string().trim().min(1).max(60).refine(value => /^[\w -]+$/.test(value), { message: 'Letters, digits, spaces and dashes only', params: { key: 'settings.errors.fontFamily' } }),
  mediaId: z.uuid(),
  weight: z.enum(['variable', 'normal', 'bold']).default('variable'),
  style: z.enum(['normal', 'italic']).default('normal')
})
export type WebFont = z.infer<typeof WebFont>

/**
 * Design tokens for the client site. Turned into CSS custom properties by `themeToCssVariables`
 * (`themeToCss` below); a site's styles use those variables. Core keeps the shape, which SHADE's
 * renderers, the read API and the preview bridge read (decision 0013); the website plugin stores the theme, and its
 * tokens are the default variables of the editor's styles (`@shadestack/styles`' `themeVariables`).
 */
/** The theme's colours: one set for the light look, and the same set for the dark one when the site has it. */
export const ThemeColors = z.object({
  primary: HexColor,
  /** Text colour on top of `primary`. */
  primaryContrast: HexColor,
  secondary: HexColor,
  accent: HexColor,
  background: HexColor,
  surface: HexColor,
  text: HexColor,
  muted: HexColor,
  border: HexColor
})
export type ThemeColors = z.infer<typeof ThemeColors>

export const ThemeTokens = z.object({
  colors: ThemeColors,
  /**
   * The colours in dark mode, or none: a site without them looks the same in both. With them the site follows the
   * visitor's light or dark setting, and a mode switch on the page (`shade:mode-switch`) changes it.
   */
  darkColors: ThemeColors.nullable().default(null),
  fonts: z.object({
    heading: FontStack,
    body: FontStack,
    mono: FontStack
  }),
  /** Modular type scale: `--text-base` = base px, each step multiplies by `ratio`. */
  typeScale: z.object({
    base: z.number().min(12).max(24),
    ratio: z.number().min(1.05).max(1.618)
  }),
  /** Spacing unit in px; `--space-N` = N × unit. */
  spacingUnit: z.number().int().min(2).max(16),
  /** Border radius in px for buttons, cards, images. */
  radius: z.number().min(0).max(48),
  /** Max content width in px. */
  containerWidth: z.number().int().min(640).max(1920),
  /** Self-hosted web fonts, by family (at most 12 files). */
  webFonts: z.array(WebFont).max(12).default([])
})
export type ThemeTokens = z.infer<typeof ThemeTokens>

export const DEFAULT_THEME: ThemeTokens = {
  colors: {
    primary: '#2563eb',
    primaryContrast: '#ffffff',
    secondary: '#0f172a',
    accent: '#f59e0b',
    background: '#ffffff',
    surface: '#f8fafc',
    text: '#0f172a',
    muted: '#64748b',
    border: '#e2e8f0'
  },
  darkColors: null,
  fonts: {
    heading: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    body: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'
  },
  typeScale: { base: 16, ratio: 1.25 },
  spacingUnit: 4,
  radius: 8,
  containerWidth: 1200,
  webFonts: []
}

// ─── the theme as CSS (was the block system's, editor plan C9) ─────────────────────────────────────

/** Type scale steps and their exponent relative to `--text-base`. */
export const TEXT_STEPS = THEME_TEXT_STEPS

/** Spacing steps: `--space-N` = N × spacing unit. */
export const SPACE_STEPS = THEME_SPACE_STEPS

/**
 * Maps theme tokens to CSS custom properties. The site's styles read them (`@shadestack/styles`' theme variables).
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
  const out: Record<`--${string}`, string> = {
    ...colorVariables(theme.colors),
    '--font-heading': theme.fonts.heading,
    '--font-body': theme.fonts.body,
    '--font-mono': theme.fonts.mono
  }
  for (const [step, exponent] of Object.entries(TEXT_STEPS)) {
    const { size, min } = textStepSize(theme.typeScale, exponent)
    // Large headings shrink on small screens: from 75 % of their size (never below 2xl's) to full size.
    out[`--text-${step}`] = min === null
      ? rem(size)
      : `clamp(${rem(min)}, ${Math.round((size / 16) * 0.6 * 10000) / 10000}rem + 2vw, ${rem(size)})`
  }
  for (const step of SPACE_STEPS) out[`--space-${step}`] = rem(step * theme.spacingUnit)
  out['--radius'] = `${theme.radius}px`
  out['--container'] = `${theme.containerWidth}px`
  return out
}

/** The colour variables of one set of colours. */
function colorVariables(colors: ThemeColors): Record<`--${string}`, string> {
  return {
    '--color-primary': colors.primary,
    '--color-primary-contrast': colors.primaryContrast,
    '--color-secondary': colors.secondary,
    '--color-accent': colors.accent,
    '--color-background': colors.background,
    '--color-surface': colors.surface,
    '--color-text': colors.text,
    '--color-muted': colors.muted,
    '--color-border': colors.border
  }
}

/** The attribute a mode switch sets on `<html>`: `@shadestack/styles`' `MODE_ATTRIBUTE`. */
const MODE_ATTRIBUTE = 'data-shade-mode'

const declarationsOf = (variables: Record<string, string>) => Object.entries(variables).map(([name, value]) => `${name}:${value}`).join(';')

/**
 * Serializes the variables as CSS, e.g. `:root{--color-primary:#2563eb;…}`. With dark colours, as the site's
 * compiled styles write modes (`@shadestack/styles`' `variablesCss`): the dark colours for a visitor whose setting is
 * dark and who chose no mode, and each set under `[data-shade-mode=…]`, which the mode switch sets on `<html>`.
 * Only on `:root`: under a selector of its own the theme gives its light colours alone.
 */
export function themeToCss(theme: ThemeTokens, selector = ':root'): string {
  const css = `${selector}{${declarationsOf(themeToCssVariables(theme))}}`
  if (!theme.darkColors || selector !== ':root') return css
  const dark = declarationsOf(colorVariables(theme.darkColors))
  return `${css}@media (prefers-color-scheme:dark){:root:not([${MODE_ATTRIBUTE}]){${dark}}}`
    + `[${MODE_ATTRIBUTE}=light]{${declarationsOf(colorVariables(theme.colors))}}[${MODE_ATTRIBUTE}=dark]{${dark}}`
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
