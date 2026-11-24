import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { ShadeApiError } from '@shadestack/core/sdk'
import { createSiteClient, findPage, shadeFromEnv, slugOfSegments, type SiteReads } from '../src/pages.ts'

describe('findPage', () => {
  const asked: string[] = []
  const client = {
    page: async (slug: string) => {
      asked.push(slug)
      if (slug === 'missing') throw new ShadeApiError(404, 'Not found', 'NOT_FOUND')
      return { slug } as never
    }
  } satisfies Pick<SiteReads, 'page'>

  it('joins the segments into a slug, decoding them once whatever the framework did', async () => {
    expect(slugOfSegments([])).toBe('')
    expect(slugOfSegments(['news', 'spring-sale'])).toBe('news/spring-sale')
    expect(slugOfSegments(['caf%C3%A9'])).toBe('café')
    expect(await findPage(client, ['about'])).toEqual({ slug: 'about' })
    expect(await findPage(client, [])).toEqual({ slug: '' })
  })

  it('answers no page, not an error, for a missing page or a malformed segment', async () => {
    expect(await findPage(client, ['missing'])).toBeNull()
    asked.length = 0
    expect(slugOfSegments(['%'])).toBeNull()
    expect(await findPage(client, ['%E0%A4%A'])).toBeNull()
    expect(asked).toEqual([])
  })

  it('needs both environment variables', () => {
    expect(() => shadeFromEnv({ SHADE_API_URL: 'https://admin.example.com' })).toThrow(/SHADE_API_TOKEN/)
    expect(shadeFromEnv({ SHADE_API_URL: 'https://admin.example.com', SHADE_API_TOKEN: 'token' })).toBeDefined()
  })
})

describe('createSiteClient', () => {
  const fetchOk = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))

  it('reads the pages, redirects, layout, preview and canvas under the website plugin prefix (decision 0013)', async () => {
    const fetch = fetchOk([])
    const client = createSiteClient({ baseUrl: 'https://admin.test/', token: 't', fetch })
    await client.pages()
    await client.redirects()
    await client.page('services/web', 'en')
    await client.layout()
    await client.preview('tok')
    await client.canvas('tok')
    await client.site('en')
    expect((fetch.mock.calls as unknown as [URL][]).map(([url]) => url.toString())).toEqual([
      'https://admin.test/api/v1/content/website/pages',
      'https://admin.test/api/v1/content/website/redirects',
      'https://admin.test/api/v1/content/website/pages/by-slug?slug=services%2Fweb&locale=en',
      'https://admin.test/api/v1/content/website/layout',
      'https://admin.test/api/v1/content/website/preview?token=tok',
      'https://admin.test/api/v1/content/website/canvas?token=tok',
      'https://admin.test/api/v1/content/site?locale=en'
    ])
  })

  it('reads the pages of another plugin when told', async () => {
    const fetch = fetchOk([])
    await createSiteClient({ baseUrl: 'https://admin.test', token: 't', fetch, pagesPlugin: 'shop' }).pages()
    expect(String((fetch.mock.calls[0] as unknown as [URL])[0])).toBe('https://admin.test/api/v1/content/shop/pages')
  })
})

describe('the site client with the types shade-types writes (KA17b)', () => {
  interface ShadeCollections {
    'team-members': { name: string }
  }
  const env = { SHADE_API_URL: 'https://admin.example.com', SHADE_API_TOKEN: 'token' }

  it('knows each collection\'s data by its slug, from createSiteClient and shadeFromEnv, and still finds pages', () => {
    const made = createSiteClient<ShadeCollections>({ baseUrl: env.SHADE_API_URL, token: env.SHADE_API_TOKEN })
    expectTypeOf(made.collection('team-members').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<{ name: string }>()
    const fromEnv = shadeFromEnv<ShadeCollections>(env)
    expectTypeOf(fromEnv.collection('team-members').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<{ name: string }>()
    expectTypeOf(shadeFromEnv(env).collection('team-members').get).returns.resolves.toHaveProperty('data').toEqualTypeOf<Record<string, unknown>>()
    expectTypeOf(findPage).toBeCallableWith(fromEnv, ['about'])
  })
})
