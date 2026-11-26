import { describe, expect, it } from 'vitest'
import { ConsentCategory, ConsentText, GivenConsent } from '../../../../features/consent/shared/consent.ts'

const text = 'consent.maps.label'

describe('consent texts and categories (decision 0017)', () => {
  it('takes a category with a lowercase key and keys of texts in its locale files, and refuses the rest', () => {
    const category = { key: 'maps-embed', label: text, description: 'consent.maps.description', purpose: 'consent.maps.purpose' }
    expect(ConsentCategory.safeParse(category).success).toBe(true)
    for (const key of ['Maps', '1maps', 'maps.embed', 'maps embed', '']) expect(ConsentCategory.safeParse({ ...category, key }).success, key).toBe(false)
    // A text is a key, never the words themselves in each language.
    expect(ConsentCategory.safeParse({ ...category, label: { nl: 'Kaarten', en: 'Maps' } }).success).toBe(false)
    for (const label of ['', 'Kaarten laden', 'consent/maps', 'x'.repeat(201)]) expect(ConsentCategory.safeParse({ ...category, label }).success, label).toBe(false)
    expect(ConsentCategory.safeParse({ ...category, label: 'Consent_maps-1.label' }).success).toBe(true)
    expect(ConsentCategory.safeParse({ ...category, purpose: undefined }).success).toBe(false)
  })

  it('takes a category\'s hosts, cookies with how long they live, privacy statement and proof mark (decision 0002 point 9.3)', () => {
    const category = { key: 'video', label: text, description: text, purpose: text }
    const full = { ...category, hosts: ['https://player.example.org'], cookies: [{ name: '_vid_*', firstParty: false, duration: { days: 180 } }, { name: 'shade_vid', firstParty: true, duration: 'session' }], privacyUrl: 'https://player.example.org/privacy', needsProof: true }
    expect(ConsentCategory.parse(full)).toEqual(full)
    expect(ConsentCategory.parse(category)).toEqual({ ...category, hosts: [], cookies: [], needsProof: false })
    // An outside host's privacy statement is named.
    expect(ConsentCategory.safeParse({ ...full, privacyUrl: undefined }).error?.issues[0]?.message).toBe('A category that loads from outside hosts names their privacy statement (privacyUrl)')
    expect(ConsentCategory.safeParse({ ...full, privacyUrl: 'http://player.example.org/privacy' }).success).toBe(false)
    for (const host of ['http://player.example.org', 'https://player.example.org/embed', 'player.example.org']) expect(ConsentCategory.safeParse({ ...full, hosts: [host] }).success, host).toBe(false)
    expect(ConsentCategory.safeParse({ ...full, cookies: [{ name: 'a b', firstParty: true, duration: 'session' }] }).success).toBe(false)
    expect(ConsentCategory.safeParse({ ...full, cookies: [{ name: 'a', firstParty: true, duration: { days: 0 } }] }).success).toBe(false)
    expect(ConsentCategory.safeParse({ ...full, extra: true }).success).toBe(false)
  })

  it('keeps the consent a visitor ticked on a form as the box\'s text, trimmed, up to 300 characters', () => {
    expect(ConsentText.parse('  Ik ga akkoord met de voorwaarden.  ')).toBe('Ik ga akkoord met de voorwaarden.')
    expect(ConsentText.safeParse('   ').success).toBe(false)
    expect(ConsentText.safeParse('x'.repeat(301)).success).toBe(false)
    expect(GivenConsent.parse({ text: 'Akkoord', at: '2026-11-14T10:00:00.000Z' })).toEqual({ text: 'Akkoord', at: '2026-11-14T10:00:00.000Z' })
  })
})
