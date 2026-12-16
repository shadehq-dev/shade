import { describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'

vi.mock('../../../../../modules/settings/settings/server/index.ts', () => ({
  readSiteSettings: async () => ({ siteUrl: 'https://shop.example.org/', languages: { default: 'nl', others: [{ code: 'en', visible: true }, { code: 'de', visible: false }] } })
}))

const { siteUrl, accountApiUrl } = await import('../../../../../modules/content/paths/server/urls.ts')

describe('accountApiUrl', () => {
  it('builds a route\'s address on the user address, else the API\'s, with the query', () => {
    const ctx = (urls: object) => urls as ServiceContext
    expect(accountApiUrl(ctx({ accountUrl: 'https://u.example.org/', apiUrl: 'https://a.example.org' }), 'shop', 'cancel', { id: '1', token: 'a b' })).toBe('https://u.example.org/api/v1/account/shop/cancel?id=1&token=a+b')
    expect(accountApiUrl(ctx({ apiUrl: 'https://a.example.org' }), 'shop', '/script.js')).toBe('https://a.example.org/api/v1/account/shop/script.js')
    expect(accountApiUrl(ctx({}), 'shop', 'cancel')).toBeNull()
  })
})

describe('siteUrl', () => {
  it('prefixes another visible language only, and takes a region as its language', async () => {
    const ctx = {} as ServiceContext
    expect(await siteUrl(ctx, 'thanks')).toBe('https://shop.example.org/thanks')
    expect(await siteUrl(ctx, '/thanks', 'nl-NL')).toBe('https://shop.example.org/thanks')
    expect(await siteUrl(ctx, 'thanks', 'en-GB')).toBe('https://shop.example.org/en/thanks')
    expect(await siteUrl(ctx, 'thanks', 'de')).toBe('https://shop.example.org/thanks')
  })
})
