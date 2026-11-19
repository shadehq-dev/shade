import { describe, expect, it } from 'vitest'
import type { PublishedSiteData } from '@shadestack/core/schema'
import { serverIslandPayload, type PublishedPage } from '@shadestack/render'
import { ShadeApiError } from '@shadestack/core/sdk'
import { mergeInteractions, nodesWithInteractions, pageAddress, pageLanguages, renderInputFor, renderPublishedPage } from '../src/render.ts'

const FADE = { tree: 'page-1', id: 'fade', trigger: { on: 'load' }, targets: ['h'], steps: [{ targets: ['h'], keyframes: [{ offset: 0, opacity: 0 }, { offset: 1, opacity: 1 }], duration: 300, delay: 0, at: 0, easing: 'ease', iterations: 1, direction: 'normal' }], reducedMotion: 'opacity' }

const page = {
  id: 'page-1',
  locale: 'nl',
  alternates: { nl: 'https://example.org/over', en: 'https://example.org/en/about' },
  entry: { title: 'Over ons' },
  tree: { version: 2, nodes: [{ id: 'h', type: 'element', tag: 'h1', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { nl: 'Over ons', en: 'About us' } } }] }] },
  components: {},
  media: {},
  links: {},
  localStyles: ['h'],
  interactions: { version: 1, interactions: [FADE] }
} as unknown as PublishedPage

const site = { settings: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: ['en'] }, timeZone: 'Europe/Amsterdam' } } as unknown as PublishedSiteData

describe('rendering a published page (review rendering 1)', () => {
  it('gives resolvePage the page\'s tree, its styles\' and interactions\' markers, the site and its languages', () => {
    const input = renderInputFor(page, { site, sources: new Map() })
    expect(input).toMatchObject({ treeId: 'page-1', locale: 'nl', defaultLocale: 'nl', timeZone: 'Europe/Amsterdam', site: { name: 'Voorbeeld' }, entry: { title: 'Over ons' } })
    expect(input.localStyles).toEqual({ 'page-1': { h: true } })
    expect(input.interactionNodes).toEqual({ 'page-1': { h: true } })
    // Its id, which a route call may send (the forms plugin's "Sent from", batch E3c).
    expect(input.page).toMatchObject({ id: 'page-1' })
    expect(pageLanguages(page).map(language => [language.code, language.current])).toEqual([['nl', true], ['en', false]])
  })

  it('fetches the site and renders the page in its language', async () => {
    const asked: string[] = []
    const client = {
      site: async (locale?: string) => {
        asked.push(`site ${locale}`)
        return site
      },
      data: async () => ({ items: [] })
    } as never
    const { result } = await renderPublishedPage(page, { client })
    expect(asked).toEqual(['site nl'])
    expect(result.issues).toEqual([])
    expect(JSON.stringify(result.nodes)).toContain('Over ons')
    expect(result.interactions).toEqual(['page-1:h'])
  })

  it('asks each data source with the page\'s address, so a menu marks the page shown, per page and language', async () => {
    const asked: unknown[][] = []
    const client = { site: async () => site, data: async (...args: unknown[]) => (asked.push(args), { items: [] }) } as never
    const menu = { version: 2, nodes: [{ id: 'm', type: 'each', source: { kind: 'literal', value: { source: 'events.upcoming' } }, item: 'item', children: [] }] }
    await renderPublishedPage({ ...page, path: '/over', tree: menu } as never, { client })
    expect(asked).toEqual([['events.upcoming', {}, 'nl', '/over']])
    // A header for a site's own page (a layout without a path): its address in its language.
    expect(pageAddress({ locale: 'en', alternates: { nl: '/account', en: '/en/account' } })).toBe('/en/account')
    expect(pageAddress({ locale: 'en', alternates: {} })).toBeUndefined()
  })

  it('fails on a data source that could not be read, or with strict off says so; a source that is gone gives none', async () => {
    const menu = { version: 2, nodes: [{ id: 'm', type: 'each', source: { kind: 'literal', value: { source: 'events.upcoming' } }, item: 'item', children: [] }] }
    const failing = (error: Error) => ({ site: async () => site, data: async () => Promise.reject(error) }) as never
    const unavailable = new ShadeApiError(503, 'Service Unavailable')
    await expect(renderPublishedPage({ ...page, tree: menu } as never, { client: failing(unavailable) })).rejects.toBe(unavailable)
    await expect(renderPublishedPage({ ...page, tree: menu } as never, { client: failing(new TypeError('fetch failed')) })).rejects.toThrow('fetch failed')
    const { result } = await renderPublishedPage({ ...page, tree: menu } as never, { client: failing(unavailable) }, { strict: false })
    expect(result.issues.filter(issue => issue.code === 'data')).toEqual([{ code: 'data', place: 'source', reason: 'events.upcoming could not be read (503)' }])
    // Gone (404): none, and nothing to say, strict or not.
    const gone = await renderPublishedPage({ ...page, tree: menu } as never, { client: failing(new ShadeApiError(404, 'Not Found')) })
    expect(gone.result.issues.filter(issue => issue.code === 'data')).toEqual([])
  })

  it('gives the result resolvePage made, not a copy, so its deferred server islands\' payloads stay readable (decision 0017)', async () => {
    const island = { id: 'si', type: 'island', render: 'server', children: [{ id: 'p', type: 'element', tag: 'p', children: [] }] }
    const client = { site: async () => site, data: async () => ({ items: [] }) } as never
    const { result } = await renderPublishedPage({ ...page, tree: { version: 2, nodes: [island] } } as never, { client }, { deferIslands: true })
    expect(result.issues).toEqual([])
    // `ShadeTree` and `sealServerIslands` read each payload from the result object itself: a copy has none.
    expect(serverIslandPayload(result, 'si')).toMatchObject({ key: 'si' })
  })

  it('names each language in itself, the default first, and marks the one the page is in (editor plan C5c)', () => {
    expect(pageLanguages({ locale: 'en', alternates: { nl: '/over-ons', en: '/en/about-us' } })).toEqual([
      { code: 'nl', name: 'Nederlands', url: '/over-ons', current: false },
      { code: 'en', name: 'English', url: '/en/about-us', current: true }
    ])
    expect(pageLanguages({ locale: 'nl', alternates: { nl: '/' } })).toEqual([{ code: 'nl', name: 'Nederlands', url: '/', current: true }])
  })

  it('reads interactions only when they read as interactions, and merges a page\'s with its header\'s once', () => {
    expect(nodesWithInteractions(null)).toEqual({})
    expect(nodesWithInteractions({ version: 99 })).toEqual({})
    expect(mergeInteractions(page.interactions, null, page.interactions)).toEqual({ version: 1, interactions: [FADE] })
    expect(mergeInteractions(undefined, {})).toBeNull()
  })
})
