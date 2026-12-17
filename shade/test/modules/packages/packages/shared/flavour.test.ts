import { describe, expect, it } from 'vitest'

import { BARE_FLAVOUR, CATALOGUE_INDEX_PATH, FLAVOUR_IDS, FlavourManifest, flavourPath, packagePath } from '../../../../../modules/packages/packages/shared/flavour.ts'

/* The flavour manifest (decision 0019 point 5.5, batch RS6c): as the signed index lists it — the modules it switches on, the official packages with version ranges, the default language, the starter's name and whether sample content exists. */

const website = {
  id: 'website',
  title: { en: 'A website', nl: 'Een website' },
  description: { en: 'Pages and a sign-up form.' },
  language: 'en',
  starter: 'owner',
  sampleContent: true,
  modules: ['search', 'notify'],
  packages: [{ name: 'leaflets', range: '^1.0.0' }, { name: 'signups', range: '~1.0.3' }]
}

describe('FlavourManifest', () => {
  it('reads a flavour’s manifest, defaults included', () => {
    expect(FlavourManifest.parse(website)).toEqual(website)
    const bare = FlavourManifest.parse({ id: 'bare', title: { en: 'Bare' }, language: 'nl', starter: 'owner' })
    expect(bare.sampleContent).toBe(false)
    expect(bare.modules).toEqual([])
    expect(bare.packages).toEqual([])
  })

  it('refuses another id, a bad language or starter, an unknown key, or a package without a range', () => {
    expect(FlavourManifest.safeParse({ ...website, id: 'castle' }).success).toBe(false)
    expect(FlavourManifest.safeParse({ ...website, language: 'english' }).success).toBe(false)
    expect(FlavourManifest.safeParse({ ...website, starter: 'Not A Name' }).success).toBe(false)
    expect(FlavourManifest.safeParse({ ...website, extra: true }).success).toBe(false)
    expect(FlavourManifest.safeParse({ ...website, packages: [{ name: 'leaflets' }] }).success).toBe(false)
  })

  it('names the flavours a first run may offer, bare among them', () => {
    expect(FLAVOUR_IDS).toEqual(['website', 'shop', 'bookings', 'bare'])
    expect(BARE_FLAVOUR).toBe('bare')
  })

  it('builds the catalogue’s fixed paths from a name and version only', () => {
    expect(CATALOGUE_INDEX_PATH).toBe('index.json')
    expect(flavourPath('shop')).toBe('flavours/shop.json')
    expect(packagePath('leaflets', '1.2.0')).toBe('packages/leaflets-1.2.0.json')
  })
})
