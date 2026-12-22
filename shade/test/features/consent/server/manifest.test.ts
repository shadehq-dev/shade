import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import '../../../../exports/manifest-parts.ts'
import { consentCategoryVersion, hasSiteHead, resolveConsentTexts } from '../../../../features/consent/server/manifest.ts'
import { ConsentCategory } from '../../../../features/consent/shared/consent.ts'
import { derivedCapabilities } from '../../../../kernel/modules/capabilities/index.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import { folderProblems, loadModules, validateModule } from '../../../../kernel/modules/loader.ts'
import { activeConsentCategories } from '../../../../features/consent/server/consent.ts'
import { setModuleMessages } from '../../../../kernel/messages.ts'

/*
 * Consent in the manifest (decisions 0017 point 6, 0002 point 9.3, batch B3a): a module with site sources or a site
 * head part declares the categories that cover them, or an exemption with a reason.
 */

const text = 'consent.video.label'
const video = { key: 'video', label: text, description: 'consent.video.description', purpose: 'consent.video.purpose', hosts: ['https://player.example.org'], cookies: [{ name: 'vid', firstParty: false, duration: { days: 180 } }], privacyUrl: 'https://player.example.org/privacy' }
const plugin = (changes: Partial<ShadeModule>): ShadeModule => ({ name: 'videos', version: '1.0.0', description: 'Videos', ...changes } as ShadeModule)
const sources = { site: { frame: ['https://player.example.org'] } }
/** The module's texts as its locale files hold them. */
const english = { 'consent.video.label': 'Video', 'consent.video.description': 'Videos from the player.', 'consent.video.purpose': 'Play the video on the page.', 'consent.statistics.label': 'Statistics' }
const dutch = { 'consent.video.label': 'Video', 'consent.video.description': 'Video\'s van de speler.', 'consent.video.purpose': 'De video op de pagina afspelen.' }

describe('consent for site sources (decision 0002 point 9.3)', () => {
  it('takes site sources each loaded by a category, or an exemption', () => {
    expect(() => validateModule(plugin({ allowedSources: sources, consent: { categories: [video] } }))).not.toThrow()
    expect(() => validateModule(plugin({ allowedSources: sources, consent: { exempt: { reason: 'Shows our own player, no cookies.' } } }))).not.toThrow()
    // Admin sources need no consent: only the site's visitors are asked.
    expect(() => validateModule(plugin({ allowedSources: { dash: { img: ['https://tiles.example.org'] } } }))).not.toThrow()
  })

  it('refuses a site source no category loads from, and a category host the sources do not name', () => {
    expect(() => validateModule(plugin({ allowedSources: sources }))).toThrow('its site allowedSources name https://player.example.org: declare the consent category that loads from them, or consent.exempt with the reason they need no consent')
    expect(() => validateModule(plugin({ allowedSources: { site: { frame: ['https://player.example.org', 'https://ads.example.org'] } }, consent: { categories: [video] } }))).toThrow('name https://ads.example.org:')
    expect(() => validateModule(plugin({ consent: { categories: [video] } }))).toThrow('consent category "video" loads from https://player.example.org, which its site allowedSources do not name')
  })

  it('refuses both an exemption and categories, an exemption without a reason, and a category twice', () => {
    expect(() => validateModule(plugin({ allowedSources: sources, consent: { categories: [video], exempt: { reason: 'Needs none, really.' } } }))).toThrow('declare consent categories or consent.exempt, not both')
    expect(() => validateModule(plugin({ consent: { exempt: { reason: 'short' } } }))).toThrow('consent.exempt must be { reason }, a reason of 10 to 300 characters')
    expect(() => validateModule(plugin({ allowedSources: sources, consent: { categories: [video, video] } }))).toThrow('consent category "video" is declared twice')
  })
})

describe('consent for a site head part (decision 0002 point 9.3)', () => {
  const dirs: string[] = []
  const folder = (index: string | null, locales: Record<string, unknown> | null = { consent: { video: { label: 'Video', description: 'Videos from the player.', purpose: 'Play the video on the page.' } } }) => {
    const dir = mkdtempSync(join(tmpdir(), 'shade-consent-'))
    dirs.push(dir)
    if (index !== null) {
      mkdirSync(join(dir, 'site'))
      writeFileSync(join(dir, 'site', 'index.ts'), index)
    }
    if (locales !== null) {
      mkdirSync(join(dir, 'locales'))
      writeFileSync(join(dir, 'locales', 'en.json'), JSON.stringify(locales))
    }
    return dir
  }
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  })

  it('finds a head part: site/index.ts exporting head', () => {
    expect(hasSiteHead(folder('import Head from \'./Head.astro\'\nexport const head = Head\n'))).toBe(true)
    expect(hasSiteHead(folder('import Head from \'./Head.astro\'\nexport { Head as head }\n'))).toBe(true)
    expect(hasSiteHead(folder('export async function head() {}\n'))).toBe(true)
    expect(hasSiteHead(folder('export const blocks = []\n'))).toBe(false)
    expect(hasSiteHead(folder(null))).toBe(false)
  })

  it('asks a module with categories and a head part to name the category that gates it (consent.head)', () => {
    const dir = folder('export const head = null\n')
    const categories = { allowedSources: sources, consent: { categories: [video] } }
    expect(folderProblems(plugin(categories), dir)).toEqual(['its site part has a head part: name the consent category that gates it (consent.head)'])
    expect(folderProblems(plugin({ ...categories, consent: { categories: [video], head: 'video' } }), dir)).toEqual([])
    expect(folderProblems(plugin({ ...categories, consent: { categories: [video], head: 'video' } }), folder(null))).toEqual(['consent.head names a category, but its site part has no head part'])
    expect(() => validateModule(plugin({ ...categories, consent: { categories: [video], head: 'maps' } }))).toThrow('consent.head names "maps", which is not one of its consent categories')
    expect(() => validateModule(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' }, head: 'video' } }))).toThrow('consent.head names "video"')
  })

  it('asks for each category\'s texts in locales/en.json', () => {
    const categories = { allowedSources: sources, consent: { categories: [video] } }
    expect(folderProblems(plugin(categories), folder(null))).toEqual([])
    expect(folderProblems(plugin(categories), folder(null, { consent: { video: { label: 'Video' } } }))).toEqual([
      'consent category "video": its description "consent.video.description" is not a text in locales/en.json',
      'consent category "video": its purpose "consent.video.purpose" is not a text in locales/en.json'
    ])
    expect(folderProblems(plugin(categories), folder(null, null))).toHaveLength(3)
  })

  it('refuses a head part without categories or an exemption, as shade-module build and the loader ask', () => {
    const dir = folder('export const head = null\n')
    expect(folderProblems(plugin({}), dir)).toEqual(['its site part has a head part: declare consent categories for what it loads, or consent.exempt with the reason it needs no consent'])
    expect(folderProblems(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' } } }), dir)).toEqual([])
    expect(folderProblems(plugin({}), folder(null))).toEqual([])
  })
})

describe('consent an owner may choose to ask for (decision 0017 point 7, batch B3d)', () => {
  const statistics = { key: 'statistics', label: 'consent.statistics.label', description: 'consent.statistics.label', purpose: 'consent.statistics.label' }
  const asking = (askWhen: unknown, more: Record<string, unknown> = {}) => plugin({ consent: { exempt: { reason: 'Counts page views here, no cookies.' }, categories: [statistics], askWhen, ...more } as never })

  it('takes an exemption and categories together only with askWhen, a function', () => {
    expect(() => validateModule(asking(() => false))).not.toThrow()
    expect(() => validateModule(asking('yes'))).toThrow('consent.askWhen must be a function (ctx) answering whether to ask')
    expect(() => validateModule(plugin({ consent: { exempt: { reason: 'Counts page views here, no cookies.' }, categories: [statistics] } }))).toThrow('declare consent categories or consent.exempt, not both (or both with consent.askWhen)')
    expect(() => validateModule(plugin({ consent: { categories: [statistics], askWhen: () => true } }))).toThrow('consent.askWhen needs both consent.exempt')
  })

  it('shows the exemption and the categories on the consent entry, saying which applies when', () => {
    expect(derivedCapabilities(asking(() => false)).consent?.lines).toEqual(['asks for consent instead while its settings say so', 'category statistics', 'exempt: Counts page views here, no cookies.'])
  })

  it('applies the categories only while the module asks, and when asking fails', async () => {
    const answers: unknown[] = [false]
    const ask = () => {
      const answer = answers[0]
      if (answer instanceof Error) throw answer
      return answer as boolean
    }
    await loadModules([asking(ask)], { db: {} as never, migrate: false })
    try {
      expect(await activeConsentCategories({} as never)).toEqual([])
      answers[0] = true
      expect((await activeConsentCategories({} as never)).map(category => category.key)).toEqual(['videos.statistics'])
      answers[0] = new Error('settings unreadable')
      expect((await activeConsentCategories({} as never)).map(category => category.key)).toEqual(['videos.statistics'])
    } finally {
      await loadModules([], { db: {} as never, migrate: false })
    }
  })
})

describe('the consent entry and the version (decision 0002 point 9.3)', () => {
  it('lists the categories\' hosts, cookies and proof, or the exemption, as lines of the consent entry', () => {
    expect(derivedCapabilities(plugin({ allowedSources: sources, consent: { categories: [{ ...video, needsProof: true }] } })).consent?.lines).toEqual([
      'category video (keeps proof of each choice)',
      'category video loads from https://player.example.org',
      'category video sets third-party cookie vid 180 days'
    ])
    expect(derivedCapabilities(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' } } })).consent?.lines).toEqual(['exempt: Adds a meta tag, nothing else.'])
    expect(derivedCapabilities(plugin({})).consent).toBeUndefined()
  })

  const versionWith = (declared: unknown, catalogue: Record<string, Record<string, string>>) => {
    setModuleMessages('videos', catalogue)
    try {
      return consentCategoryVersion(resolveConsentTexts(ConsentCategory.parse(declared), 'videos'))
    } finally {
      setModuleMessages('videos', {})
    }
  }

  it('gives a category a version that changes with anything it declares, and not with key order', () => {
    const files = { en: english, nl: dutch }
    const version = versionWith(video, files)
    expect(version).toMatch(/^[0-9a-f]{16}$/)
    expect(versionWith(Object.fromEntries(Object.entries(video).reverse()), { nl: dutch, en: english })).toBe(version)
    for (const changed of [
      { ...video, purpose: 'consent.video.label' },
      { ...video, cookies: [{ ...video.cookies[0]!, duration: { days: 365 } }] },
      { ...video, needsProof: true },
      { ...video, privacyUrl: 'https://player.example.org/privacy-2' }
    ]) expect(versionWith(changed, files)).not.toBe(version)
  })

  it('changes the version when a language file\'s text changes, or a language file is added (batch ES2)', () => {
    const version = versionWith(video, { en: english, nl: dutch })
    expect(versionWith(video, { en: english, nl: { ...dutch, 'consent.video.purpose': 'De video afspelen.' } })).not.toBe(version)
    expect(versionWith(video, { en: english, nl: dutch, de: { 'consent.video.purpose': 'Das Video abspielen.' } })).not.toBe(version)
    // A text the category does not use changes nothing.
    expect(versionWith(video, { en: { ...english, 'other.text': 'x' }, nl: dutch })).toBe(version)
  })
})
