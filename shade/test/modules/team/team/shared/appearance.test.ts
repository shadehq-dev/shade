import { describe, expect, it } from 'vitest'
import { contrastFailures, contrastRatio, lightenToContrast, THEME_PRESETS, resolveColours, resolveTheme, Theme, themeProperties, type Theme as ThemeValue } from '../../../../../modules/team/team/shared/appearance.ts'

const sheet = THEME_PRESETS.sheet
const withAccent = (accent: string | null, ground = sheet.ground): ThemeValue => ({ ...sheet, accent, ground })

describe('the contrast check', () => {
  it('passes the neutral theme and every preset, in light and in dark', () => {
    for (const preset of Object.values(THEME_PRESETS)) expect(contrastFailures(preset)).toEqual([])
    expect(Theme.safeParse(withAccent(null)).success).toBe(true)
  })

  it('passes a dark accent, and its dark variant too, by construction', () => {
    const accent = '#1d4ed8'
    expect(Theme.safeParse(withAccent(accent)).success).toBe(true)
    const dark = resolveColours({ accent, ground: sheet.ground }, 'dark')
    expect(dark.primary).not.toBe(accent)
    expect(contrastRatio(dark.primary, dark.ground)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(dark.primary, dark.sheet)).toBeGreaterThanOrEqual(4.5)
  })

  it('refuses a pale accent and names the pair, the mode and the ratio', () => {
    const failures = contrastFailures(withAccent('#ffd400'))
    expect(failures.map(failure => `${failure.pair} ${failure.mode}`)).toEqual(expect.arrayContaining(['accentOnSheet light', 'accentOnGround light']))
    const parsed = Theme.safeParse(withAccent('#ffd400'))
    expect(parsed.success).toBe(false)
    if (parsed.success) return
    expect(parsed.error.issues.map(issue => issue.message)).toEqual(expect.arrayContaining([expect.stringMatching(/^Too little contrast: accent on sheet \(light\): 1\.\d:1/)]))
    expect(parsed.error.issues[0]).toMatchObject({ params: { key: expect.stringMatching(/^team.errors\.contrast\./) } })
  })

  it('checks a custom ground against the text in light', () => {
    // A mid grey ground: the muted text no longer reads on it.
    expect(contrastFailures(withAccent(null, '#808080')).map(failure => `${failure.pair} ${failure.mode}`)).toContain('mutedOnGround light')
    expect(contrastFailures(withAccent(null, '#f2f2f2'))).toEqual([])
  })

  it('always finds a label colour that reads, and lightens only as far as needed', () => {
    for (const accent of ['#000000', '#7f7f7f', '#ff0000', '#00aa00', '#1d4ed8', '#ffffff']) {
      const colours = resolveColours({ accent, ground: sheet.ground }, 'light')
      expect(contrastRatio(colours.onPrimary, colours.primary)).toBeGreaterThanOrEqual(4.5)
    }
    expect(lightenToContrast('#fafafa', '#171717')).toBe('#fafafa')
  })

  it('refuses values outside the schema', () => {
    expect(Theme.safeParse({ ...sheet, corners: 29 }).success).toBe(false)
    expect(Theme.safeParse({ ...sheet, accent: 'blue' }).success).toBe(false)
    expect(Theme.safeParse({ ...sheet, density: 'tight' }).success).toBe(false)
  })
})

describe('which theme applies', () => {
  const own = THEME_PRESETS.console
  const team = THEME_PRESETS.signal

  it('takes own over the team over the preset, and a missing level falls through', () => {
    expect(resolveTheme({ own, team })).toEqual({ theme: own, source: 'own' })
    expect(resolveTheme({ own: null, team })).toEqual({ theme: team, source: 'team' })
    expect(resolveTheme({ team })).toEqual({ theme: team, source: 'team' })
    expect(resolveTheme({ own })).toEqual({ theme: own, source: 'own' })
    expect(resolveTheme({})).toEqual({ theme: THEME_PRESETS.sheet, source: 'preset' })
  })
})

describe('what the page takes from a theme', () => {
  it('sets the accent, its label and the ground, and nothing for the neutral theme', () => {
    const light = themeProperties(THEME_PRESETS.signal, 'light')
    expect(light.variables).toMatchObject({ '--ui-primary': '#1d4ed8', '--ui-text-inverted': '#ffffff', '--shade-ground': '#ededed', '--ui-radius': '0.5rem' })
    expect(light.attributes).toMatchObject({ 'data-density': 'standard', 'data-sidebar': 'expanded' })
    expect(themeProperties(THEME_PRESETS.signal, 'dark').variables['--ui-primary']).not.toBe('#1d4ed8')
    expect(themeProperties(THEME_PRESETS.signal, 'dark').variables).not.toHaveProperty('--shade-ground')
    expect(themeProperties(THEME_PRESETS.sheet, 'light').variables).not.toHaveProperty('--ui-primary')
  })
})
