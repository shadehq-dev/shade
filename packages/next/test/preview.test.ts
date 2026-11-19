import { beforeEach, describe, expect, it, vi } from 'vitest'
import { revalidateRoute, shadePreviewNonce, shadePreviewProxy } from '../src/preview.ts'

const revalidatePath = vi.fn()
vi.mock('next/cache.js', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))
const requestHeaders = new Headers()
vi.mock('next/headers.js', () => ({ headers: async () => requestHeaders }))

const ENV = { NODE_ENV: 'production', SHADE_API_URL: 'https://admin.example', SHADE_ACCOUNT_URL: 'https://example.org' }

describe('the preview route\'s proxy (decision 0017)', () => {
  it('answers 400 without a token, as SHADE\'s own site does, never cached', async () => {
    const answer = await shadePreviewProxy(new Request('https://example.org/preview'), ENV)
    expect(answer.status).toBe(400)
    expect(await answer.text()).toBe('Missing preview token')
    expect(answer.headers.get('cache-control')).toBe('no-store')
  })

  it('gives the page a fresh nonce, which Next puts on its own scripts, in the policy that only the admin may frame', async () => {
    const first = await shadePreviewProxy(new Request('https://example.org/preview?token=t'), ENV)
    const second = await shadePreviewProxy(new Request('https://example.org/preview?token=t'), ENV)
    const nonce = first.headers.get('x-middleware-request-x-nonce')
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
    expect(second.headers.get('x-middleware-request-x-nonce')).not.toBe(nonce)
    const policy = first.headers.get('content-security-policy')!
    // Next reads the nonce from the request's policy (the override headers), the browser from the response's.
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy)
    expect(first.headers.get('x-middleware-override-headers')).toContain('content-security-policy')
    expect(first.headers.get('x-middleware-next')).toBe('1')
    expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' 'nonce-${nonce}';`)
    expect(policy).toContain(`style-src 'self' 'nonce-${nonce}';`)
    expect(policy).toContain('connect-src \'self\' https://example.org;')
    expect(policy).toMatch(/; frame-ancestors 'self' https:\/\/admin\.example$/)
    expect(policy).not.toContain('unsafe-inline')
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(first.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(first.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('sends no policy in development, whose own scripts it would block, and still keeps the draft out of caches', async () => {
    const answer = await shadePreviewProxy(new Request('https://example.org/preview?token=t'), { ...ENV, NODE_ENV: 'development' })
    expect(answer.headers.get('content-security-policy')).toBeNull()
    expect(answer.headers.get('x-middleware-request-x-nonce')).toBeNull()
    expect(answer.headers.get('cache-control')).toBe('no-store')
  })

  it('gives the page the nonce for its own style blocks', async () => {
    requestHeaders.set('x-nonce', 'abc')
    expect(await shadePreviewNonce()).toBe('abc')
    requestHeaders.delete('x-nonce')
    expect(await shadePreviewNonce()).toBeUndefined()
  })
})

describe('the revalidate route (SHADE\'s build hook)', () => {
  beforeEach(() => {
    revalidatePath.mockClear()
  })

  it('revalidates every page of the site for the token it was given', async () => {
    const answer = await revalidateRoute({ SHADE_REBUILD_TOKEN: 'secret' })(new Request('https://example.org/shade-rebuild?token=secret', { method: 'POST' }))
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ revalidated: true })
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout')
  })

  it('revalidates nothing for a wrong token, a GET, or while the site has no token', async () => {
    expect((await revalidateRoute({ SHADE_REBUILD_TOKEN: 'secret' })(new Request('https://example.org/shade-rebuild?token=nope', { method: 'POST' }))).status).toBe(401)
    expect((await revalidateRoute({ SHADE_REBUILD_TOKEN: 'secret' })(new Request('https://example.org/shade-rebuild?token=secret'))).status).toBe(405)
    expect((await revalidateRoute({})(new Request('https://example.org/shade-rebuild?token=', { method: 'POST' }))).status).toBe(401)
    expect(revalidatePath).not.toHaveBeenCalled()
  })
})
