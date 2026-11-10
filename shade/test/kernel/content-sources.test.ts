import { describe, expect, it } from 'vitest'
import { ContentSource, mergeContentSources, withContentSources } from '../../kernel/content-sources.ts'

describe('content sources', () => {
  it('takes only https host names, optionally with a port or for subdomains', () => {
    for (const source of ['https://maps.example.com', 'https://*.example.com', 'https://tiles.example.com:8443']) expect(ContentSource.safeParse(source).success).toBe(true)
    for (const source of ['http://maps.example.com', 'https://maps.example.com/x', 'https://*', '*', '\'unsafe-eval\'', 'https://localhost', 'data:']) expect(ContentSource.safeParse(source).success).toBe(false)
  })

  it('merges several plugins without duplicates, and extends or adds the directives', () => {
    const merged = mergeContentSources([{ img: ['https://a.example.com'] }, undefined, { img: ['https://a.example.com', 'https://b.example.com'], frame: ['https://c.example.com'] }])
    expect(merged).toEqual({ img: ['https://a.example.com', 'https://b.example.com'], frame: ['https://c.example.com'] })
    expect(withContentSources([['default-src', '\'self\''], ['img-src', '\'self\'', 'data:']], merged)).toEqual([
      ['default-src', '\'self\''],
      ['img-src', '\'self\'', 'data:', 'https://a.example.com', 'https://b.example.com'],
      ['frame-src', '\'self\'', 'https://c.example.com']
    ])
  })
})
