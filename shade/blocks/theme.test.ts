import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME } from '../features/settings/shared/theme'
import { fontFacesCss, themeToCss, themeToCssVariables } from './theme'

describe('themeToCssVariables', () => {
  const variables = themeToCssVariables(DEFAULT_THEME)

  it('emits every variable blocks may use', () => {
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
