import type { Mode, StyleSheet } from './model.ts'
import { resolveValue, sheetModes } from './variables.ts'
import { HEX_COLOR, type StyleValue } from './values.ts'

/*
 * Contrast between two colours as WCAG 2.2 defines it (success criteria 1.4.3, 1.4.6 and 1.4.11), for the
 * accessibility checker (B6): colours are resolved through the variables in every mode the site has, so a text that
 * reads well in light mode but not in dark mode is found.
 */

/** A colour in sRGB: channels 0–255, alpha 0–1. */
export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` as channels; null for anything else. */
export function parseHex(hex: string): Rgba | null {
  if (!HEX_COLOR.test(hex)) return null
  let digits = hex.slice(1)
  if (digits.length <= 4) digits = [...digits].map(digit => digit + digit).join('')
  const channel = (at: number) => Number.parseInt(digits.slice(at, at + 2), 16)
  return { r: channel(0), g: channel(2), b: channel(4), a: digits.length === 8 ? channel(6) / 255 : 1 }
}

/** `top` drawn over `bottom` (alpha compositing in sRGB, as browsers do). The result is as opaque as `bottom` makes it. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a)
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a }
}

/** The relative luminance of an opaque colour (WCAG 2.2's definition). */
export function relativeLuminance(color: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 }

/**
 * The contrast ratio of a foreground over a background, from 1 to 21. A see-through foreground is drawn over the
 * background first; a see-through background over `backdrop` (white unless given), which is then an assumption.
 * Not rounded: WCAG's thresholds are compared with the exact ratio (4.499 fails 4.5).
 */
export function contrastRatio(foreground: Rgba, background: Rgba, backdrop: Rgba = WHITE): number {
  const bottom = background.a < 1 ? composite(background, backdrop) : background
  const top = foreground.a < 1 ? composite(foreground, bottom) : foreground
  const [light, dark] = [relativeLuminance(top), relativeLuminance(bottom)].sort((a, b) => b - a)
  return (light! + 0.05) / (dark! + 0.05)
}

/** A colour to compare: a hex string, or a style value (a colour, a colour variable, `transparent`). */
export type ColorInput = string | StyleValue

/** The colour `input` comes to in `mode`, or null when it can't be known (`currentcolor`, a broken variable). */
export function resolveColor(styles: Pick<StyleSheet, 'variables'>, input: ColorInput, mode: Mode): Rgba | null {
  const value = typeof input === 'string' ? { kind: 'color' as const, hex: input } : resolveValue(styles, input, mode).value
  if (!value) return null
  if (value.kind === 'color') return parseHex(value.hex)
  if (value.kind === 'keyword' && value.value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  return null
}

export interface ModeContrast {
  mode: Mode
  /** Null when either colour can't be known in this mode. */
  ratio: number | null
  /** False when the background is see-through, so the ratio assumes what is behind it. */
  exact: boolean
}

/** The contrast of `foreground` on `background` in each of the sheet's modes, resolving variables per mode. */
export function contrastInModes(styles: Pick<StyleSheet, 'variables'>, foreground: ColorInput, background: ColorInput, options: { backdrop?: string } = {}): ModeContrast[] {
  const backdrop = (options.backdrop && parseHex(options.backdrop)) || WHITE
  return sheetModes(styles).map((mode) => {
    const top = resolveColor(styles, foreground, mode)
    const bottom = resolveColor(styles, background, mode)
    if (!top || !bottom) return { mode, ratio: null, exact: false }
    return { mode, ratio: contrastRatio(top, bottom, backdrop), exact: bottom.a === 1 }
  })
}

/** WCAG 2.2's minimum ratios: text (1.4.3 AA, 1.4.6 AAA), large text, and user interface parts and graphics (1.4.11). */
export const WCAG_MINIMUMS = {
  AA: { text: 4.5, largeText: 3 },
  AAA: { text: 7, largeText: 4.5 },
  nonText: 3
} as const

/** Large text in WCAG's sense: at least 24 CSS pixels, or 18.66 (14 points) when bold. */
export const isLargeText = (fontSizePx: number, bold = false): boolean => fontSizePx >= 24 || (bold && fontSizePx >= 18.66)

/** Whether a ratio meets the level for text of this size (`large`), or for a non-text part (`nonText`). */
export function meetsContrast(ratio: number, options: { level?: 'AA' | 'AAA', large?: boolean, nonText?: boolean } = {}): boolean {
  if (options.nonText) return ratio >= WCAG_MINIMUMS.nonText
  const level = WCAG_MINIMUMS[options.level ?? 'AA']
  return ratio >= (options.large ? level.largeText : level.text)
}

/** The consent banner's colour pairs: foreground, background, and what the pair is, each a `consent-*` variable falling back to the theme's. */
const CONSENT_PAIRS = [
  { foreground: ['consent-text', 'color-text'], background: ['consent-background', 'color-background'], what: 'its text on its background' },
  { foreground: ['consent-accent', 'color-primary'], background: ['consent-background', 'color-background'], what: 'its buttons\' text on its background' },
  { foreground: ['consent-accent-contrast', 'color-primary-contrast'], background: ['consent-accent', 'color-primary'], what: 'its main button\'s text on the accent' }
] as const

/**
 * The consent banner's colours (decision 0018: a site restyles it, never hides it): once the site sets any of its
 * variables (`consent-*`), each falling back to the theme's colour, its text keeps WCAG AA's 4.5:1 in every mode, so
 * visitors can read what they consent to. A colour that can't be known (a broken variable) isn't judged. The theme's
 * own colours alone are the theme's concern.
 */
export function consentContrastIssues(styles: Pick<StyleSheet, 'variables'>): { path: string, message: string }[] {
  const names = new Set(styles.variables.flatMap(collection => collection.variables.map(variable => variable.name)))
  if (![...names].some(name => name.startsWith('consent-'))) return []
  const pick = ([own, theme]: readonly [string, string]) => ({ kind: 'var' as const, name: names.has(own) ? own : theme })
  const issues: { path: string, message: string }[] = []
  for (const pair of CONSENT_PAIRS) {
    if (!names.has(pair.foreground[0]) && !names.has(pair.background[0])) continue
    for (const { mode, ratio } of contrastInModes(styles, pick(pair.foreground), pick(pair.background))) {
      if (ratio === null || meetsContrast(ratio)) continue
      issues.push({ path: 'variables', message: `The consent banner would be hard to read: ${pair.what} has a contrast of ${ratio.toFixed(2)}:1${mode === 'dark' ? ' in dark mode' : ''}, and visitors need at least 4.5:1 to read what they agree to` })
    }
  }
  return issues
}
