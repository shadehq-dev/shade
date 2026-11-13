import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { headOf } from '../src/policy.ts'
import { scriptHashes, styleHashes } from '../src/content-security.ts'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

describe('the hashes of what a page wrote itself (decision 0017 point 6)', () => {
  it('hashes the inline scripts and style blocks in the markup it is given, never JSON data or a script file', () => {
    const markup = '<script>mode()</script><script type="module">go()</script><script src="/a.js"></script><script type="application/ld+json">{}</script><script type="application/json">[]</script><style>:root{}</style>'
    expect(scriptHashes(markup)).toEqual([sha('mode()'), sha('go()')])
    expect(styleHashes(markup)).toEqual([sha(':root{}')])
  })

  it('reads line breaks as the browser does, and gives each hash once', () => {
    expect(scriptHashes('<script>a()\r\nb()\r</script><script>a()\nb()\n</script>')).toEqual([sha('a()\nb()\n')])
  })

  it('gives the head of a page only: what the body holds is never the page\'s own', () => {
    const html = '<html><head><style>h1{}</style></head><body><script>evil()</script></body></html>'
    expect(headOf(html)).toBe('<style>h1{}</style>')
    expect(scriptHashes(headOf(html))).toEqual([])
    expect(headOf('<p>no head</p>')).toBe('')
  })
})
