import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { headData, resolvePage } from '@shadecms/render'
import { FIXTURES, normalizeHtml } from '@shadecms/render/conformance'
import { shadeMetadata, ShadeTree } from './tree'

describe('ShadeTree for Next.js: the conformance suite (decision 0063)', () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.checks}`, () => {
      const html = renderToStaticMarkup(<ShadeTree result={resolvePage(fixture.input)} />)
      expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
    })
  }
})

describe('shadeMetadata', () => {
  it('gives Next the head data as Metadata', () => {
    const head = headData({ title: 'Over ons', description: 'Wie', canonical: 'https://example.org/over', alternates: { nl: 'https://example.org/over', en: 'https://example.org/en/about' }, language: 'nl', image: { url: 'https://cms.example.org/a.jpg', alt: 'Voorbeeld', width: 1200 }, noindex: true })
    expect(shadeMetadata(head)).toEqual({
      title: 'Over ons',
      description: 'Wie',
      alternates: { canonical: 'https://example.org/over', languages: { nl: 'https://example.org/over', en: 'https://example.org/en/about' } },
      openGraph: { title: 'Over ons', type: 'website', description: 'Wie', url: 'https://example.org/over', locale: 'nl', images: [{ url: 'https://cms.example.org/a.jpg', alt: 'Voorbeeld', width: 1200 }] },
      twitter: { card: 'summary_large_image' },
      robots: { index: false }
    })
  })
})
