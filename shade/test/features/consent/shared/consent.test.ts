import { describe, expect, it } from 'vitest'
import { ConsentCategory, ConsentText, GivenConsent, siteText } from '../../../../features/consent/shared/consent.ts'

const text = { nl: 'Kaarten', en: 'Maps' }

describe('consent texts and categories (decision 0018)', () => {
  it('shows Dutch on Dutch pages, whatever the region or case, and English on every other', () => {
    for (const locale of ['nl', 'nl-NL', 'nl-BE', 'NL']) expect(siteText(text, locale), locale).toBe('Kaarten')
    for (const locale of ['en', 'en-GB', 'de', 'fr-BE', '']) expect(siteText(text, locale), locale).toBe('Maps')
  })

  it('takes a category with a lowercase key and both languages, and refuses the rest', () => {
    const category = { key: 'maps-embed', label: text, description: { nl: 'Kaarten van Google laden.', en: 'Load maps from Google.' } }
    expect(ConsentCategory.safeParse(category).success).toBe(true)
    for (const key of ['Maps', '1maps', 'maps.embed', 'maps embed', '']) expect(ConsentCategory.safeParse({ ...category, key }).success, key).toBe(false)
    expect(ConsentCategory.safeParse({ ...category, label: { nl: 'Kaarten' } }).success).toBe(false)
    expect(ConsentCategory.safeParse({ ...category, description: { nl: '', en: 'Load maps.' } }).success).toBe(false)
    expect(ConsentCategory.safeParse({ ...category, label: { nl: 'x'.repeat(501), en: 'Maps' } }).success).toBe(false)
  })

  it('keeps the consent a visitor ticked on a form as the box\'s text, trimmed, up to 300 characters', () => {
    expect(ConsentText.parse('  Ik ga akkoord met de voorwaarden.  ')).toBe('Ik ga akkoord met de voorwaarden.')
    expect(ConsentText.safeParse('   ').success).toBe(false)
    expect(ConsentText.safeParse('x'.repeat(301)).success).toBe(false)
    expect(GivenConsent.parse({ text: 'Akkoord', at: '2026-11-14T10:00:00.000Z' })).toEqual({ text: 'Akkoord', at: '2026-11-14T10:00:00.000Z' })
  })
})
