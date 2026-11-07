import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ContentSource } from '@shadestack/core/schema'
import { CONTENT_SOURCE, inlineScriptHashes, inlineStyleHashes, pageContentSources, previewPolicy, sitePolicy, withContentSecurity } from '../../src/integrations/content-security'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const options = { userApiUrl: 'https://admin.example/' }

describe('content security policy', () => {
  it('hashes the inline scripts that run, not structured data or script files', () => {
    const html = '<script>count()</script><script type="module">go()</script><script type="application/ld+json">{}</script><script src="/a.js"></script>'
    expect(inlineScriptHashes(html)).toEqual([sha('count()'), sha('go()')])
  })

  it('hashes the page\'s style blocks, and allows no other inline style', () => {
    const html = '<style data-shade-styles>.card{color:red}</style><style>:root{--color-primary:#171717}</style><style>.card{color:red}</style><link rel="stylesheet" href="/styles/a.css">'
    expect(inlineStyleHashes(html)).toEqual([sha('.card{color:red}'), sha(':root{--color-primary:#171717}')])
    const policy = sitePolicy(html, options)
    expect(policy).toContain(`style-src 'self' ${sha('.card{color:red}')} ${sha(':root{--color-primary:#171717}')};`)
    expect(policy).not.toContain('unsafe-inline')
    expect(sitePolicy('<p>No styles</p>', options)).toContain('style-src \'self\';')
  })

  it('puts the policy right after the charset, once', () => {
    const html = '<html><head><meta charset="utf-8" /><title>x</title><script>count()</script></head></html>'
    const out = withContentSecurity(html, options)
    expect(out).toMatch(/^<html><head><meta charset="utf-8" \/><meta http-equiv="content-security-policy" content="[^"]+"><title>/)
    const policy = /content="([^"]+)"/.exec(out)![1]!
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' ${sha('count()')}`)
    expect(policy).toContain('connect-src \'self\' https://admin.example;')
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(withContentSecurity(out, options)).toBe(out)
  })

  it('gives the preview the same policy as a header, framed only by the admin', () => {
    const policy = previewPolicy('<script>bridge()</script>', { ...options, mediaBaseUrl: 'https://admin.example/uploads', adminOrigin: 'https://admin.example/admin' })
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' ${sha('bridge()')}`)
    expect(policy).toContain(`img-src 'self' data: https://admin.example`)
    expect(policy).toContain(`font-src 'self' data: https://admin.example`)
    expect(policy).toMatch(/; frame-ancestors 'self' https:\/\/admin\.example$/)
    // The canvas writes styles as the editor changes them: no hash can name them ahead.
    expect(previewPolicy('<style>.a{}</style>', { ...options, adminOrigin: 'https://admin.example' })).toContain('style-src \'self\' \'unsafe-inline\';')
  })

  it('adds the outside hosts of switched-on plugins, read only from the head', () => {
    const sources = '{&quot;frame&quot;:[&quot;https://maps.example.com&quot;],&quot;img&quot;:[&quot;https://tiles.example.com&quot;]}'
    const page = `<html><head><meta charset="utf-8"><meta name="shade-content-sources" content="${sources}"></head><body></body></html>`
    expect(pageContentSources(page)).toEqual({ frame: ['https://maps.example.com'], img: ['https://tiles.example.com'] })
    const policy = sitePolicy(page, options)
    expect(policy).toContain(`img-src 'self' data: https://tiles.example.com`)
    expect(policy).toContain(`frame-src 'self' https://maps.example.com`)

    // In the body (content that slipped through), or not https host names: ignored.
    expect(pageContentSources(`<html><head></head><body><meta name="shade-content-sources" content="${sources}"></body></html>`)).toEqual({})
    expect(pageContentSources('<html><head><meta name="shade-content-sources" content="{&quot;script&quot;:[&quot;*&quot;]}"></head></html>')).toEqual({})
  })

  it('accepts the same outside hosts as the plugin loader', () => {
    for (const source of ['https://maps.example.com', 'https://*.example.com', 'https://a.example.com:8443', 'http://a.example.com', 'https://a.example.com/x', 'https://*', '*', 'https://localhost']) {
      expect(CONTENT_SOURCE.test(source)).toBe(ContentSource.safeParse(source).success)
    }
  })
})
