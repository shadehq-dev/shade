import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { inlineScriptHashes, withContentSecurity } from './content-security'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const options = { visitorApiUrl: 'https://cms.example/' }

describe('content security policy', () => {
  it('hashes the inline scripts that run, not structured data or script files', () => {
    const html = '<script>count()</script><script type="module">go()</script><script type="application/ld+json">{}</script><script src="/a.js"></script>'
    expect(inlineScriptHashes(html)).toEqual([sha('count()'), sha('go()')])
  })

  it('puts the policy right after the charset, once', () => {
    const html = '<html><head><meta charset="utf-8" /><title>x</title><script>count()</script></head></html>'
    const out = withContentSecurity(html, options)
    expect(out).toMatch(/^<html><head><meta charset="utf-8" \/><meta http-equiv="content-security-policy" content="[^"]+"><title>/)
    const policy = /content="([^"]+)"/.exec(out)![1]!
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' ${sha('count()')}`)
    expect(policy).toContain('connect-src \'self\' https://cms.example;')
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(withContentSecurity(out, options)).toBe(out)
  })
})
