import { describe, expect, it } from 'vitest'
import { formatDateRange, formattingLocale, pickLanguage, primaryLanguage } from '../../kernel/languages.ts'

describe('primary languages', () => {
  it('takes the primary code of a tag or of an Accept-Language header', () => {
    expect(primaryLanguage('en-GB')).toBe('en')
    expect(primaryLanguage('nl_BE')).toBe('nl')
    expect(primaryLanguage('DE')).toBe('de')
    expect(primaryLanguage('de-DE,de;q=0.9,en;q=0.8')).toBe('de')
    expect(primaryLanguage('fil')).toBe('fil')
  })

  it('is empty for what is not a language', () => {
    for (const tag of ['', null, undefined, '*', '12', 'english', '-']) expect(primaryLanguage(tag)).toBe('')
  })
})

describe('the locale to format in', () => {
  it('formats a bare en the European way, other tags as they are, and an unknown one as en-GB', () => {
    expect(formattingLocale('en')).toBe('en-GB')
    expect(formattingLocale('en-US')).toBe('en-US')
    expect(formattingLocale('nl')).toBe('nl')
    expect(formattingLocale('de_AT')).toBe('de-AT')
    expect(formattingLocale('')).toBe('en-GB')
    expect(formattingLocale('not a tag')).toBe('en-GB')
  })
})

describe('picking a language', () => {
  it('takes the same tag, else one with its primary code, either way round', () => {
    expect(pickLanguage('nl', ['en', 'nl'])).toBe('nl')
    expect(pickLanguage('NL', ['en', 'nl'])).toBe('nl')
    expect(pickLanguage('nl-BE', ['en', 'nl'])).toBe('nl')
    expect(pickLanguage('nl-BE', ['nl', 'nl-BE', 'en'])).toBe('nl-BE')
    expect(pickLanguage('nl', ['en', 'nl-BE'])).toBe('nl-BE')
    expect(pickLanguage('de_AT', ['en', 'nl', 'de'])).toBe('de')
  })

  it('reads an Accept-Language header best first, and a list of wanted tags in order', () => {
    expect(pickLanguage('fr-FR,fr;q=0.9,de;q=0.8,en;q=0.5', ['en', 'nl', 'de'])).toBe('de')
    expect(pickLanguage('en;q=0.2, nl', ['en', 'nl'])).toBe('nl')
    expect(pickLanguage('nl;q=0, *', ['en', 'nl'])).toBe('en')
    expect(pickLanguage([null, 'fr', 'nl'], ['en', 'nl'])).toBe('nl')
  })

  it('falls back to the given fallback, else English, else the first', () => {
    expect(pickLanguage('fr', ['en', 'nl', 'de'], 'nl')).toBe('nl')
    expect(pickLanguage('fr', ['de', 'en'])).toBe('en')
    expect(pickLanguage(null, ['de', 'nl'], 'fr')).toBe('de')
    expect(pickLanguage(undefined, ['nl', 'en'])).toBe('en')
    expect(() => pickLanguage('nl', [])).toThrow(/no languages/)
  })
})

describe('a time from start to end in a language', () => {
  const timeZone = 'Europe/Amsterdam'

  it('writes one day once with both times, in the time zone, the European way for English', () => {
    const start = '2026-10-19T07:00:00.000Z'
    const end = '2026-10-19T08:00:00.000Z'
    expect(formatDateRange(start, end, 'nl', { timeZone })).toBe('maandag 19 oktober 2026, 09:00–10:00')
    expect(formatDateRange(start, end, 'en', { timeZone })).toBe('Monday, 19 October 2026, 09:00–10:00')
    expect(formatDateRange(start, end, 'de', { timeZone })).toBe('Montag, 19. Oktober 2026, 09:00–10:00')
  })

  it('writes both ends across days, with or without times', () => {
    const start = new Date('2026-10-19T07:00:00.000Z')
    const end = new Date('2026-10-21T15:30:00.000Z')
    expect(formatDateRange(start, end, 'en', { timeZone, time: false })).toMatch(/^19\s?–\s?21 October 2026$/)
    expect(formatDateRange(start, end, 'nl', { timeZone, time: false })).toMatch(/^19\s?–\s?21 oktober 2026$/)
    const both = formatDateRange(start, end, 'en', { timeZone })
    expect(both).toContain('19 October 2026')
    expect(both).toContain('21 October 2026')
    expect(both).toContain('17:30')
  })

  it('takes a day by the time zone, not by UTC', () => {
    // 23:30 to 00:30 UTC is 00:30 to 01:30 in Amsterdam: one day there.
    expect(formatDateRange('2026-11-18T23:30:00.000Z', '2026-11-19T00:30:00.000Z', 'en', { timeZone })).toBe('Thursday, 19 November 2026, 00:30–01:30')
  })

  it('writes a tag Intl does not know as English, and refuses what is not a date', () => {
    expect(formatDateRange('2026-10-19T07:00:00.000Z', '2026-10-19T08:00:00.000Z', 'not a tag', { timeZone })).toBe('Monday, 19 October 2026, 09:00–10:00')
    expect(() => formatDateRange('soon', '2026-10-19T08:00:00.000Z', 'en', { timeZone })).toThrow(/not a date/)
  })
})
