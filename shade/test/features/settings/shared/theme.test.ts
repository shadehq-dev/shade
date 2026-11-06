import { compileStyles, themeStyleSheet } from '@shadestack/styles'
import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME, fontFacesCss, themeToCss, themeToCssVariables, type ThemeTokens } from '../../../../features/settings/shared/theme'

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
    const theme: ThemeTokens = { ...DEFAULT_THEME, darkColors: { ...DEFAULT_THEME.colors, background: '#0b0b0c' } }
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
})

// The editor's styles (`@shadestack/styles`) carry the theme as default variables; they must compile to what the theme CSS above gives.
/** The custom properties a compiled sheet writes on `:root`. */
function rootVariables(css: string): Record<string, string> {
  const root = /^:root\{([^}]*)\}/.exec(css)![1]!
  return Object.fromEntries(root.split(';').map(declaration => [declaration.slice(0, declaration.indexOf(':')), declaration.slice(declaration.indexOf(':') + 1)]))
}

/** The numbers in a value, to compare values written with different rounding or spacing. */
const numbers = (value: string) => [...value.matchAll(/-?\d*\.?\d+/g)].map(match => Number(match[0]))
/** A font stack without quotes and spaces after commas. */
const fontStack = (value: string) => value.replace(/["']/g, '').split(',').map(family => family.trim()).join(',')

const OTHER_THEME: ThemeTokens = {
  ...DEFAULT_THEME,
  colors: { ...DEFAULT_THEME.colors, primary: '#BADA55', text: '#111' },
  fonts: { heading: '"Playfair Display", Georgia, serif', body: '\'Inter\', sans-serif', mono: 'monospace' },
  typeScale: { base: 18, ratio: 1.333 },
  spacingUnit: 6,
  radius: 0,
  containerWidth: 1440
}

/** Checks that the theme compiled as variables gives every custom property today's theme gives, with the same value. */
function expectSameAsToday(theme: ThemeTokens) {
  const label = JSON.stringify({ typeScale: theme.typeScale, spacingUnit: theme.spacingUnit, radius: theme.radius, containerWidth: theme.containerWidth })
  const today = themeToCssVariables(theme)
  const result = compileStyles(themeStyleSheet(theme))
  expect(result.ok, label).toBe(true)
  const compiled = rootVariables(result.ok ? result.css : '')
  expect(Object.keys(compiled).sort(), label).toEqual(Object.keys(today).sort())
  for (const [name, value] of Object.entries(today)) {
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

/** Every corner of the theme schema's ranges: type scale base 12–24 and ratio 1.05–1.618, spacing 2–16, radius 0–48, container 640–1920. */
const CORNERS: ThemeTokens[] = [12, 24].flatMap(base => [1.05, 1.618].flatMap(ratio => [2, 16].flatMap(spacingUnit => [0, 48].flatMap(radius => [640, 1920].map(containerWidth => ({
  ...DEFAULT_THEME, typeScale: { base, ratio }, spacingUnit, radius, containerWidth
}))))))

describe('the theme as default variables of the editor\'s styles', () => {
  it.each([['the default theme', DEFAULT_THEME], ['another theme', OTHER_THEME]] as const)('%s keeps every variable with the value it has today', (_, theme) => {
    expectSameAsToday(theme)
  })

  it('keeps them at every corner of the theme schema\'s ranges', () => {
    expect(CORNERS).toHaveLength(32)
    for (const theme of CORNERS) expectSameAsToday(theme)
  })
})
