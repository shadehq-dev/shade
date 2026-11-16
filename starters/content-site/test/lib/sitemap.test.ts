import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sitemapEntries } from '../../src/lib/sitemap.ts'

test('lists each language and each article in every language it has, matched by id across translated slugs', () => {
  const entries = sitemapEntries(
    [
      ['nl', [{ id: '1', updatedAt: '2026-11-01T10:00:00Z', data: { slug: 'fietsen' } }, { id: '2', updatedAt: '2026-11-02T10:00:00Z', data: { slug: 'alleen-nl' } }]],
      ['en', [{ id: '1', updatedAt: '2026-11-03T10:00:00Z', data: { slug: 'cycling' } }]]
    ],
    { list: code => `/${code}/`, article: (code, slug) => `/${code}/articles/${slug}` },
    path => `https://example.org${path}`
  )
  const lists = { nl: 'https://example.org/nl/', en: 'https://example.org/en/' }
  const cycling = { nl: 'https://example.org/nl/articles/fietsen', en: 'https://example.org/en/articles/cycling' }
  assert.deepEqual(entries, [
    { url: lists.nl, alternates: lists },
    { url: lists.en, alternates: lists },
    { url: cycling.nl, lastModified: '2026-11-03T10:00:00Z', alternates: cycling },
    { url: cycling.en, lastModified: '2026-11-03T10:00:00Z', alternates: cycling },
    { url: 'https://example.org/nl/articles/alleen-nl', lastModified: '2026-11-02T10:00:00Z', alternates: { nl: 'https://example.org/nl/articles/alleen-nl' } }
  ])
})
