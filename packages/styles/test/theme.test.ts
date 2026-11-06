import { describe, expect, it } from 'vitest'
// Today's theme, read from core by path in this test only, so the package itself depends on nothing (decision 0015).
import { themeToCssVariables } from '../../../shade/features/settings/shared/theme'
import { DEFAULT_THEME, type ThemeTokens } from '../../../shade/features/settings/shared/theme'
import { compileStyles, variablesCss } from '../src/compile'
import { parseFontStack, readFontStack, themeStyleSheet, themeVariables, themeWarnings } from '../src/theme'
import { valid } from './testing/helpers'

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

describe('the theme as default variables', () => {
  it.each([['the default theme', DEFAULT_THEME], ['another theme', OTHER_THEME]] as const)('%s keeps every variable with the value it has today', (_, theme) => {
    expectSameAsToday(theme)
  })

  it('keeps them at every corner of the theme schema\'s ranges', () => {
    expect(CORNERS).toHaveLength(32)
    for (const theme of CORNERS) expectSameAsToday(theme)
  })

  it('says what it leaves out: font families it cannot name, and the web fonts', () => {
    expect(themeWarnings(DEFAULT_THEME)).toEqual([])
    const theme: ThemeTokens = {
      ...DEFAULT_THEME,
      fonts: { heading: '"Inter, serif', body: '_Custom, -webkit-body, sans-serif', mono: 'monospace' },
      webFonts: [{ family: 'Inter', mediaId: '0b0e4f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b', weight: 'variable', style: 'normal' }]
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
    expect(() => valid(themeStyleSheet(DEFAULT_THEME, 'mobile-first'))).not.toThrow()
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
