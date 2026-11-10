import { describe, expect, it } from 'vitest'
import { headData } from '../src/head.ts'
import { sitemapXml } from '../src/sitemap.ts'

describe('structured data (JSON-LD) in the head', () => {
  it('writes each object as JSON no text in it can end its script', () => {
    const head = headData({ title: 'Event', structuredData: [{ '@context': 'https://schema.org', '@type': 'Event', 'name': '</script><script>alert(1)</script> & more', 'startDate': '2026-11-01' }] })
    expect(head.jsonLd).toHaveLength(1)
    const json = head.jsonLd![0]!
    expect(json).not.toMatch(/[<>&]/)
    expect(JSON.parse(json)).toEqual({ '@context': 'https://schema.org', '@type': 'Event', 'name': '</script><script>alert(1)</script> & more', 'startDate': '2026-11-01' })
  })

  it('leaves out what is not plain JSON, and gives none without it', () => {
    const head = headData({ title: 'x', structuredData: [{ when: new Date() } as never, { n: Number.NaN }, 'text' as never] })
    expect(head.jsonLd).toBeUndefined()
    expect(head.issues).toEqual(['Structured data 1 is not plain JSON', 'Structured data 2 is not plain JSON', 'Structured data 3 is not plain JSON'])
    expect(headData({ title: 'x' })).not.toHaveProperty('jsonLd')
  })
})

describe('sitemapXml', () => {
  it('lists the pages with their other languages, every value escaped', () => {
    const { xml, issues } = sitemapXml([
      { url: 'https://example.org/over?a=1&b=2', lastModified: '2026-10-18', alternates: { 'en': 'https://example.org/en/about', 'x"y': 'https://example.org/x' } },
      { url: 'javascript:alert(1)' },
      { url: '/relative' },
      { url: 'https://example.org/', lastModified: 'yesterday' }
    ])
    expect(xml).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
      + '  <url>\n    <loc>https://example.org/over?a=1&amp;b=2</loc>\n    <lastmod>2026-10-18</lastmod>\n    <xhtml:link rel="alternate" hreflang="en" href="https://example.org/en/about"/>\n  </url>\n'
      + '  <url>\n    <loc>https://example.org/</loc>\n  </url>\n</urlset>\n')
    expect(issues).toEqual([
      'Page 1\'s address in x"y is left out',
      'Page 2 has no absolute http(s) address',
      'Page 3 has no absolute http(s) address',
      'Page 4\'s last change is not an ISO date'
    ])
  })
})
