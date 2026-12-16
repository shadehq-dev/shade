import { describe, expect, it } from 'vitest'
import { ContentSource, ContentSources, mergeContentSources, withContentSources } from '../../../../../modules/content/entries/shared/content-sources.ts'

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

  it('refuses a wildcard for scripts, which could be any tenant of a shared host, and leaves one stored before out', () => {
    expect(ContentSources.safeParse({ script: ['https://*.github.io'] }).success).toBe(false)
    expect(ContentSources.safeParse({ script: ['https://cdn.example.com'], frame: ['https://*.maps.example.com'] }).success).toBe(true)
    expect(withContentSources([['script-src', '\'self\'']], { script: ['https://*.workers.dev', 'https://cdn.example.com'] })).toEqual([
      ['script-src', '\'self\'', 'https://cdn.example.com']
    ])
  })
})
