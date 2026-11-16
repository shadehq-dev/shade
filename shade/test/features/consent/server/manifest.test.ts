import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import '../../../../exports/manifest-parts.ts'
import { consentCategoryVersion, hasSiteHead } from '../../../../features/consent/server/manifest.ts'
import { ConsentCategory } from '../../../../features/consent/shared/consent.ts'
import { derivedCapabilities } from '../../../../kernel/plugins/capabilities/index.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { folderProblems, loadPlugins, validatePlugin } from '../../../../kernel/plugins/loader.ts'
import { activeConsentCategories } from '../../../../features/consent/server/consent.ts'

/*
 * Consent in the manifest (decisions 0018 point 6, 0049 point 9.3, batch B3a): a plugin with site sources or a site
 * head part declares the categories that cover them, or an exemption with a reason.
 */

const text = { nl: 'Video', en: 'Video' }
const video = { key: 'video', label: text, description: text, purpose: { nl: 'De video op de pagina afspelen.', en: 'Play the video on the page.' }, hosts: ['https://player.example.org'], cookies: [{ name: 'vid', firstParty: false, duration: { days: 180 } }], privacyUrl: 'https://player.example.org/privacy' }
const plugin = (changes: Partial<ShadePlugin>): ShadePlugin => ({ name: 'videos', version: '1.0.0', description: 'Videos', ...changes } as ShadePlugin)
const sources = { site: { frame: ['https://player.example.org'] } }

describe('consent for site sources (decision 0049 point 9.3)', () => {
  it('takes site sources each loaded by a category, or an exemption', () => {
    expect(() => validatePlugin(plugin({ allowedSources: sources, consent: { categories: [video] } }))).not.toThrow()
    expect(() => validatePlugin(plugin({ allowedSources: sources, consent: { exempt: { reason: 'Shows our own player, no cookies.' } } }))).not.toThrow()
    // Admin sources need no consent: only the site's visitors are asked.
    expect(() => validatePlugin(plugin({ allowedSources: { admin: { img: ['https://tiles.example.org'] } } }))).not.toThrow()
  })

  it('refuses a site source no category loads from, and a category host the sources do not name', () => {
    expect(() => validatePlugin(plugin({ allowedSources: sources }))).toThrow('its site allowedSources name https://player.example.org: declare the consent category that loads from them, or consent.exempt with the reason they need no consent')
    expect(() => validatePlugin(plugin({ allowedSources: { site: { frame: ['https://player.example.org', 'https://ads.example.org'] } }, consent: { categories: [video] } }))).toThrow('name https://ads.example.org:')
    expect(() => validatePlugin(plugin({ consent: { categories: [video] } }))).toThrow('consent category "video" loads from https://player.example.org, which its site allowedSources do not name')
  })

  it('refuses both an exemption and categories, an exemption without a reason, and a category twice', () => {
    expect(() => validatePlugin(plugin({ allowedSources: sources, consent: { categories: [video], exempt: { reason: 'Needs none, really.' } } }))).toThrow('declare consent categories or consent.exempt, not both')
    expect(() => validatePlugin(plugin({ consent: { exempt: { reason: 'short' } } }))).toThrow('consent.exempt must be { reason }, a reason of 10 to 300 characters')
    expect(() => validatePlugin(plugin({ allowedSources: sources, consent: { categories: [video, video] } }))).toThrow('consent category "video" is declared twice')
  })
})

describe('consent for a site head part (decision 0049 point 9.3)', () => {
  const dirs: string[] = []
  const folder = (index: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), 'shade-consent-'))
    dirs.push(dir)
    if (index !== null) {
      mkdirSync(join(dir, 'site'))
      writeFileSync(join(dir, 'site', 'index.ts'), index)
    }
    return dir
  }
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  })

  it('finds a head part: site/index.ts exporting head', () => {
    expect(hasSiteHead(folder('import Head from \'./Head.astro\'\nexport const head = Head\n'))).toBe(true)
    expect(hasSiteHead(folder('import Head from \'./Head.astro\'\nexport { Head as head }\n'))).toBe(true)
    expect(hasSiteHead(folder('export const blocks = []\n'))).toBe(false)
    expect(hasSiteHead(folder(null))).toBe(false)
  })

  it('asks a plugin with categories and a head part to name the category that gates it (consent.head)', () => {
    const dir = folder('export const head = null\n')
    const categories = { allowedSources: sources, consent: { categories: [video] } }
    expect(folderProblems(plugin(categories), dir)).toEqual(['its site part has a head part: name the consent category that gates it (consent.head)'])
    expect(folderProblems(plugin({ ...categories, consent: { categories: [video], head: 'video' } }), dir)).toEqual([])
    expect(folderProblems(plugin({ ...categories, consent: { categories: [video], head: 'video' } }), folder(null))).toEqual(['consent.head names a category, but its site part has no head part'])
    expect(() => validatePlugin(plugin({ ...categories, consent: { categories: [video], head: 'maps' } }))).toThrow('consent.head names "maps", which is not one of its consent categories')
    expect(() => validatePlugin(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' }, head: 'video' } }))).toThrow('consent.head names "video"')
  })

  it('refuses a head part without categories or an exemption, as shade-plugin build and the loader ask', () => {
    const dir = folder('export const head = null\n')
    expect(folderProblems(plugin({}), dir)).toEqual(['its site part has a head part: declare consent categories for what it loads, or consent.exempt with the reason it needs no consent'])
    expect(folderProblems(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' } } }), dir)).toEqual([])
    expect(folderProblems(plugin({}), folder(null))).toEqual([])
  })
})

describe('consent an owner may choose to ask for (decision 0018 point 7, batch B3d)', () => {
  const statistics = { key: 'statistics', label: text, description: text, purpose: text }
  const asking = (askWhen: unknown, more: Record<string, unknown> = {}) => plugin({ consent: { exempt: { reason: 'Counts page views here, no cookies.' }, categories: [statistics], askWhen, ...more } as never })

  it('takes an exemption and categories together only with askWhen, a function', () => {
    expect(() => validatePlugin(asking(() => false))).not.toThrow()
    expect(() => validatePlugin(asking('yes'))).toThrow('consent.askWhen must be a function (ctx) answering whether to ask')
    expect(() => validatePlugin(plugin({ consent: { exempt: { reason: 'Counts page views here, no cookies.' }, categories: [statistics] } }))).toThrow('declare consent categories or consent.exempt, not both (or both with consent.askWhen)')
    expect(() => validatePlugin(plugin({ consent: { categories: [statistics], askWhen: () => true } }))).toThrow('consent.askWhen needs both consent.exempt')
  })

  it('shows the exemption and the categories on the consent entry, saying which applies when', () => {
    expect(derivedCapabilities(asking(() => false)).consent?.lines).toEqual(['asks for consent instead while its settings say so', 'category statistics', 'exempt: Counts page views here, no cookies.'])
  })

  it('applies the categories only while the plugin asks, and when asking fails', async () => {
    const answers: unknown[] = [false]
    const ask = () => {
      const answer = answers[0]
      if (answer instanceof Error) throw answer
      return answer as boolean
    }
    await loadPlugins([asking(ask)], { db: {} as never, migrate: false })
    try {
      expect(await activeConsentCategories({} as never)).toEqual([])
      answers[0] = true
      expect((await activeConsentCategories({} as never)).map(category => category.key)).toEqual(['videos.statistics'])
      answers[0] = new Error('settings unreadable')
      expect((await activeConsentCategories({} as never)).map(category => category.key)).toEqual(['videos.statistics'])
    } finally {
      await loadPlugins([], { db: {} as never, migrate: false })
    }
  })
})

describe('the consent entry and the version (decision 0049 point 9.3)', () => {
  it('lists the categories\' hosts, cookies and proof, or the exemption, as lines of the consent entry', () => {
    expect(derivedCapabilities(plugin({ allowedSources: sources, consent: { categories: [{ ...video, needsProof: true }] } })).consent?.lines).toEqual([
      'category video (keeps proof of each choice)',
      'category video loads from https://player.example.org',
      'category video sets third-party cookie vid 180 days'
    ])
    expect(derivedCapabilities(plugin({ consent: { exempt: { reason: 'Adds a meta tag, nothing else.' } } })).consent?.lines).toEqual(['exempt: Adds a meta tag, nothing else.'])
    expect(derivedCapabilities(plugin({})).consent).toBeUndefined()
  })

  it('gives a category a version that changes with anything it declares, in either language, and not with key order', () => {
    const base = ConsentCategory.parse(video)
    const version = consentCategoryVersion(base)
    expect(version).toMatch(/^[0-9a-f]{16}$/)
    expect(consentCategoryVersion(ConsentCategory.parse(Object.fromEntries(Object.entries(video).reverse())))).toBe(version)
    for (const changed of [
      { ...video, purpose: { ...video.purpose, nl: 'Anders.' } },
      { ...video, cookies: [{ ...video.cookies[0]!, duration: { days: 365 } }] },
      { ...video, needsProof: true },
      { ...video, privacyUrl: 'https://player.example.org/privacy-2' }
    ]) expect(consentCategoryVersion(ConsentCategory.parse(changed))).not.toBe(version)
  })
})
