import { describe, expect, it } from 'vitest'
// Today's theme, read from core by path in this test only, so the package itself depends on nothing (decision 0062).
import { themeToCssVariables } from '../../../shade/blocks/theme'
import { DEFAULT_THEME, type ThemeTokens } from '../../../shade/features/settings/shared/theme'
import { compileStyles, variablesCss } from './compile'
import { parseFontStack, themeStyleSheet, themeVariables } from './theme'
import { valid } from './test-helpers'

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

describe('the theme as default variables', () => {
  it.each([['the default theme', DEFAULT_THEME], ['another theme', OTHER_THEME]] as const)('%s keeps every variable with the value it has today', (_, theme) => {
    const today = themeToCssVariables(theme)
    const result = compileStyles(themeStyleSheet(theme))
    expect(result.ok).toBe(true)
    const compiled = rootVariables(result.ok ? result.css : '')
    expect(Object.keys(compiled).sort()).toEqual(Object.keys(today).sort())
    for (const [name, value] of Object.entries(today)) {
      const ours = compiled[name]!
      if (name.startsWith('--font-')) expect(fontStack(ours), name).toBe(fontStack(value))
      else if (name.startsWith('--color-')) expect(ours, name).toBe(value.toLowerCase())
      else if (value.startsWith('clamp(')) {
        // The same line between the same ends, written from a fluid value.
        expect(ours, name).toMatch(/^clamp\(/)
        const [a, b, c, d] = numbers(ours)
        const [e, f, g, h] = numbers(value)
        expect([a, b, c, d].map((n, index) => Math.abs(n! - [e, f, g, h][index]!) < 0.002), `${name}: ${ours} vs ${value}`).toEqual([true, true, true, true])
      } else {
        expect(numbers(ours), name).toEqual(numbers(value))
        expect(ours.replace(/[-\d.]/g, ''), name).toBe(value.replace(/[-\d.]/g, ''))
      }
    }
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
