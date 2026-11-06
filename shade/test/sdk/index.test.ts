import { describe, expect, it, vi } from 'vitest'
import { createShadeClient, ShadeApiError } from '../../sdk/index'

function mockFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
}

describe('createShadeClient', () => {
  it('sends the bearer token and query parameters', async () => {
    const fetch = mockFetch(200, { id: 'x' })
    const client = createShadeClient({ baseUrl: 'https://admin.test/', token: 'shd_abc', fetch })
    await client.page('services/web')
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.toString()).toBe('https://admin.test/api/v1/content/website/pages/by-slug?slug=services%2Fweb')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer shd_abc')
  })

  it('reads the site\'s pages, redirects and preview under the website plugin\'s prefix (decision 0013)', async () => {
    const fetch = mockFetch(200, [])
    const client = createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch })
    await client.pages()
    await client.redirects()
    await client.preview('tok')
    const urls = (fetch.mock.calls as unknown as [URL][]).map(([url]) => url.toString())
    expect(urls).toEqual([
      'https://admin.test/api/v1/content/website/pages',
      'https://admin.test/api/v1/content/website/redirects',
      'https://admin.test/api/v1/content/website/preview?token=tok'
    ])
  })

  it('throws ShadeApiError with the API error body', async () => {
    const client = createShadeClient({
      baseUrl: 'https://admin.test',
      token: 't',
      fetch: mockFetch(404, { error: { code: 'NOT_FOUND', message: 'Page not found' } })
    })
    const error = await client.page('nope').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ShadeApiError)
    expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'Page not found', isNotFound: true })
  })

  it('skips the request for an empty media list', async () => {
    const fetch = mockFetch(200, [])
    await createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch }).media([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('builds collection queries with JSON where and follows pagination in all()', async () => {
    const pages = [
      { items: [{ id: 'a' }, { id: 'b' }], total: 3, page: 1, perPage: 2 },
      { items: [{ id: 'c' }], total: 3, page: 2, perPage: 2 }
    ]
    const fetch = vi.fn(async () => new Response(JSON.stringify(pages.shift()), { status: 200 }))
    const client = createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch })
    const items = await client.collection('team-members').all({ where: { seniority: { eq: 'senior' } }, perPage: 2 })
    expect(items.map(item => item.id)).toEqual(['a', 'b', 'c'])
    const [url] = fetch.mock.calls[0] as unknown as [URL]
    expect(url.pathname).toBe('/api/v1/content/collections/team-members')
    expect(url.searchParams.get('where')).toBe('{"seniority":{"eq":"senior"}}')
    expect(url.searchParams.get('page')).toBe('1')
  })
})
