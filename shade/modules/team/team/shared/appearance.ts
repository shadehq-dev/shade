import * as z from 'zod'

/**
 * The admin's themes (decision 0012 point 12). A theme is a named set of values, never CSS: the admin turns it into
 * variables at runtime. One schema checks it wherever it is saved, and `contrastFailures` refuses one whose text,
 * buttons or accent would be hard to read, in light or in dark.
 */

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour as #rrggbb').transform(value => value.toLowerCase())

export const ThemeMode = z.enum(['system', 'light', 'dark'])
export const ThemeDensity = z.enum(['roomy', 'standard', 'compact'])
export const ThemeLabels = z.enum(['sans', 'mono'])
export const ThemeSidebar = z.enum(['expanded', 'rail'])
export const ThemeActiveSection = z.enum(['pill', 'outline', 'solid'])
export const ThemeCards = z.enum(['filled', 'outlined'])

/** The theme's values only; `Theme` adds the contrast check. */
export const ThemeValues = z.object({
  mode: ThemeMode,
  /** One colour for buttons and highlights; null keeps the neutral default. In dark it is lightened as far as it needs. */
  accent: Hex.nullable(),
  /** The grey around the sheet, in light; dark has its own. */
  ground: Hex,
  /** The base corner radius in px. */
  corners: z.number().int().min(0).max(28),
  density: ThemeDensity,
  labels: ThemeLabels,
  sidebar: ThemeSidebar,
  activeSection: ThemeActiveSection,
  cards: ThemeCards
})

/** The pairs the check looks at, by id. */
export const CONTRAST_PAIRS = ['textOnSheet', 'mutedOnSheet', 'textOnGround', 'mutedOnGround', 'labelOnButton', 'accentOnSheet', 'accentOnGround'] as const
export type ContrastPair = typeof CONTRAST_PAIRS[number]
export type ThemeColourMode = 'light' | 'dark'

export interface ContrastFailure {
  pair: ContrastPair
  mode: ThemeColourMode
  ratio: number
}

/** The text on a sheet or ground has to be readable (WCAG AA for normal text). */
export const MIN_CONTRAST = 4.5

export const Theme = ThemeValues.superRefine((theme, ctx) => {
  for (const failure of contrastFailures(theme)) {
    const ratio = failure.ratio.toFixed(1)
    ctx.addIssue({
      code: 'custom',
      message: `Too little contrast: ${PAIR_NAMES[failure.pair]} (${failure.mode}): ${ratio}:1, at least ${MIN_CONTRAST}:1 is needed`,
      path: [failure.pair === 'accentOnSheet' || failure.pair === 'accentOnGround' ? 'accent' : failure.pair.endsWith('OnGround') ? 'ground' : 'accent'],
      params: { key: `team.errors.contrast.${failure.pair}.${failure.mode}`, params: { ratio } }
    })
  }
})
export type Theme = z.infer<typeof Theme>

const PAIR_NAMES: Record<ContrastPair, string> = {
  textOnSheet: 'text on sheet',
  mutedOnSheet: 'muted text on sheet',
  textOnGround: 'text on ground',
  mutedOnGround: 'muted text on ground',
  labelOnButton: 'button label on button',
  accentOnSheet: 'accent on sheet',
  accentOnGround: 'accent on ground'
}

/** What the admin saves for one level (own or team): a whole theme, or null to go back to the level below. */
export const SetAppearanceInput = z.object({ theme: Theme.nullable() })
export type SetAppearanceInput = z.infer<typeof SetAppearanceInput>

// --- Colour maths (WCAG 2.x relative luminance) ---

function rgb(hex: string): [number, number, number] {
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16) / 255
  return [channel(1), channel(3), channel(5)]
}

function hex(channels: readonly number[]): string {
  return `#${channels.map(c => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`
}

export function luminance(colour: string): number {
  const [r, g, b] = rgb(colour)
  const linear = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** The contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function toHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

function fromHsl([h, s, l]: [number, number, number]): string {
  if (s === 0) return hex([l, l, l])
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channel = (t: number) => {
    const u = (t + 1) % 1
    if (u < 1 / 6) return p + (q - p) * 6 * u
    if (u < 1 / 2) return q
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6
    return p
  }
  return hex([channel(h + 1 / 3), channel(h), channel(h - 1 / 3)])
}

/** The same hue, lightened step by step until it reads on `against` (white at the end always does). */
export function lightenToContrast(colour: string, against: string, min = MIN_CONTRAST): string {
  if (contrastRatio(colour, against) >= min) return colour
  const [h, s, l] = toHsl(rgb(colour))
  for (let step = 1; step <= 100; step++) {
    const next = fromHsl([h, s, Math.min(1, l + step / 100)])
    if (contrastRatio(next, against) >= min) return next
  }
  return '#ffffff'
}

// --- The colours a theme resolves to, in each mode ---

/** The brand's neutral colours, as shade-brand's tokens give them (`--ui-*`, `--shade-ground`). */
const BASE: Record<ThemeColourMode, { sheet: string, ground: string, text: string, muted: string, primary: string, inverted: string }> = {
  light: { sheet: '#ffffff', ground: '#ededed', text: '#404040', muted: '#666666', primary: '#171717', inverted: '#ffffff' },
  dark: { sheet: '#0a0a0a', ground: '#171717', text: '#f5f5f5', muted: '#a1a1a1', primary: '#fafafa', inverted: '#171717' }
}

export interface ThemeColours {
  sheet: string
  ground: string
  text: string
  muted: string
  /** The accent (or the neutral primary) as this mode uses it. */
  primary: string
  /** The label on a button: dark or light, whichever reads better on `primary`. */
  onPrimary: string
}

/** What a theme's colours are in one mode: the accent as chosen in light, lightened in dark; the label picked, not chosen. */
export function resolveColours(theme: Pick<Theme, 'accent' | 'ground'>, mode: ThemeColourMode): ThemeColours {
  const base = BASE[mode]
  const ground = mode === 'light' ? theme.ground : base.ground
  const accent = theme.accent
  const primary = !accent ? base.primary : mode === 'dark' ? lightenToContrast(accent, ground) : accent
  const onPrimary = !accent ? base.inverted : contrastRatio(primary, '#111111') >= contrastRatio(primary, '#ffffff') ? '#111111' : '#ffffff'
  return { sheet: base.sheet, ground, text: base.text, muted: base.muted, primary, onPrimary }
}

/** The pairs under 4.5:1, in light and in dark, each with its ratio. Empty when the theme reads well. */
export function contrastFailures(theme: Pick<Theme, 'accent' | 'ground'>): ContrastFailure[] {
  const failures: ContrastFailure[] = []
  for (const mode of ['light', 'dark'] as const) {
    const c = resolveColours(theme, mode)
    const pairs: [ContrastPair, string, string][] = [
      ['textOnSheet', c.text, c.sheet],
      ['mutedOnSheet', c.muted, c.sheet],
      ['textOnGround', c.text, c.ground],
      ['mutedOnGround', c.muted, c.ground],
      ['labelOnButton', c.onPrimary, c.primary],
      ['accentOnSheet', c.primary, c.sheet],
      ['accentOnGround', c.primary, c.ground]
    ]
    for (const [pair, foreground, background] of pairs) {
      const ratio = contrastRatio(foreground, background)
      if (ratio < MIN_CONTRAST) failures.push({ pair, mode, ratio })
    }
  }
  return failures
}

// --- Presets ---

export const ThemePresetId = z.enum(['sheet', 'quiet', 'console', 'layered', 'signal', 'rail'])
export type ThemePresetId = z.infer<typeof ThemePresetId>

/** The presets that ship with core, as data. The values of Quiet, Console, Layered, Signal and Rail follow the Appearance board. */
export const THEME_PRESETS: Record<ThemePresetId, Theme> = {
  sheet: { mode: 'system', accent: null, ground: '#ededed', corners: 10, density: 'standard', labels: 'sans', sidebar: 'expanded', activeSection: 'pill', cards: 'filled' },
  quiet: { mode: 'light', accent: null, ground: '#fafafa', corners: 8, density: 'roomy', labels: 'sans', sidebar: 'expanded', activeSection: 'pill', cards: 'filled' },
  console: { mode: 'dark', accent: null, ground: '#ededed', corners: 6, density: 'compact', labels: 'mono', sidebar: 'expanded', activeSection: 'outline', cards: 'outlined' },
  layered: { mode: 'light', accent: null, ground: '#f5f5f5', corners: 10, density: 'standard', labels: 'sans', sidebar: 'expanded', activeSection: 'solid', cards: 'filled' },
  signal: { mode: 'light', accent: '#1d4ed8', ground: '#ededed', corners: 8, density: 'standard', labels: 'sans', sidebar: 'expanded', activeSection: 'outline', cards: 'filled' },
  rail: { mode: 'light', accent: null, ground: '#fcfcfc', corners: 8, density: 'standard', labels: 'sans', sidebar: 'rail', activeSection: 'pill', cards: 'filled' }
}

export const DEFAULT_THEME_PRESET: ThemePresetId = 'sheet'

/** Where the theme in use comes from. */
export type ThemeSource = 'own' | 'team' | 'preset'

/** Own beats the team's default, which beats the preset; a missing level falls through. */
export function resolveTheme(levels: { own?: Theme | null, team?: Theme | null }): { theme: Theme, source: ThemeSource } {
  if (levels.own) return { theme: levels.own, source: 'own' }
  if (levels.team) return { theme: levels.team, source: 'team' }
  return { theme: THEME_PRESETS[DEFAULT_THEME_PRESET], source: 'preset' }
}

/** What the API answers: both levels and the one in use, so the admin can apply it. */
export const Appearance = z.object({
  own: Theme.nullable(),
  team: Theme.nullable(),
  theme: Theme,
  source: z.enum(['own', 'team', 'preset'])
})
export type Appearance = z.infer<typeof Appearance>

export function appearanceOf(levels: { own?: Theme | null, team?: Theme | null }): Appearance {
  const { theme, source } = resolveTheme(levels)
  return { own: levels.own ?? null, team: levels.team ?? null, theme, source }
}

// --- What the admin puts on the page ---

/**
 * A theme as the page takes it, for one colour mode: CSS variables (`--ui-*`, `--shade-*`, which win over the brand's
 * defaults because the admin sets them on the root element) and data attributes for the styles that follow the
 * theme's named choices. The neutral theme sets no accent variables, so the brand's tokens stay in force.
 */
export function themeProperties(theme: Theme, mode: ThemeColourMode): { variables: Record<string, string>, attributes: Record<string, string> } {
  const colours = resolveColours(theme, mode)
  const variables: Record<string, string> = { '--ui-radius': `${theme.corners / 16}rem` }
  if (theme.accent) {
    variables['--ui-primary'] = colours.primary
    variables['--ui-text-inverted'] = colours.onPrimary
  }
  if (mode === 'light') variables['--shade-ground'] = colours.ground
  return {
    variables,
    attributes: {
      'data-density': theme.density,
      'data-labels': theme.labels,
      'data-sidebar': theme.sidebar,
      'data-active-section': theme.activeSection,
      'data-cards': theme.cards
    }
  }
}
