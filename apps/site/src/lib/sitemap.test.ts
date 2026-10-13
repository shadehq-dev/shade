import { describe, expect, it } from 'vitest'
import { languageSitemap, sitemapIndex } from './sitemap'

const pages = [
  { id: 'home', locale: 'nl', path: '/', updatedAt: '2026-10-12' },
  { id: 'home', locale: 'en', path: '/en', updatedAt: '2026-10-12' },
  { id: 'about', locale: 'nl', path: '/over-ons', updatedAt: '2026-10-11' },
  { id: 'only-dutch', locale: 'nl', path: '/alleen', updatedAt: '2026-10-10' }
]

describe('sitemaps per language', () => {
  it('indexes one sitemap per language', () => {
    expect(sitemapIndex('https://example.org', ['nl', 'en'])).toContain('<loc>https://example.org/sitemap-nl.xml</loc></sitemap>\n  <sitemap><loc>https://example.org/sitemap-en.xml</loc>')
  })

  it('lists a language its own pages, with the other languages and x-default as alternates', () => {
    const english = languageSitemap('https://example.org', 'en', 'nl', pages)
    expect(english.match(/<loc>/g)).toHaveLength(1)
    expect(english).toContain('<loc>https://example.org/en</loc>')
    expect(english).toContain('hreflang="nl" href="https://example.org"/>')
    expect(english).toContain('hreflang="en" href="https://example.org/en"/>')
    expect(english).toContain('hreflang="x-default" href="https://example.org"/>')

    const dutch = languageSitemap('https://example.org', 'nl', 'nl', pages)
    expect(dutch.match(/<loc>/g)).toHaveLength(3)
    // A page in one language only has no alternates.
    expect(dutch.split('<url>').find(url => url.includes('/alleen'))).not.toContain('xhtml:link')
  })
})
