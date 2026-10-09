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
export function themeToCssVariables(_theme: ThemeTokens): Record<`--${string}`, string> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/** Serializes the variables as one CSS rule, e.g. `:root{--color-primary:#2563eb;…}`. */
export function themeToCss(theme: ThemeTokens, selector = ':root'): string {
  const declarations = Object.entries(themeToCssVariables(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
  return `${selector}{${declarations}}`
}
