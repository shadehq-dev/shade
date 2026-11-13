import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { shadePreviewHandle } from '../src/preview.ts'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const ENV = { SHADE_API_URL: 'https://admin.example' }
const INIT = '\n\t\t\t\t{ __sveltekit_x = {}; }\n\t\t\t'

/** A page as SvelteKit answers it, with `kit.csp` set: its policy holds the nonce it put on its own script. */
function page(body: string, policy: string | null = 'script-src \'self\' \'nonce-kit\''): Response {
  const html = `<!doctype html><html><head><style>:root{--a:1}</style><script>mode()</script></head><body><div style="display: contents">${body}<script nonce="kit">${INIT}</script></div></body></html>`
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html', ...(policy ? { 'content-security-policy': policy } : {}) } })
}

const handle = (id: string | null, answer: Response, dev = false) => {
  const resolve = vi.fn(async () => answer)
  return { resolve, answer: shadePreviewHandle(ENV, dev)({ event: { route: { id } }, resolve }) }
}

describe('the preview\'s handle in SvelteKit (decision 0017)', () => {
  it('gives the preview SvelteKit\'s own script sources and the head\'s hashes, never the body\'s, framed only by the admin', async () => {
    const { answer } = handle('/preview', page('<p>Draft</p><script>evil()</script>'))
    const response = await answer
    const policy = response.headers.get('content-security-policy')!
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' 'nonce-kit' ${sha('mode()')};`)
    expect(policy).toContain(`style-src 'self' ${sha(':root{--a:1}')};`)
    expect(policy).not.toContain(sha('evil()'))
    expect(policy).toMatch(/; frame-ancestors 'self' https:\/\/admin\.example$/)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<p>Draft</p>')
  })

  it('keeps the preview\'s data out of caches too, in a route group too, and leaves every other page as SvelteKit answered it', async () => {
    const data = await handle('/(site)/preview', Response.json({ type: 'data' })).answer
    expect(data.headers.get('cache-control')).toBe('no-store')
    expect(data.headers.get('content-security-policy')).toBeNull()
    const other = page('<p>About</p>')
    expect(await handle('/about', other).answer).toBe(other)
    expect(await handle('/preview/canvas', other).answer).toBe(other)
    expect(await handle(null, other).answer).toBe(other)
  })

  it('refuses to send the preview without SvelteKit\'s own sources (kit.csp unset): its script would not run', async () => {
    await expect(handle('/preview', page('<p>Draft</p>', null)).answer).rejects.toThrow(/kit\.csp.*https:\/\/docs\.shadehq\.dev\/developers\/frameworks#sveltekit-content-security-policy/)
  })

  it('sends no policy in development, whose own scripts it would block', async () => {
    const response = await handle('/preview', page('<p>Draft</p>', null), true).answer
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
