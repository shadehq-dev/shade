import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { adminPolicy, inlineScriptHashes } from './csp'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const page = [
  '<script type="importmap">{"imports":{}}</script>',
  '<script>window.__NUXT__={}</script>',
  '<script type="module" src="/_nuxt/entry.js" crossorigin></script>',
  '<script type="application/json" id="__NUXT_DATA__">[1]</script>'
].join('')

describe('admin content security policy', () => {
  it('allows exactly the inline scripts of the page, by hash', () => {
    expect(inlineScriptHashes(page)).toEqual([sha('{"imports":{}}'), sha('window.__NUXT__={}')])
  })

  it('allows the media origin, the site preview, and no framing of the admin', () => {
    const policy = adminPolicy({ html: page, mediaBaseUrl: 'https://media.example/bucket', siteOrigin: 'https://www.example' })
    const directives = Object.fromEntries(policy.split('; ').map(part => [part.split(' ')[0], part.split(' ').slice(1)]))
    expect(directives['script-src']).toEqual(['\'self\'', sha('{"imports":{}}'), sha('window.__NUXT__={}')])
    expect(directives['script-src']).not.toContain('\'unsafe-inline\'')
    expect(directives['img-src']).toContain('https://media.example')
    expect(directives['frame-src']).toContain('https://www.example')
    expect(directives['frame-ancestors']).toEqual(['\'none\''])
    expect(directives['object-src']).toEqual(['\'none\''])
  })
})
