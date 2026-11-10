import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ContentSource } from '@shadestack/core/schema'
import { CONTENT_SOURCE, inlineScriptHashes, inlineStyleHashes, pageContentSources, previewPolicy, sitePolicy, styleAttributeHashes, withContentSecurity } from '../../src/integrations/content-security.ts'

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

  it('allows a page\'s style attributes by hash with \'unsafe-hashes\', only on a page that has some', () => {
    // A known value: sha256 of `object-position: 50% 25%`, an image's focal point.
    const focal = '\'sha256-xdnqKzXnjboNXvr37yi8NzT2JgTmqtyrc3n1Fz2oiWw=\''
    const html = '<style>.a{}</style><img src="/a.jpg" alt="" style="object-position: 50% 25%"><img src="/b.jpg" alt="" style="object-position: 50% 25%">'
    expect(styleAttributeHashes(html)).toEqual([focal])
    expect(sitePolicy(html, options)).toContain(`style-src 'self' ${sha('.a{}')} 'unsafe-hashes' ${focal};`)
    expect(sitePolicy('<style>.a{}</style><img src="/a.jpg" alt="">', options)).not.toContain('unsafe-hashes')
  })

  it('hashes a style attribute\'s value as the browser reads it', () => {
    const value = 'font-family: "A&B"'
    // Either quotes or none, character references decoded, the name in any case: one value, one hash.
    const html = '<p style="font-family: &quot;A&amp;B&quot;">x</p><p STYLE=\'font-family: "A&#38;B"\'>y</p><p data-x="a > b" style = "font-family: &#x22;A&B&#34;">z</p>'
    expect(styleAttributeHashes(html)).toEqual([sha(value)])
    expect(sha(value)).toBe('\'sha256-I0XjsYrYCN+jj0cDt8vARMpKWqzEsr+mXLeBuNzN/O0=\'')
    expect(styleAttributeHashes('<div style=color:red></div>')).toEqual([sha('color:red')])
    // Line breaks as the browser reads them, in attributes and blocks alike (a file checked out with CRLF).
    expect(styleAttributeHashes('<p style="a:b;\r\nc:d"></p>')).toEqual([sha('a:b;\nc:d')])
    expect(inlineStyleHashes('<style>.a{}\r\n.b{}\r</style>')).toEqual([sha('.a{}\n.b{}\n')])
    // Only a tag's first style counts; an empty one is hashed as it is.
    expect(styleAttributeHashes('<p style="a:b" style="c:d"></p><i style></i>')).toEqual([sha('a:b'), sha('')])
    // Not attributes: other attributes' values, text, comments, and what scripts and styles hold.
    expect(styleAttributeHashes('<p data-style="style=x" title=\'style="y"\'>style="z"</p><!-- <b style="c"> --><script>"<b style=\\"d\\">"</script><style>/* <b style="e"> */</style><textarea style="f:g"><b style="h"></textarea>')).toEqual([sha('f:g')])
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
    // Its styles by hash too: the canvas writes what the editor changes into constructed style sheets.
    const preview = previewPolicy('<style>.a{}</style><img style="object-position: 50% 25%">', { ...options, adminOrigin: 'https://admin.example' })
    expect(preview).toContain(`style-src 'self' ${sha('.a{}')} 'unsafe-hashes' ${sha('object-position: 50% 25%')};`)
    expect(preview).not.toContain('unsafe-inline')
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
