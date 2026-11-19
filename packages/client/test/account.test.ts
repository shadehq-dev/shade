import { describe, expect, it } from 'vitest'
import { ShadeApiError } from '@shadestack/core/sdk'
import { callAccountRoute } from '../src/account.ts'

/** A fetch that records what it was asked and answers `answer`. */
function recording(answer: Response) {
  const calls: { url: string, init: RequestInit }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

describe('callAccountRoute', () => {
  it('calls the plugin\'s visitor route on the frontend\'s own origin, with the visitor\'s cookies', async () => {
    const { calls, fetch } = recording(Response.json({ items: [] }))
    expect(await callAccountRoute('wishlist', '/items', { fetch, query: { page: 2, tag: ['a', 'b'], skip: undefined } })).toEqual({ items: [] })
    expect(calls[0]!.url).toBe('/api/v1/account/wishlist/items?page=2&tag=a&tag=b')
    expect(calls[0]!.init).toMatchObject({ method: 'GET', credentials: 'include' })
    expect(calls[0]!.init.body).toBeUndefined()
  })

  it('sends a body as JSON, with an idempotency key, to SHADE\'s own address when given', async () => {
    const { calls, fetch } = recording(new Response(null, { status: 204 }))
    expect(await callAccountRoute('wishlist', '/items', { fetch, method: 'POST', body: { sku: 'A-1' }, idempotencyKey: 'key-12345678', baseUrl: 'https://admin.example.test/' })).toBeNull()
    expect(calls[0]!.url).toBe('https://admin.example.test/api/v1/account/wishlist/items')
    expect(calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'include', body: '{"sku":"A-1"}', headers: { 'content-type': 'application/json', 'idempotency-key': 'key-12345678' } })
  })

  it('throws SHADE\'s error for a refusal: 401 for a visitor who is not signed in', async () => {
    const { fetch } = recording(Response.json({ error: { code: 'UNAUTHORIZED', message: 'Sign in first' } }, { status: 401 }))
    const error = await callAccountRoute('wishlist', '/items', { fetch }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ShadeApiError)
    expect(error).toMatchObject({ status: 401, code: 'UNAUTHORIZED', message: 'Sign in first' })
  })

  it('throws ShadeApiError for a 2xx answer that is not JSON (a proxy answering with an HTML page)', async () => {
    const { fetch } = recording(new Response('<!doctype html><p>Home</p>', { status: 200, headers: { 'content-type': 'text/html' } }))
    const error = await callAccountRoute('wishlist', '/items', { fetch }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ShadeApiError)
    expect(error).toMatchObject({ status: 200, code: 'INTERNAL', message: 'wishlist/items did not answer JSON' })
  })

  it('refuses a plugin name or a path that would leave the plugin\'s routes', async () => {
    const { calls, fetch } = recording(Response.json(null))
    await expect(callAccountRoute('../auth', '/sign-out', { fetch })).rejects.toThrow(TypeError)
    for (const path of ['items', '/../auth/sign-out', '/%2E%2e/auth/sign-out', '/items?all=1', '/items\\..\\..\\auth\\sign-out', '/\\..\\auth', '/items%5c..%5c..%5cauth', '/items%5C..%5Cauth', '/a\\b']) {
      await expect(callAccountRoute('wishlist', path, { fetch })).rejects.toThrow(TypeError)
    }
    expect(calls).toEqual([])
  })
})
