import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createShadeClient, ShadeApiError } from '../../sdk/index.ts'

function mockFetch(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
}

describe('createShadeClient', () => {
  it('sends the bearer token and query parameters', async () => {
    const fetch = mockFetch(200, { id: 'x' })
    const client = createShadeClient({ baseUrl: 'https://admin.test/', token: 'shd_abc', fetch })
    await client.data('menu', { depth: 1 }, 'en')
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.toString()).toBe('https://admin.test/api/v1/content/data/menu?parameters=%7B%22depth%22%3A1%7D&locale=en')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer shd_abc')
  })

  it('reads a plugin\'s read model under its prefix, knowing none of their shapes (decision 0012)', async () => {
    const fetch = mockFetch(200, [{ id: 'a' }])
    const client = createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch })
    expect(await client.read<{ id: string }[]>('/shop/products', { tag: 'new' })).toEqual([{ id: 'a' }])
    const [url] = fetch.mock.calls[0] as unknown as [URL]
    expect(url.toString()).toBe('https://admin.test/api/v1/content/shop/products?tag=new')
  })

  it('throws ShadeApiError with the API error body', async () => {
    const client = createShadeClient({
      baseUrl: 'https://admin.test',
      token: 't',
      fetch: mockFetch(404, { error: { code: 'NOT_FOUND', message: 'Page not found' } })
    })
    const error = await client.read('/shop/products/nope').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ShadeApiError)
    expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'Page not found', isNotFound: true })
  })

  it('gives up on an answer that never comes: after `timeoutMs` (10 s by default), or when the caller aborts', async () => {
    const asked: (AbortSignal | null | undefined)[] = []
    // A server that never answers, only to an abort.
    const hanging = vi.fn((_url: URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      asked.push(init?.signal)
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    }))
    const client = createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch: hanging as unknown as typeof fetch, timeoutMs: 20 })
    await expect(client.site()).rejects.toMatchObject({ name: 'TimeoutError' })
    const controller = new AbortController()
    const cancellable = createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch: hanging as unknown as typeof fetch, signal: controller.signal })
    const all = cancellable.collection('posts').all()
    controller.abort()
    await expect(all).rejects.toMatchObject({ name: 'AbortError' })
    expect(asked).toHaveLength(2)
  })

  it('skips the request for an empty media list', async () => {
    const fetch = mockFetch(200, [])
    await createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch }).media([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks for media in requests of at most 100 ids, the most the API takes, and joins the answers in order', async () => {
    const fetch = vi.fn(async (url: URL | string) => {
      const ids = String(new URL(String(url)).searchParams.get('ids')).split(',')
      return new Response(JSON.stringify(ids.map(id => ({ id }))), { status: 200 })
    })
    const ids = Array.from({ length: 250 }, (_, index) => `id-${index}`)
    const media = await createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch: fetch as unknown as typeof globalThis.fetch }).media(ids)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(media.map(item => item.id)).toEqual(ids)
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

describe('createShadeClient with the types shade-types writes (KA17)', () => {
  interface ShadeCollections {
    'team-members': { name: string, seniority: 'junior' | 'senior' | null }
  }

  it('knows each collection\'s data by its slug, and still takes another slug or a type given by hand', async () => {
    const fetch = mockFetch(200, { id: 'x', collection: 'team-members', data: { name: 'Ada', seniority: null } })
    const client = createShadeClient<ShadeCollections>({ baseUrl: 'https://admin.test', token: 't', fetch })
    const entry = await client.collection('team-members').get('ada')
    expectTypeOf(entry.data).toEqualTypeOf<{ name: string, seniority: 'junior' | 'senior' | null }>()
    expect(entry.data.name).toBe('Ada')
    expectTypeOf(client.collection('other').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<Record<string, unknown>>()
    expectTypeOf(client.collection<{ title: string }>('other').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<{ title: string }>()
    // Without the types, every slug is a record, as before.
    expectTypeOf(createShadeClient({ baseUrl: 'https://admin.test', token: 't', fetch }).collection('team-members').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<Record<string, unknown>>()
  })
})
