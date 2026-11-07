import { describe, expect, it } from 'vitest'
import { compileStyles, variablesCss } from '../src/compile'
import { parseFontStack, readFontStack, themeStyleSheet, themeVariables, themeWarnings, type ThemeInput } from '../src/theme'
import { DEFAULT_THEME, valid } from './testing/helpers'
import { keyword } from '../src/values'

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
