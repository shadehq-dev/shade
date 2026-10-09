import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME } from '../features/settings/shared/theme'
import { themeToCss, themeToCssVariables } from './theme'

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
