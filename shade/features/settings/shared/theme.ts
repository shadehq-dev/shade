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
  family: z.string().trim().min(1).max(60).regex(/^[\w -]+$/, { message: 'Letters, digits, spaces and dashes only' }),
  mediaId: z.uuid(),
  weight: z.enum(['variable', 'normal', 'bold']).default('variable'),
  style: z.enum(['normal', 'italic']).default('normal')
})
export type WebFont = z.infer<typeof WebFont>

/**
 * Design tokens for the client site. Turned into CSS custom properties by `themeToCssVariables`
 * (`shade/blocks/theme.ts`); blocks style themselves only with those variables. Core keeps the shape, which SHADE's
 * renderers, the read API and the preview bridge read (decision 0013); the website plugin stores the theme, and its
 * tokens are the default variables of the editor's styles (`@shadestack/styles`' `themeVariables`).
 */
export const ThemeTokens = z.object({
  colors: z.object({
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
  }),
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

/**
 * The client's own CSS (decision 0013), written on the site after the theme and the blocks' styles. CSS cannot run
 * script, and the site's Content-Security-Policy keeps it from loading anything from elsewhere; `</style` is refused
 * so it can never close the element it is written in.
 */
export const ClientCss = z.object({
  css: z.string().max(100_000).refine(css => !/<\/style/i.test(css), 'Must not contain </style')
})
export type ClientCss = z.infer<typeof ClientCss>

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
