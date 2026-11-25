import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { adminPolicy, inlineScriptHashes } from '../../src/http/csp.ts'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const page = [
  '<script type="importmap">{"imports":{}}</script>',
  '<script>window.__NUXT__={}</script>',
  '<script type="module" src="/_nuxt/entry.js" crossorigin></script>',
  '<script type="application/json" id="__NUXT_DATA__">[1]</script>',
  '<script type="application/ld+json">{"@type":"WebSite"}</script>'
].join('')

describe('admin content security policy', () => {
  it('allows exactly the inline scripts of the page, by hash', () => {
    expect(inlineScriptHashes(page)).toEqual([sha('{"imports":{}}'), sha('window.__NUXT__={}')])
  })

  it('hashes a script with its line breaks as the browser reads them', () => {
    expect(inlineScriptHashes('<script>a()\r\nb()\rc()</script>')).toEqual([sha('a()\nb()\nc()')])
  })

  it('allows the media origin, the site preview, and no framing of the admin', () => {
    const policy = adminPolicy({ html: page, mediaBaseUrl: 'https://media.example/bucket', frameOrigins: ['https://www.example'] })
    const directives = Object.fromEntries(policy.split('; ').map(part => [part.split(' ')[0], part.split(' ').slice(1)]))
    expect(directives['script-src']).toEqual(['\'self\'', sha('{"imports":{}}'), sha('window.__NUXT__={}')])
    expect(directives['script-src']).not.toContain('\'unsafe-inline\'')
    expect(directives['img-src']).toContain('https://media.example')
    // Only the preview: never every https: page.
    expect(directives['frame-src']).toEqual(['\'self\'', 'https://www.example'])
    expect(directives['frame-ancestors']).toEqual(['\'none\''])
    expect(directives['object-src']).toEqual(['\'none\''])
  })

  it('adds the outside hosts plugins declare for their admin screens', () => {
    const policy = adminPolicy({ html: '', mediaBaseUrl: '/uploads', frameOrigins: ['https://www.example.test'], sources: { img: ['https://tiles.example.com'], frame: ['https://maps.example.com'], connect: ['not a host'] } })
    expect(policy).toContain(`img-src 'self' data: blob: http://localhost https://tiles.example.com`)
    expect(policy).toContain(`frame-src 'self' https://www.example.test https://maps.example.com;`)
    expect(policy).toContain(`connect-src 'self';`)
  })
})
