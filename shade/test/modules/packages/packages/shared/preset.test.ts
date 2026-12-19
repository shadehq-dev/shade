import { describe, expect, it } from 'vitest'

import { BARE_PRESET, CATALOGUE_INDEX_PATH, PRESET_IDS, PresetManifest, presetPath, packagePath } from '../../../../../modules/packages/packages/shared/preset.ts'

/* The preset manifest (decision 0019 point 5.5, batch RS6c): as the signed index lists it — the modules it switches on, the official packages with version ranges, the default language, the starter's name and whether sample content exists. */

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

describe('PresetManifest', () => {
  it('reads a preset’s manifest, defaults included', () => {
    expect(PresetManifest.parse(website)).toEqual(website)
    const bare = PresetManifest.parse({ id: 'bare', title: { en: 'Bare' }, language: 'nl', starter: 'owner' })
    expect(bare.sampleContent).toBe(false)
    expect(bare.modules).toEqual([])
    expect(bare.packages).toEqual([])
  })

  it('refuses another id, a bad language or starter, an unknown key, or a package without a range', () => {
    expect(PresetManifest.safeParse({ ...website, id: 'castle' }).success).toBe(false)
    expect(PresetManifest.safeParse({ ...website, language: 'english' }).success).toBe(false)
    expect(PresetManifest.safeParse({ ...website, starter: 'Not A Name' }).success).toBe(false)
    expect(PresetManifest.safeParse({ ...website, extra: true }).success).toBe(false)
    expect(PresetManifest.safeParse({ ...website, packages: [{ name: 'leaflets' }] }).success).toBe(false)
  })

  it('names the presets a first run may offer, bare among them', () => {
    expect(PRESET_IDS).toEqual(['website', 'shop', 'bookings', 'bare'])
    expect(BARE_PRESET).toBe('bare')
  })

  it('builds the catalogue’s fixed paths from a name and version only', () => {
    expect(CATALOGUE_INDEX_PATH).toBe('index.json')
    expect(presetPath('shop')).toBe('presets/shop.json')
    expect(packagePath('leaflets', '1.2.0')).toBe('packages/leaflets-1.2.0.json')
  })
})
