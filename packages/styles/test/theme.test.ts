import { describe, expect, it } from 'vitest'
import { compileStyles, variablesCss } from '../src/compile.ts'
import { fontFacesCss, parseFontStack, readFontStack, themeStyleSheet, themeToCss, themeToCssVariables, themeVariables, themeWarnings, type ThemeInput } from '../src/theme.ts'
import { valid } from './testing/helpers.ts'
import { keyword } from '../src/values.ts'

/** A site's theme, as the website plugin's default is (its own since 7 November 2026; styles carry no theme). */
const DEFAULT_THEME: ThemeInput = {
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

describe('the theme as default variables', () => {
  it('says what it leaves out: font families it cannot name, and the web fonts', () => {
    expect(themeWarnings(DEFAULT_THEME)).toEqual([])
    const theme: ThemeInput = {
      ...DEFAULT_THEME,
      fonts: { heading: '"Inter, serif', body: '_Custom, -webkit-body, sans-serif', mono: 'monospace' },
      webFonts: [{ family: 'Inter' }]
    }
    const warnings = themeWarnings(theme)
    expect(warnings.map(warning => warning.token)).toEqual(['fonts.heading', 'fonts.body', 'webFonts'])
    expect(warnings[0]!.message).toContain('"\\"Inter"')
    expect(warnings[1]!.message).toMatch(/_Custom.*-webkit-body.*it is sans-serif/)
    expect(warnings[2]!.message).toContain('fontFacesCss')
    expect(readFontStack('a, b, c, d, e, f, g, h, i, j')).toEqual({ font: { kind: 'font', families: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }, dropped: ['i', 'j'] })
    expect(readFontStack('";;"')).toEqual({ font: { kind: 'font', families: ['sans-serif'] }, dropped: [';;'] })
  })

  it('types the variables: colours, fonts, sizes and a radius, in one light mode', () => {
    const collection = themeVariables(DEFAULT_THEME)
    expect(collection).toMatchObject({ id: 'theme', modes: ['light'] })
    const types = Object.fromEntries(collection.variables.map(variable => [variable.name, variable.type]))
    expect(types).toMatchObject({ 'color-primary': 'color', 'font-body': 'font', 'text-lg': 'size', 'text-5xl': 'size', 'space-4': 'size', 'radius': 'radius', 'container': 'size' })
    expect(collection.variables.find(variable => variable.name === 'text-5xl')!.values.light).toMatchObject({ kind: 'fluid' })
    expect(() => valid(themeStyleSheet(DEFAULT_THEME, 'desktop-first'))).not.toThrow()
  })

  it('starts a new site mobile-first: tablet from 768 and desktop from 992, desktop-first only when asked', () => {
    const sheet = valid(themeStyleSheet(DEFAULT_THEME))
    expect(sheet.base).toBe('mobile-first')
    expect(sheet.breakpoints.map(point => [point.id, point.width])).toEqual([['tablet', 768], ['desktop', 992]])
    expect(compileStyles({ ...sheet, classes: [{ id: 'card', name: 'Card', rules: [{ breakpoint: 'desktop', declarations: { display: keyword('grid') } }] }] })).toMatchObject({ ok: true, css: expect.stringContaining('@media (min-width:992px)') })
    expect(themeStyleSheet(DEFAULT_THEME, 'desktop-first').breakpoints.map(point => [point.id, point.width])).toEqual([['tablet', 991], ['mobile', 767]])
  })

  it('gives the colours a dark mode when the theme has dark colours, the other tokens one value', () => {
    const darkColors = { ...DEFAULT_THEME.colors, background: '#0b0b0c', text: '#f4f4f5' }
    const collection = themeVariables({ ...DEFAULT_THEME, darkColors })
    expect(collection.modes).toEqual(['light', 'dark'])
    const values = (name: string) => collection.variables.find(variable => variable.name === name)!.values
    expect(values('color-background')).toEqual({ light: { kind: 'color', hex: DEFAULT_THEME.colors.background }, dark: { kind: 'color', hex: '#0b0b0c' } })
    expect(values('radius')).not.toHaveProperty('dark')
    expect(() => valid({ ...themeStyleSheet(DEFAULT_THEME), variables: [collection] })).not.toThrow()
    const css = variablesCss({ ...themeStyleSheet(DEFAULT_THEME), variables: [collection] })
    expect(css).toContain('@media (prefers-color-scheme:dark){:root:not([data-shade-mode]){--color-primary:#2563eb;')
    expect(css).toContain('[data-shade-mode=dark]{')
    expect(css).toContain('--color-background:#0b0b0c')
  })

  it('reads font stacks into families, leaving out anything that is not a family name', () => {
    expect(parseFontStack('system-ui, -apple-system, "Segoe UI", Roboto, sans-serif').families).toEqual(['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'])
    expect(parseFontStack(`'Inter', serif`).families).toEqual(['Inter', 'serif'])
    expect(parseFontStack('"a}b", ,Inter').families).toEqual(['Inter'])
    expect(parseFontStack('";;"').families).toEqual(['sans-serif'])
  })

  it('writes the theme first, so classes can use it', () => {
    expect(variablesCss(themeStyleSheet(DEFAULT_THEME))).toMatch(/^:root\{--color-primary:#2563eb;/)
  })
})

describe('themeToCssVariables', () => {
  const variables = themeToCssVariables(DEFAULT_THEME)

  it('emits every variable the site\'s styles read', () => {
    expect(variables).toMatchObject({
      '--color-primary': '#2563eb',
      '--color-primary-contrast': '#ffffff',
      '--font-heading': DEFAULT_THEME.fonts.heading,
      '--text-base': '1rem',
      '--text-lg': '1.25rem',
      '--text-sm': '0.8rem',
      '--space-1': '0.25rem',
      '--space-32': '8rem',
      '--radius': '8px',
      '--container': '1200px'
    })
    expect(Object.keys(variables)).toHaveLength(9 + 3 + 9 + 10 + 2)
  })

  it('lets large headings shrink on small screens', () => {
    expect(variables['--text-5xl']).toMatch(/^clamp\(/)
    expect(variables['--text-2xl']).toBe('1.9531rem')
  })

  it('serializes one rule', () => {
    expect(themeToCss(DEFAULT_THEME)).toMatch(/^:root\{--color-primary:#2563eb;.*--container:1200px\}$/)
  })

  it('adds the dark colours for a dark setting and for each chosen mode, as the compiled styles do', () => {
    const theme: ThemeInput = { ...DEFAULT_THEME, darkColors: { ...DEFAULT_THEME.colors, background: '#0b0b0c' } }
    const css = themeToCss(theme)
    expect(css).toContain('@media (prefers-color-scheme:dark){:root:not([data-shade-mode]){--color-primary:#2563eb;')
    expect(css).toContain('--color-background:#0b0b0c')
    expect(css).toMatch(/\[data-shade-mode=light\]\{--color-primary:#2563eb;[^}]*--color-background:#ffffff[^}]*\}/)
    expect(css).toMatch(/\[data-shade-mode=dark\]\{[^}]*--color-background:#0b0b0c[^}]*\}$/)
    // Under a selector of its own, the light colours alone.
    expect(themeToCss(theme, '.preview')).not.toContain('prefers-color-scheme')
  })
})

describe('fontFacesCss', () => {
  it('writes one @font-face per web font, a variable font covering every weight', () => {
    expect(fontFacesCss([
      { family: 'Inter', url: '/uploads/inter.woff2', weight: 'variable', style: 'normal' },
      { family: 'Inter', url: '/uploads/inter-italic.woff2', weight: 'bold', style: 'italic' }
    ])).toBe('@font-face{font-family:"Inter";src:url("/uploads/inter.woff2") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}'
      + '@font-face{font-family:"Inter";src:url("/uploads/inter-italic.woff2") format("woff2");font-weight:700;font-style:italic;font-display:swap}')
  })

  it('leaves out families and addresses that could end the rule', () => {
    expect(fontFacesCss([
      { family: 'Evil"}body{', url: '/a.woff2', weight: 'normal', style: 'normal' },
      { family: 'Inter', url: '/a.woff2"); x', weight: 'normal', style: 'normal' },
      { family: 'Inter', url: '/a\\b.woff2', weight: 'normal', style: 'normal' }
    ])).toBe('')
  })

  it('leaves out addresses that are no safe address, and weights and styles off their lists', () => {
    expect(fontFacesCss([
      { family: 'Inter', url: '/f.woff2</style><svg/onload=alert`1`>', weight: 'normal', style: 'normal' },
      { family: 'Inter', url: '/f.woff2;}body{', weight: 'normal', style: 'normal' },
      { family: 'Inter', url: '//evil.example/f.woff2', weight: 'normal', style: 'normal' },
      { family: 'Inter', url: '/f.woff2', weight: 'heavy' as never, style: 'normal' },
      { family: 'Inter', url: '/f.woff2', weight: 'normal', style: 'oblique;}*{' as never }
    ])).toBe('')
  })
})

describe('themeToCss as a last check', () => {
  it('leaves out a colour or a font stack that is not one, whatever gave the theme', () => {
    const css = themeToCss({
      ...DEFAULT_THEME,
      colors: { ...DEFAULT_THEME.colors, primary: 'red;}body{display:none' },
      fonts: { ...DEFAULT_THEME.fonts, heading: 'Inter</style><script>alert(1)</script>', body: 'Inter;}*{color:red' }
    })
    expect(css).not.toMatch(/[<;]\}|<|display:none|color:red/)
    expect(css).not.toContain('--color-primary:')
    expect(css).not.toContain('--font-heading:')
    expect(css).not.toContain('--font-body:')
    expect(css).toContain('--font-mono:ui-monospace')
    expect(css).toContain('--color-text:#0f172a')
  })
})

// The theme as default variables must compile to what the theme's CSS above gives.
/** The custom properties a compiled sheet writes on `:root`. */
function rootVariables(css: string): Record<string, string> {
  const root = /^:root\{([^}]*)\}/.exec(css)![1]!
  return Object.fromEntries(root.split(';').map(declaration => [declaration.slice(0, declaration.indexOf(':')), declaration.slice(declaration.indexOf(':') + 1)]))
}

/** The numbers in a value, to compare values written with different rounding or spacing. */
const numbers = (value: string) => [...value.matchAll(/-?\d*\.?\d+/g)].map(match => Number(match[0]))
/** A font stack without quotes and spaces after commas. */
const fontStack = (value: string) => value.replace(/["']/g, '').split(',').map(family => family.trim()).join(',')

const OTHER_THEME: ThemeInput = {
  ...DEFAULT_THEME,
  colors: { ...DEFAULT_THEME.colors, primary: '#BADA55', text: '#111' },
  fonts: { heading: '"Playfair Display", Georgia, serif', body: '\'Inter\', sans-serif', mono: 'monospace' },
  typeScale: { base: 18, ratio: 1.333 },
  spacingUnit: 6,
  radius: 0,
  containerWidth: 1440
}

/** Checks that the theme compiled as variables gives every custom property the theme's CSS gives, with the same value. */
function expectSameAsThemeCss(theme: ThemeInput) {
  const label = JSON.stringify({ typeScale: theme.typeScale, spacingUnit: theme.spacingUnit, radius: theme.radius, containerWidth: theme.containerWidth })
  const css = themeToCssVariables(theme)
  const result = compileStyles(themeStyleSheet(theme))
  expect(result.ok, label).toBe(true)
  const compiled = rootVariables(result.ok ? result.css : '')
  expect(Object.keys(compiled).sort(), label).toEqual(Object.keys(css).sort())
  for (const [name, value] of Object.entries(css)) {
    const ours = compiled[name]!
    if (name.startsWith('--font-')) expect(fontStack(ours), name).toBe(fontStack(value))
    else if (name.startsWith('--color-')) expect(ours, name).toBe(value.toLowerCase())
    else if (value.startsWith('clamp(')) {
      // The same line between the same ends, written from a fluid value.
      expect(ours, `${label} ${name}`).toMatch(/^clamp\(/)
      const [a, b, c, d] = numbers(ours)
      const [e, f, g, h] = numbers(value)
      expect([a, b, c, d].map((n, index) => Math.abs(n! - [e, f, g, h][index]!) < 0.002), `${label} ${name}: ${ours} vs ${value}`).toEqual([true, true, true, true])
    } else {
      expect(numbers(ours), `${label} ${name}`).toEqual(numbers(value))
      expect(ours.replace(/[-\d.]/g, ''), `${label} ${name}`).toBe(value.replace(/[-\d.]/g, ''))
    }
  }
}

/** Every corner of the website plugin's theme schema's ranges: type scale base 12–24 and ratio 1.05–1.618, spacing 2–16, radius 0–48, container 640–1920. */
const CORNERS: ThemeInput[] = [12, 24].flatMap(base => [1.05, 1.618].flatMap(ratio => [2, 16].flatMap(spacingUnit => [0, 48].flatMap(radius => [640, 1920].map(containerWidth => ({
  ...DEFAULT_THEME, typeScale: { base, ratio }, spacingUnit, radius, containerWidth
}))))))

describe('the theme as default variables of the editor\'s styles', () => {
  it.each([['the default theme', DEFAULT_THEME], ['another theme', OTHER_THEME]] as const)('%s keeps every variable with the value the theme CSS gives it', (_, theme) => {
    expectSameAsThemeCss(theme)
  })

  it('keeps them at every corner of the theme schema\'s ranges', () => {
    expect(CORNERS).toHaveLength(32)
    for (const theme of CORNERS) expectSameAsThemeCss(theme)
  })
})
