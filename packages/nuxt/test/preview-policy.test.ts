import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { previewPageHeaders } from '../src/preview-policy.ts'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const ENV = { SHADE_API_URL: 'https://admin.example' }

describe('the preview page\'s headers in Nuxt (decision 0017)', () => {
  it('hashes only what Nuxt and the app\'s head wrote, never the page\'s body, and lets only the admin frame it', () => {
    const headers = previewPageHeaders({
      head: ['<style>:root{--a:1}</style><script>mode()</script><script type="application/ld+json">{}</script>'],
      bodyAppend: ['<script type="application/json" id="__NUXT_DATA__">[]</script><script>window.__NUXT__={}</script>'],
      body: ['<div id="__nuxt"><script>evil()</script><style>p{}</style></div>']
    }, ENV, false)
    const policy = headers['content-security-policy']!
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' ${sha('mode()')} ${sha('window.__NUXT__={}')};`)
    expect(policy).toContain(`style-src 'self' ${sha(':root{--a:1}')};`)
    expect(policy).not.toContain(sha('evil()'))
    expect(policy).not.toContain(sha('p{}'))
    expect(policy).toMatch(/; frame-ancestors 'self' https:\/\/admin\.example$/)
    expect(headers).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' })
  })

  it('sends no policy in development, whose own scripts it would block', () => {
    const headers = previewPageHeaders({ head: [], bodyAppend: [], body: [] }, ENV, true)
    expect(headers['content-security-policy']).toBeUndefined()
    expect(headers['cache-control']).toBe('no-store')
  })
})
